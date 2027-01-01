<?php

namespace Tests\Feature;

use App\Http\Controllers\Api\V1\AuthController;
use App\Models\User;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Password as PasswordBroker;
use Tests\TestCase;

class AuthRecoveryAndGoogleTest extends TestCase
{
    use RefreshDatabase;

    public function test_nigerian_states_constant_contains_exact_37_options(): void
    {
        $this->assertCount(37, AuthController::NIGERIAN_STATES);
        $this->assertContains('Federal Capital Territory (FCT)', AuthController::NIGERIAN_STATES);
        $this->assertContains('Lagos', AuthController::NIGERIAN_STATES);
        $this->assertContains('Katsina', AuthController::NIGERIAN_STATES);
        $this->assertContains('Rivers', AuthController::NIGERIAN_STATES);
        $this->assertContains('Zamfara', AuthController::NIGERIAN_STATES);
    }

    public function test_registration_accepts_different_nigerian_states_and_rejects_invalid_state(): void
    {
        foreach (['Lagos', 'Federal Capital Territory (FCT)', 'Rivers'] as $index => $state) {
            $response = $this->postJson('/api/v1/auth/register', [
                'full_name' => "Customer {$index}",
                'email' => "customer{$index}@danmusadata.ng",
                'phone' => '0803111000' . $index,
                'password' => 'StrongPass123',
                'password_confirmation' => 'StrongPass123',
                'state' => $state,
            ]);

            $response->assertStatus(201)
                ->assertJsonPath('success', true)
                ->assertJsonPath('data.user.state', $state);
        }

        $invalidResponse = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Invalid State User',
            'email' => 'invalid-state@danmusadata.ng',
            'phone' => '08031119999',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Atlantis',
        ]);

        $invalidResponse->assertStatus(422)
            ->assertJsonValidationErrors(['state']);
    }

    public function test_forgot_password_returns_neutral_response_and_hashes_token(): void
    {
        $user = User::create([
            'full_name' => 'Amina Bello',
            'email' => 'amina@danmusadata.ng',
            'phone' => '08032223333',
            'password' => 'OldPass123!',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Kaduna',
            'referral_code' => 'DMSAMINA01',
        ]);

        $registeredResp = $this->postJson('/api/v1/auth/password/forgot', [
            'email' => 'amina@danmusadata.ng',
        ]);
        $unregisteredResp = $this->postJson('/api/v1/auth/password/forgot', [
            'email' => 'nobody@danmusadata.ng',
        ]);

        $registeredResp->assertStatus(200)
            ->assertJsonPath('success', true);
        $unregisteredResp->assertStatus(200)
            ->assertJsonPath('success', true);

        $this->assertSame(
            $registeredResp->json('message'),
            $unregisteredResp->json('message')
        );

        $challenge = \App\Models\OtpChallenge::query()
            ->where('user_id', $user->id)
            ->where('purpose', \App\Models\OtpChallenge::PURPOSE_PASSWORD_RESET)
            ->first();
        $this->assertNotNull($challenge);
        // Stored OTP hash must never be plaintext.
        $this->assertNotEmpty($challenge->otp_hash);
        $this->assertStringStartsWith('$2y$', (string) $challenge->otp_hash);
    }

    public function test_reset_password_validates_token_updates_password_and_revokes_tokens(): void
    {
        $user = User::create([
            'full_name' => 'Musa Ibrahim',
            'email' => 'musa@danmusadata.ng',
            'phone' => '08034445555',
            'password' => 'OldPass123!',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Kano',
            'referral_code' => 'DMSMUSA01',
        ]);

        $existingToken = $user->createToken('existing-device')->plainTextToken;
        $this->assertSame(1, $user->tokens()->count());

        $plainResetToken = PasswordBroker::broker('users')->createToken($user);

        // Invalid token must fail with 422.
        $badReset = $this->postJson('/api/v1/auth/password/reset', [
            'email' => $user->email,
            'token' => 'invalid-token-1234567890',
            'password' => 'NewStrongPass456',
            'password_confirmation' => 'NewStrongPass456',
        ]);
        $badReset->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_or_expired_reset_token');

        // Valid token succeeds and revokes existing Sanctum tokens.
        $goodReset = $this->postJson('/api/v1/auth/password/reset', [
            'email' => $user->email,
            'token' => $plainResetToken,
            'password' => 'NewStrongPass456',
            'password_confirmation' => 'NewStrongPass456',
        ]);
        $goodReset->assertStatus(200)
            ->assertJsonPath('success', true);

        $user->refresh();
        $this->assertTrue(Hash::check('NewStrongPass456', $user->password));
        $this->assertSame(0, $user->tokens()->count());

        // Revoked token cannot access protected endpoint.
        $this->withHeader('Authorization', 'Bearer ' . $existingToken)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(401);
    }

    public function test_google_auth_returns_503_when_unconfigured(): void
    {
        config(['services.google.client_ids' => '']);

        $response = $this->postJson('/api/v1/auth/google', [
            'id_token' => str_repeat('a', 40),
        ]);

        $response->assertStatus(503)
            ->assertJsonPath('reason', 'google_not_configured');
    }

    public function test_google_auth_registers_new_user_and_links_existing_reseller_safely(): void
    {
        config(['services.google.client_ids' => 'test-google-client-id.apps.googleusercontent.com']);

        Http::fake([
            'https://oauth2.googleapis.com/tokeninfo*' => Http::sequence()
                ->push([
                    'iss' => 'https://accounts.google.com',
                    'aud' => 'test-google-client-id.apps.googleusercontent.com',
                    'exp' => (string) (time() + 3600),
                    'sub' => 'google-sub-new-001',
                    'email' => 'zainab.google@danmusadata.ng',
                    'email_verified' => 'true',
                    'name' => 'Zainab Sadiq',
                ], 200)
                ->push([
                    'iss' => 'https://accounts.google.com',
                    'aud' => 'test-google-client-id.apps.googleusercontent.com',
                    'exp' => (string) (time() + 3600),
                    'sub' => 'google-sub-reseller-002',
                    'email' => 'reseller.google@danmusadata.ng',
                    'email_verified' => 'true',
                    'name' => 'Reseller Partner',
                ], 200)
                ->push(['error' => 'invalid_token'], 400),
        ]);

        // 1. New customer via Google gets account + wallet.
        $createResp = $this->postJson('/api/v1/auth/google', [
            'id_token' => str_repeat('x', 40),
            'state' => 'Federal Capital Territory (FCT)',
        ]);
        $createResp->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.user.email', 'zainab.google@danmusadata.ng')
            ->assertJsonPath('data.user.role', 'customer')
            ->assertJsonPath('data.user.state', 'Federal Capital Territory (FCT)')
            ->assertJsonPath('data.wallet.currency', 'NGN')
            ->assertJsonPath('data.is_new_user', true);

        // 2. Existing reseller links without duplicate account and preserves reseller role.
        $reseller = User::create([
            'full_name' => 'Reseller Partner',
            'email' => 'reseller.google@danmusadata.ng',
            'phone' => '08039998888',
            'password' => 'ResellerPass123!',
            'role' => 'reseller',
            'status' => 'Active',
            'state' => 'Kano',
            'referral_code' => 'DMSRES001',
        ]);
        Wallet::create([
            'user_id' => $reseller->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 250000,
            'ledger_balance_kobo' => 250000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $linkResp = $this->postJson('/api/v1/auth/google', [
            'id_token' => str_repeat('y', 40),
        ]);
        $linkResp->assertStatus(200)
            ->assertJsonPath('data.user.role', 'reseller')
            ->assertJsonPath('data.wallet.available_balance_kobo', 250000)
            ->assertJsonPath('data.is_new_user', false);
        $this->assertSame(1, User::where('email', 'reseller.google@danmusadata.ng')->count());

        // 3. Invalid Google token is rejected with 422.
        $invalidResp = $this->postJson('/api/v1/auth/google', [
            'id_token' => str_repeat('z', 40),
        ]);
        $invalidResp->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_google_token');
    }
}
