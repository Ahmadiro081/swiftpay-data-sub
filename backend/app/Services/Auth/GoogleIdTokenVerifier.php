<?php

namespace App\Services\Auth;

use Illuminate\Support\Facades\Http;
use RuntimeException;

class GoogleIdTokenVerifier
{
    private const VALID_ISSUERS = [
        'https://accounts.google.com',
        'accounts.google.com',
    ];

    /**
     * @return list<string>
     */
    public function allowedClientIds(): array
    {
        $raw = (string) config('services.google.client_ids', '');

        return array_values(array_filter(array_map(
            static fn (string $id): string => trim($id),
            explode(',', $raw),
        )));
    }

    public function isConfigured(): bool
    {
        return $this->allowedClientIds() !== [];
    }

    /**
     * Verify a Google OAuth 2.0 / OIDC ID token server-side via Google's tokeninfo endpoint.
     * Never trusts client-supplied email claims without Google verification.
     *
     * @return array{sub: string, email: string, name: string, email_verified: bool}
     */
    public function verify(string $idToken): array
    {
        $allowedClientIds = $this->allowedClientIds();
        if ($allowedClientIds === []) {
            throw new RuntimeException('Google authentication is not configured on the server.');
        }

        $cleanToken = trim($idToken);
        if ($cleanToken === '') {
            throw new RuntimeException('Google identity token is required.');
        }

        $url = (string) config('services.google.tokeninfo_url', 'https://oauth2.googleapis.com/tokeninfo');
        $timeout = max(3, (int) config('services.google.timeout', 10));

        $response = Http::timeout($timeout)->get($url, [
            'id_token' => $cleanToken,
        ]);

        if (! $response->successful()) {
            throw new RuntimeException('Google identity token could not be verified.');
        }

        $payload = $response->json();
        if (! is_array($payload)) {
            throw new RuntimeException('Invalid response from Google identity verification.');
        }

        $issuer = (string) ($payload['iss'] ?? '');
        if (! in_array($issuer, self::VALID_ISSUERS, true)) {
            throw new RuntimeException('Google identity token has an untrusted issuer.');
        }

        $audience = (string) ($payload['aud'] ?? '');
        if (! in_array($audience, $allowedClientIds, true)) {
            throw new RuntimeException('Google identity token audience does not match this application.');
        }

        $expiresAt = (int) ($payload['exp'] ?? 0);
        if ($expiresAt <= time()) {
            throw new RuntimeException('Google identity token has expired.');
        }

        $emailVerifiedRaw = $payload['email_verified'] ?? false;
        $emailVerified = $emailVerifiedRaw === true || $emailVerifiedRaw === 'true' || $emailVerifiedRaw === 1;
        $sub = trim((string) ($payload['sub'] ?? ''));
        $email = strtolower(trim((string) ($payload['email'] ?? '')));

        if (! $emailVerified || $sub === '' || $email === '') {
            throw new RuntimeException('Google account must have a verified email address.');
        }

        $name = trim((string) ($payload['name'] ?? ''));
        if ($name === '') {
            $name = strstr($email, '@', true) ?: 'SwiftPay User';
        }

        return [
            'sub' => $sub,
            'email' => $email,
            'name' => $name,
            'email_verified' => true,
        ];
    }
}
