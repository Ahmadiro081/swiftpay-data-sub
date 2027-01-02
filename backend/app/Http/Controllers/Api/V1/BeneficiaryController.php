<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

class BeneficiaryController extends Controller
{
    private const MAX_BENEFICIARIES = 50;

    private function cacheKey(string $userId): string
    {
        return "swiftpay_beneficiaries:{$userId}";
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function readAll(string $userId): array
    {
        $stored = Cache::get($this->cacheKey($userId), []);
        return is_array($stored) ? array_values($stored) : [];
    }

    /**
     * GET /api/v1/beneficiaries
     */
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $service = is_string($request->query('service')) ? strtolower(trim((string) $request->query('service'))) : '';

        $all = $this->readAll((string) $user->id);
        $filtered = $service !== ''
            ? array_values(array_filter(
                $all,
                static fn (array $item): bool => strtolower((string) ($item['service'] ?? '')) === $service
            ))
            : $all;

        return response()->json([
            'success' => true,
            'message' => 'Saved beneficiaries retrieved successfully.',
            'data' => [
                'beneficiaries' => $filtered,
            ],
        ]);
    }

    /**
     * POST /api/v1/beneficiaries
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'service' => ['required', 'string', 'max:40'],
            'network' => ['nullable', 'string', 'max:40'],
            'recipient' => ['required', 'string', 'min:4', 'max:40'],
            'nickname' => ['required', 'string', 'min:2', 'max:60'],
        ]);

        $user = $request->user();
        $service = strtolower(trim($validated['service']));
        $recipient = trim($validated['recipient']);
        $nickname = trim($validated['nickname']);
        $network = isset($validated['network']) && trim((string) $validated['network']) !== ''
            ? trim((string) $validated['network'])
            : null;

        $all = $this->readAll((string) $user->id);
        $now = now()->toIso8601String();
        $saved = null;

        foreach ($all as $idx => $item) {
            if (
                strtolower((string) ($item['service'] ?? '')) === $service
                && trim((string) ($item['recipient'] ?? '')) === $recipient
            ) {
                $saved = [
                    'id' => (string) ($item['id'] ?? (string) Str::uuid()),
                    'service' => $service,
                    'network' => $network,
                    'recipient' => $recipient,
                    'nickname' => $nickname,
                    'last_used_at' => $now,
                ];
                $all[$idx] = $saved;
                break;
            }
        }

        if ($saved === null) {
            $saved = [
                'id' => (string) Str::uuid(),
                'service' => $service,
                'network' => $network,
                'recipient' => $recipient,
                'nickname' => $nickname,
                'last_used_at' => $now,
            ];
            array_unshift($all, $saved);
            $all = array_slice($all, 0, self::MAX_BENEFICIARIES);
        }

        Cache::forever($this->cacheKey((string) $user->id), array_values($all));

        return response()->json([
            'success' => true,
            'message' => 'Beneficiary saved successfully.',
            'data' => [
                'beneficiary' => $saved,
            ],
        ], 201);
    }

    /**
     * DELETE /api/v1/beneficiaries/{id}
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        $user = $request->user();
        $all = $this->readAll((string) $user->id);
        $remaining = array_values(array_filter(
            $all,
            static fn (array $item): bool => (string) ($item['id'] ?? '') !== $id
        ));

        Cache::forever($this->cacheKey((string) $user->id), $remaining);

        return response()->json([
            'success' => true,
            'message' => 'Beneficiary removed successfully.',
            'data' => [
                'deleted_id' => $id,
            ],
        ]);
    }
}
