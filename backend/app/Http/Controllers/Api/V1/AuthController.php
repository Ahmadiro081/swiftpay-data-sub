<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Http\Resources\UserResource;
use App\Models\AuditLog;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\ResellerProfile;
use App\Models\User;
use App\Models\VirtualAccount;
use App\Models\Wallet;
use App\Services\Auth\GoogleIdTokenVerifier;
use App\Services\Notifications\Email\BrandedEmailTemplate;
use App\Services\Notifications\NotificationOutboxService;
use App\Services\Notifications\OtpService;
use App\Services\Operations\PlatformSettingsService;
use App\Services\Payments\MonnifyDepositService;
use App\Services\Payments\MonnifyService;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Password as PasswordBroker;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use Throwable;

class AuthController extends Controller
{
    public const NIGERIAN_STATES = [
        'Abia',
        'Adamawa',
        'Akwa Ibom',
        'Anambra',
        'Bauchi',
        'Bayelsa',
        'Benue',
        'Borno',
        'Cross River',
        'Delta',
        'Ebonyi',
        'Edo',
        'Ekiti',
        'Enugu',
        'Federal Capital Territory (FCT)',
        'Gombe',
        'Imo',
        'Jigawa',
        'Kaduna',
        'Kano',
        'Katsina',
        'Kebbi',
        'Kogi',
        'Kwara',
        'Lagos',
        'Nasarawa',
        'Niger',
        'Ogun',
        'Ondo',
        'Osun',
        'Oyo',
        'Plateau',
        'Rivers',
        'Sokoto',
        'Taraba',
        'Yobe',
        'Zamfara',
    ];

    private static ?string $dummyPasswordHash = null;

    /**
     * Register a new customer and create their wallet.
     */
    public function register(Request $request)
    {
        if ($maintenance = $this->maintenanceResponse()) {
            return $maintenance;
        }

        $rawPhone = $request->input('phone');
        $normalizedPhone = null;
        if (is_string($rawPhone) && trim($rawPhone) !== '') {
            $normalizedPhone = NigerianPhone::normalize($rawPhone);
        }

        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }

        if ($normalizedPhone !== null) {
            $request->merge(['phone' => $normalizedPhone]);
        }

        $passwordRule = Password::min(8)->letters()->mixedCase()->numbers();
        if (app()->environment('production')) {
            $passwordRule = $passwordRule->uncompromised();
        }

        $validated = $request->validate([
            'full_name' => ['required', 'string', 'max:150'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')],
            'phone' => [
                'nullable',
                'string',
                'max:20',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if ($value !== null && $value !== '' && NigerianPhone::normalize($value) === null) {
                        $fail('Enter a valid 11-digit Nigerian phone number.');
                    }
                },
                Rule::unique('users', 'phone'),
            ],
            'password' => ['required', 'string', $passwordRule, 'confirmed'],
            'state' => ['nullable', 'string', 'max:100', Rule::in(self::NIGERIAN_STATES)],
            'gender' => ['nullable', 'string', Rule::in(['male', 'female'])],
            'referral_code' => ['nullable', 'string', 'max:32'],
        ]);

        $finalPhone = isset($validated['phone']) && $validated['phone'] !== ''
            ? NigerianPhone::normalize($validated['phone'])
            : null;
        $selectedState = isset($validated['state']) && trim($validated['state']) !== ''
            ? trim($validated['state'])
            : '';
        $referrerId = null;
        if (! empty($validated['referral_code'])) {
            $candidateCode = strtoupper(trim((string) $validated['referral_code']));
            $referrer = User::where('referral_code', $candidateCode)->first(['id']);
            $referrerId = $referrer?->id;
        }

        $result = DB::transaction(function () use ($validated, $finalPhone, $selectedState, $referrerId) {
            do {
                $referralCode = 'DMS' . strtoupper(Str::random(8));
            } while (User::where('referral_code', $referralCode)->exists());

            $user = User::create([
                'full_name' => trim($validated['full_name']),
                'email' => strtolower(trim($validated['email'])),
                'phone' => $finalPhone,
                'gender' => isset($validated['gender']) ? strtolower(trim((string) $validated['gender'])) : null,
                'password' => $validated['password'],
                'role' => 'customer',
                'status' => 'Active',
                'state' => $selectedState,
                'referral_code' => $referralCode,
                'referred_by' => $referrerId,
            ]);

            $wallet = Wallet::create([
                'user_id' => $user->id,
                'currency' => 'NGN',
                'available_balance_kobo' => 0,
                'ledger_balance_kobo' => 0,
                'locked_balance_kobo' => 0,
                'status' => 'active',
            ]);

            $token = $user->createToken('swiftpay-api')->plainTextToken;

            return [
                'user' => $user,
                'wallet' => $wallet,
                'token' => $token,
            ];
        });

        $virtualAccountProvider = strtolower(trim((string) config('services.virtual_account_provider', VirtualAccount::PROVIDER_MONNIFY)));
        if ($virtualAccountProvider !== VirtualAccount::PROVIDER_PAYSTACK && app(MonnifyService::class)->isConfigured()) {
            try {
                app(MonnifyDepositService::class)->assignVirtualAccount($result['user']);
            } catch (Throwable $exception) {
                Log::warning('Post-registration virtual account assignment skipped.', [
                    'user_id' => $result['user']->id,
                    'error' => $exception->getMessage(),
                ]);
            }
        }

        try {
            $newUser = $result['user'];
            if (is_string($newUser->email) && trim($newUser->email) !== '') {
                $frontendOrigin = BrandedEmailTemplate::frontendOrigin();
                $welcomeHtml = BrandedEmailTemplate::render([
                    'heading' => 'Your SWIFTPAY DATA SUB account is ready',
                    'preheader' => 'Account created. Fund your wallet to start buying data, airtime, and bills.',
                    'greeting' => 'Hello ' . ($newUser->full_name ?: 'Customer') . ',',
                    'paragraphs' => [
                        'Your account has been created. You can now fund your wallet and buy data bundles, airtime, electricity tokens, cable TV, and exam PINs.',
                    ],
                    'bullets' => [
                        ['title' => 'Fund wallet', 'body' => 'Use your dedicated virtual bank account to credit your wallet.'],
                        ['title' => 'Buy data & airtime', 'body' => 'Select MTN, Airtel, Glo, or 9mobile and confirm with your 4-digit PIN.'],
                    ],
                    'ctaLabel' => 'Fund Wallet',
                    'ctaUrl' => "{$frontendOrigin}/dashboard/wallet",
                    'signOff' => 'SWIFTPAY DATA SUB Support',
                ]);
                app(NotificationOutboxService::class)->enqueue(
                    channel: NotificationOutbox::CHANNEL_EMAIL,
                    eventType: 'account_welcome',
                    recipient: trim((string) $newUser->email),
                    payload: [
                        'text_body' => "Hello {$newUser->full_name}, your SWIFTPAY DATA SUB account is ready. Fund your wallet to start buying data, airtime, and bills.",
                        'html_body' => $welcomeHtml,
                    ],
                    idempotencyKey: 'ntf:email:welcome:' . $newUser->id,
                    user: $newUser,
                    subject: 'Welcome to SWIFTPAY DATA SUB',
                    relatedEntityType: 'user',
                    relatedEntityId: (string) $newUser->id,
                );
            }
        } catch (Throwable $exception) {
            Log::warning('Welcome email enqueue skipped.', [
                'user_id' => $result['user']->id,
                'error' => $exception->getMessage(),
            ]);
        }

        return response()->json([
            'success' => true,
            'message' => 'Account created successfully.',
            'data' => [
                'user' => (new UserResource($result['user']))->resolve(),
                'wallet' => [
                    'currency' => $result['wallet']->currency,
                    'available_balance_kobo' => $result['wallet']->available_balance_kobo,
                    'ledger_balance_kobo' => $result['wallet']->ledger_balance_kobo,
                    'locked_balance_kobo' => $result['wallet']->locked_balance_kobo,
                    'status' => $result['wallet']->status,
                ],
                'token' => $result['token'],
                'token_type' => 'Bearer',
            ],
        ], 201);
    }

    /**
     * Authenticate a customer using email or normalized Nigerian phone.
     */
    public function login(Request $request)
    {
        $validated = $request->validate([
            'identifier' => ['required', 'string', 'max:255'],
            'password' => ['required', 'string'],
        ]);

        $rawIdentifier = trim($validated['identifier']);
        $normalizedPhone = NigerianPhone::normalize($rawIdentifier);

        $user = $normalizedPhone !== null
            ? User::where('phone', $normalizedPhone)->first()
            : User::where('email', strtolower($rawIdentifier))->first();

        if (! $user) {
            self::$dummyPasswordHash ??= Hash::make('danmusa-login-timing-guard');
            Hash::check($validated['password'], self::$dummyPasswordHash);

            throw ValidationException::withMessages([
                'identifier' => ['The supplied credentials are incorrect.'],
            ]);
        }

        if (! Hash::check($validated['password'], $user->password)) {
            throw ValidationException::withMessages([
                'identifier' => ['The supplied credentials are incorrect.'],
            ]);
        }

        if (strtolower(trim((string) $user->status)) === 'suspended') {
            $user->tokens()->delete();

            return response()->json([
                'success' => false,
                'message' => 'Your account has been suspended. Contact support.',
                'reason' => 'account_suspended',
            ], 403);
        }

        if (! in_array((string) $user->role, ['admin', 'super_admin'], true)) {
            if ($maintenance = $this->maintenanceResponse()) {
                return $maintenance;
            }
        }

        $user->update([
            'last_login_at' => now(),
        ]);

        if (in_array((string) $user->role, ['admin', 'super_admin'], true)) {
            $this->notifyAdminLogin($user, $request);
        }

        $token = $user->createToken('swiftpay-api')->plainTextToken;

        return response()->json([
            'success' => true,
            'message' => 'Login successful.',
            'data' => [
                'user' => (new UserResource($user))->resolve(),
                'token' => $token,
                'token_type' => 'Bearer',
            ],
        ]);
    }

    /**
     * Revoke the current API token.
     */
    public function logout(Request $request)
    {
        $request->user()->currentAccessToken()?->delete();

        return response()->json([
            'success' => true,
            'message' => 'Logged out successfully.',
        ]);
    }

    /**
     * Revoke all API tokens belonging to the authenticated user across all devices.
     */
    public function logoutAll(Request $request)
    {
        $request->user()->tokens()->delete();

        return response()->json([
            'success' => true,
            'message' => 'Logged out from all devices successfully.',
        ]);
    }

    /**
     * Return the authenticated user.
     */
    public function me(Request $request)
    {
        $user = $request->user();

        return response()->json([
            'success' => true,
            'data' => $this->buildAuthenticatedProfileData($user),
        ]);
    }

    /**
     * Update the authenticated user's editable profile fields (name, phone, state,
     * and reseller business name). Role, status, email, and wallet balances cannot
     * be modified here.
     */
    public function updateProfile(Request $request)
    {
        $user = $request->user();

        $rawPhone = $request->input('phone');
        $normalizedPhone = null;
        if (is_string($rawPhone) && trim($rawPhone) !== '') {
            $normalizedPhone = NigerianPhone::normalize($rawPhone);
        }

        if ($normalizedPhone !== null) {
            $request->merge(['phone' => $normalizedPhone]);
        }

        if (is_string($request->input('full_name'))) {
            $request->merge(['full_name' => trim($request->input('full_name'))]);
        }

        if (is_string($request->input('state'))) {
            $request->merge(['state' => trim($request->input('state'))]);
        }

        if (is_string($request->input('gender'))) {
            $request->merge(['gender' => strtolower(trim($request->input('gender')))]);
        }

        $validated = $request->validate([
            'full_name' => ['sometimes', 'required', 'string', 'min:3', 'max:150'],
            'phone' => [
                'sometimes',
                'required',
                'string',
                'max:20',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (NigerianPhone::normalize($value) === null) {
                        $fail('Enter a valid 11-digit Nigerian phone number.');
                    }
                },
                Rule::unique('users', 'phone')->ignore($user->id),
            ],
            'state' => ['sometimes', 'required', 'string', 'max:100', Rule::in(self::NIGERIAN_STATES)],
            'gender' => ['sometimes', 'nullable', 'string', Rule::in(['male', 'female'])],
            'business_name' => ['nullable', 'string', 'max:80'],
        ]);

        DB::transaction(function () use ($user, $validated): void {
            if (array_key_exists('full_name', $validated)) {
                $user->full_name = trim($validated['full_name']);
            }
            if (array_key_exists('phone', $validated)) {
                $user->phone = NigerianPhone::normalize($validated['phone']);
            }
            if (array_key_exists('state', $validated)) {
                $user->state = trim($validated['state']);
            }
            if (array_key_exists('gender', $validated)) {
                $user->gender = $validated['gender'] !== null && $validated['gender'] !== ''
                    ? strtolower(trim((string) $validated['gender']))
                    : null;
            }
            $user->save();

            if (
                strtolower(trim((string) $user->role)) === 'reseller' &&
                array_key_exists('business_name', $validated)
            ) {
                $cleanBusiness = is_string($validated['business_name'])
                    ? trim($validated['business_name'])
                    : '';

                ResellerProfile::query()->updateOrCreate(
                    ['user_id' => $user->id],
                    ['business_name' => $cleanBusiness !== '' ? $cleanBusiness : null]
                );
            }
        });

        $freshUser = $user->fresh();

        return response()->json([
            'success' => true,
            'message' => 'Profile updated successfully.',
            'data' => $this->buildAuthenticatedProfileData($freshUser),
        ]);
    }

    /**
     * Build consistent user + wallet response payload for /auth/me endpoints.
     *
     * @return array<string, mixed>
     */
    private function buildAuthenticatedProfileData(User $user): array
    {
        if (strtolower(trim((string) $user->role)) === 'reseller') {
            $user->loadMissing('resellerProfile');
        }

        $wallet = Wallet::where('user_id', $user->id)->first();

        return [
            'user' => (new UserResource($user))->resolve(),
            'wallet' => $wallet ? [
                'currency' => $wallet->currency,
                'available_balance_kobo' => $wallet->available_balance_kobo,
                'ledger_balance_kobo' => $wallet->ledger_balance_kobo,
                'locked_balance_kobo' => $wallet->locked_balance_kobo,
                'status' => $wallet->status,
            ] : null,
        ];
    }

    /**
     * Request a password reset link. Always returns a neutral response to prevent account enumeration.
     */
    public function forgotPassword(Request $request, OtpService $otpService)
    {
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }

        $validated = $request->validate([
            'email' => ['required', 'email', 'max:255'],
        ]);

        try {
            $user = User::where('email', $validated['email'])->first();
            if ($user !== null) {
                $otpService->requestOtp(
                    user: $user,
                    channel: OtpChallenge::CHANNEL_EMAIL,
                    purpose: OtpChallenge::PURPOSE_PASSWORD_RESET,
                    ipAddress: $request->ip(),
                    userAgent: $request->userAgent(),
                );
            }
        } catch (Throwable $exception) {
            Log::warning('Password reset OTP dispatch failed', [
                'error' => $exception->getMessage(),
            ]);
        }

        return response()->json([
            'success' => true,
            'message' => 'If an account with that email address exists, a 6-digit password reset code has been sent.',
        ]);
    }

    /**
     * Complete password reset with a 6-digit email OTP (or legacy reset token).
     */
    public function resetPassword(Request $request, OtpService $otpService)
    {
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }

        $rawCredential = trim((string) ($request->input('code') ?? $request->input('otp') ?? $request->input('token') ?? ''));
        if ($rawCredential !== '') {
            $request->merge(['token' => $rawCredential]);
        }

        $passwordRule = Password::min(8)->letters()->mixedCase()->numbers();
        if (app()->environment('production')) {
            $passwordRule = $passwordRule->uncompromised();
        }

        $validated = $request->validate([
            'email' => ['required', 'email', 'max:255'],
            'token' => ['required', 'string', 'min:6', 'max:255'],
            'password' => ['required', 'string', $passwordRule, 'confirmed'],
        ]);

        $tokenOrOtp = trim($validated['token']);
        if (preg_match('/^\d{6}$/', $tokenOrOtp) === 1) {
            $user = User::where('email', $validated['email'])->first();
            if ($user === null) {
                return response()->json([
                    'success' => false,
                    'message' => 'The 6-digit reset code is invalid or has expired. Please request a new one.',
                    'reason' => 'invalid_or_expired_reset_token',
                ], 422);
            }

            try {
                $otpService->verifyOtp(
                    user: $user,
                    channel: OtpChallenge::CHANNEL_EMAIL,
                    purpose: OtpChallenge::PURPOSE_PASSWORD_RESET,
                    code: $tokenOrOtp,
                );
            } catch (Throwable) {
                return response()->json([
                    'success' => false,
                    'message' => 'The 6-digit reset code is invalid or has expired. Please request a new one.',
                    'reason' => 'invalid_or_expired_reset_token',
                ], 422);
            }

            $user->forceFill([
                'password' => $validated['password'],
            ])->setRememberToken(Str::random(60));
            $user->save();
            $user->tokens()->delete();

            return response()->json([
                'success' => true,
                'message' => 'Your password has been reset successfully. Please sign in with your new password.',
            ]);
        }

        $status = PasswordBroker::broker('users')->reset(
            [
                'email' => $validated['email'],
                'token' => trim($validated['token']),
                'password' => $validated['password'],
                'password_confirmation' => (string) $request->input('password_confirmation', ''),
            ],
            function (User $user, string $password): void {
                $user->forceFill([
                    'password' => $password,
                ])->setRememberToken(Str::random(60));
                $user->save();

                // Revoke existing API sessions after password reset.
                $user->tokens()->delete();
            }
        );

        if ($status !== PasswordBroker::PASSWORD_RESET) {
            return response()->json([
                'success' => false,
                'message' => 'The password reset link or token is invalid or has expired. Please request a new one.',
                'reason' => 'invalid_or_expired_reset_token',
            ], 422);
        }

        return response()->json([
            'success' => true,
            'message' => 'Your password has been reset successfully. Please sign in with your new password.',
        ]);
    }

    /**
     * Authenticate or register a user via server-verified Google OAuth 2.0 / OIDC ID token.
     */
    public function googleAuth(Request $request, GoogleIdTokenVerifier $verifier)
    {
        if (! $verifier->isConfigured()) {
            return response()->json([
                'success' => false,
                'message' => 'Google Sign-In is not configured on the server yet. Please sign in with your email/phone and password.',
                'reason' => 'google_not_configured',
            ], 503);
        }

        $validated = $request->validate([
            'id_token' => ['required', 'string', 'min:20'],
            'state' => ['nullable', 'string', 'max:100', Rule::in(self::NIGERIAN_STATES)],
        ]);

        try {
            $claims = $verifier->verify($validated['id_token']);
        } catch (RuntimeException $exception) {
            return response()->json([
                'success' => false,
                'message' => $exception->getMessage(),
                'reason' => 'invalid_google_token',
            ], 422);
        }

        $googleSub = $claims['sub'];
        $verifiedEmail = $claims['email'];
        $displayName = Str::limit($claims['name'], 150, '');
        $selectedState = isset($validated['state']) && trim($validated['state']) !== ''
            ? trim($validated['state'])
            : '';

        $existing = User::where('google_id', $googleSub)->first()
            ?? User::where('email', $verifiedEmail)->first();

        if ($existing && strtolower(trim((string) $existing->status)) === 'suspended') {
            $existing->tokens()->delete();

            return response()->json([
                'success' => false,
                'message' => 'Your account has been suspended. Contact support.',
                'reason' => 'account_suspended',
            ], 403);
        }

        if ($existing && $existing->google_id !== null && $existing->google_id !== '' && $existing->google_id !== $googleSub) {
            return response()->json([
                'success' => false,
                'message' => 'This email address is already linked to a different Google account.',
                'reason' => 'google_account_conflict',
            ], 409);
        }

        if ($existing === null || ! in_array((string) $existing->role, ['admin', 'super_admin'], true)) {
            if ($maintenance = $this->maintenanceResponse()) {
                return $maintenance;
            }
        }

        $result = DB::transaction(function () use ($existing, $googleSub, $verifiedEmail, $displayName, $selectedState) {
            $isNewUser = false;

            if ($existing) {
                if ($existing->google_id === null || $existing->google_id === '') {
                    $existing->google_id = $googleSub;
                } elseif ($existing->google_id !== $googleSub) {
                    throw new RuntimeException('This email address is already linked to a different Google account.');
                }

                $existing->last_login_at = now();
                $existing->save();
                $user = $existing;
            } else {
                $isNewUser = true;
                do {
                    $referralCode = 'DMS' . strtoupper(Str::random(8));
                } while (User::where('referral_code', $referralCode)->exists());

                $user = User::create([
                    'full_name' => $displayName,
                    'email' => $verifiedEmail,
                    'phone' => null,
                    'google_id' => $googleSub,
                    'password' => Str::random(32) . 'Aa1!',
                    'role' => 'customer',
                    'status' => 'Active',
                    'state' => $selectedState,
                    'referral_code' => $referralCode,
                    'last_login_at' => now(),
                ]);

                $user->forceFill(['email_verified_at' => now()])->save();
            }

            $wallet = Wallet::firstOrCreate(
                ['user_id' => $user->id],
                [
                    'currency' => 'NGN',
                    'available_balance_kobo' => 0,
                    'ledger_balance_kobo' => 0,
                    'locked_balance_kobo' => 0,
                    'status' => 'active',
                ]
            );

            $token = $user->createToken('swiftpay-google-api')->plainTextToken;

            return [
                'user' => $user,
                'wallet' => $wallet,
                'token' => $token,
                'is_new_user' => $isNewUser,
            ];
        });

        if (in_array((string) $result['user']->role, ['admin', 'super_admin'], true)) {
            $this->notifyAdminLogin($result['user'], $request);
        }

        return response()->json([
            'success' => true,
            'message' => $result['is_new_user']
                ? 'Account created with Google successfully.'
                : 'Signed in with Google successfully.',
            'data' => [
                'user' => (new UserResource($result['user']))->resolve(),
                'wallet' => [
                    'currency' => $result['wallet']->currency,
                    'available_balance_kobo' => $result['wallet']->available_balance_kobo,
                    'ledger_balance_kobo' => $result['wallet']->ledger_balance_kobo,
                    'locked_balance_kobo' => $result['wallet']->locked_balance_kobo,
                    'status' => $result['wallet']->status,
                ],
                'token' => $result['token'],
                'token_type' => 'Bearer',
                'is_new_user' => $result['is_new_user'],
            ],
        ], $result['is_new_user'] ? 201 : 200);
    }

    private function maintenanceResponse(): ?JsonResponse
    {
        $settings = app(PlatformSettingsService::class)->get();

        if (! $settings['maintenance_mode']) {
            return null;
        }

        return response()->json([
            'success' => false,
            'maintenance_mode' => true,
            'message' => $settings['maintenance_message'],
        ], 503);
    }

    private function notifyAdminLogin(User $user, Request $request): void
    {
        try {
            $ip = (string) ($request->ip() ?? 'unknown');
            $agent = Str::limit((string) ($request->userAgent() ?? 'unknown'), 160);

            AuditLog::create([
                'actor_id' => $user->id,
                'action' => 'admin.login_alert',
                'entity_type' => 'user',
                'entity_id' => $user->id,
                'new_values' => [
                    'role' => $user->role,
                    'ip' => $ip,
                    'user_agent' => $agent,
                ],
            ]);

            if (is_string($user->email) && trim($user->email) !== '') {
                $alertMessage = sprintf(
                    'A %s sign-in occurred for %s from IP %s at %s UTC. If this was not you, reset your password immediately.',
                    $user->role,
                    $user->email,
                    $ip,
                    now()->utc()->format('Y-m-d H:i:s')
                );
                $alertHtml = BrandedEmailTemplate::render([
                    'heading' => 'Admin sign-in alert',
                    'preheader' => "New {$user->role} sign-in from IP {$ip}.",
                    'greeting' => 'Hello ' . ($user->full_name ?: 'Admin') . ',',
                    'paragraphs' => [$alertMessage],
                    'details' => [
                        ['label' => 'Account', 'value' => (string) $user->email],
                        ['label' => 'Role', 'value' => (string) $user->role],
                        ['label' => 'IP Address', 'value' => (string) $ip],
                        ['label' => 'Time (UTC)', 'value' => now()->utc()->format('Y-m-d H:i:s')],
                    ],
                    'footnote' => 'If you did not authorize this sign-in, reset your password and revoke active sessions immediately.',
                ]);

                app(NotificationOutboxService::class)->enqueue(
                    channel: NotificationOutbox::CHANNEL_EMAIL,
                    eventType: 'admin.security_login_alert',
                    recipient: trim($user->email),
                    payload: [
                        'text_body' => $alertMessage,
                        'html_body' => $alertHtml,
                    ],
                    idempotencyKey: 'admin-login-' . $user->id . '-' . Str::uuid(),
                    user: $user,
                    subject: 'Admin sign-in alert',
                    isSensitive: true,
                    relatedEntityType: 'user',
                    relatedEntityId: (string) $user->id,
                );
            }
        } catch (\Throwable $e) {
            Log::warning('Admin login security alert failed to enqueue.', [
                'user_id' => $user->id,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
