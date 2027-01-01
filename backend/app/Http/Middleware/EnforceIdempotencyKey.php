<?php

namespace App\Http\Middleware;

use App\Models\IdempotencyKey;
use Closure;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class EnforceIdempotencyKey
{
    public const HEADER_NAME = 'Idempotency-Key';
    public const REQUEST_ATTRIBUTE = 'idempotency_key';
    public const PERSIST_HEADER = 'X-Idempotency-Persist';

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if ($user === null) {
            return response()->json([
                'success' => false,
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $rawKey = $request->header(self::HEADER_NAME);
        if (! is_string($rawKey) || trim($rawKey) === '') {
            return response()->json([
                'success' => false,
                'message' => 'The Idempotency-Key header is required.',
            ], 400);
        }

        $key = trim($rawKey);
        if (preg_match('/^[\x21-\x7E]{1,128}$/', $key) !== 1) {
            return response()->json([
                'success' => false,
                'message' => 'The Idempotency-Key header must be 1 to 128 printable non-whitespace ASCII characters.',
            ], 400);
        }

        $userId = (string) $user->getAuthIdentifier();
        $endpoint = '/' . ltrim($request->path(), '/');
        $requestHash = $this->computeRequestHash($request, $endpoint);

        $existing = IdempotencyKey::query()
            ->where('user_id', $userId)
            ->where('idempotency_key', $key)
            ->first();

        if ($existing !== null) {
            return $this->handleExistingRecord($existing, $endpoint, $requestHash);
        }

        // Atomically reserve (user_id, idempotency_key) to block concurrent duplicate execution.
        try {
            $reservation = IdempotencyKey::create([
                'user_id' => $userId,
                'idempotency_key' => $key,
                'endpoint' => $endpoint,
                'request_hash' => $requestHash,
                'response_status' => null,
                'response_body' => null,
            ]);
        } catch (QueryException $e) {
            $raced = IdempotencyKey::query()
                ->where('user_id', $userId)
                ->where('idempotency_key', $key)
                ->first();

            if ($raced !== null) {
                return $this->handleExistingRecord($raced, $endpoint, $requestHash);
            }

            throw $e;
        }

        $request->attributes->set(self::REQUEST_ATTRIBUTE, $key);

        try {
            $response = $next($request);
        } catch (Throwable $e) {
            $reservation->delete();
            throw $e;
        }

        // Persist successful (2xx) responses and responses explicitly marked cacheable
        // (e.g., debited VTU orders that failed at provider and were atomically reversed).
        // Release uncommitted reservations on validation/pre-flight errors.
        $status = $response->getStatusCode();
        $explicitPersist = $response->headers->get(self::PERSIST_HEADER) === '1';
        $response->headers->remove(self::PERSIST_HEADER);

        if (($status >= 200 && $status < 300) || $explicitPersist) {
            $decodedBody = json_decode((string) $response->getContent(), true);
            $reservation->response_status = $status;
            $reservation->response_body = is_array($decodedBody)
                ? $this->stripSensitiveFulfillmentFields($decodedBody)
                : null;
            $reservation->save();
        } else {
            $reservation->delete();
        }

        return $response;
    }

    private function handleExistingRecord(
        IdempotencyKey $existing,
        string $endpoint,
        string $requestHash,
    ): JsonResponse {
        if ($existing->endpoint !== $endpoint || ! hash_equals($existing->request_hash, $requestHash)) {
            return response()->json([
                'success' => false,
                'message' => 'Idempotency-Key was already used with a different request payload or endpoint.',
            ], 409);
        }

        if ($existing->response_status === null) {
            return response()->json([
                'success' => false,
                'message' => 'A request with this Idempotency-Key is currently being processed.',
            ], 409);
        }

        return response()
            ->json($existing->response_body ?? [], $existing->response_status)
            ->header('Idempotency-Replayed', 'true');
    }

    private function computeRequestHash(Request $request, string $endpoint): string
    {
        $payload = $this->canonicalize($request->all());

        $encoded = json_encode([
            'method' => strtoupper($request->method()),
            'endpoint' => $endpoint,
            'payload' => $payload,
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        return hash('sha256', (string) $encoded);
    }

    private function canonicalize(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }

        if (! array_is_list($value)) {
            ksort($value);
        }

        foreach ($value as $k => $v) {
            $value[$k] = $this->canonicalize($v);
        }

        return $value;
    }

    /**
     * Never persist plaintext Education PINs or prepaid electricity tokens in idempotency_keys.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function stripSensitiveFulfillmentFields(array $data): array
    {
        $clean = [];

        foreach ($data as $key => $value) {
            $normalizedKey = strtolower((string) $key);
            if (in_array($normalizedKey, ['pins', 'delivered_pins', 'token', 'encrypted_token'], true)) {
                continue;
            }

            $clean[$key] = is_array($value)
                ? $this->stripSensitiveFulfillmentFields($value)
                : $value;
        }

        return $clean;
    }
}
