<?php

namespace Tests\Feature;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Contracts\Integrations\VtuProviderInterface;
use App\Models\AuditLog;
use App\Models\CableTvPackage;
use App\Models\CableTvProvider;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Models\ElectricityProvider;
use App\Models\User;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\CableTv\MockCableTvProvider;
use App\Services\Education\MockEducationPinProvider;
use App\Services\Electricity\MockElectricityProvider;
use App\Services\Vtu\MockVtuProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TransactionPinTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createCustomer(): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => 'PIN Test Customer',
            'email' => "pin-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_unauthenticated_access_is_rejected(): void
    {
        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '1234',
            'pin_confirmation' => '1234',
        ])->assertStatus(401);

        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '1234',
        ])->assertStatus(401);
    }

    public function test_first_time_pin_setup_hashes_pin_and_logs_audit_without_pin_value(): void
    {
        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '4829',
            'pin_confirmation' => '4829',
        ])
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.transaction_pin_set', true);

        $user->refresh();
        $this->assertNotNull($user->transaction_pin_hash);
        $this->assertNotSame('4829', $user->transaction_pin_hash);
        $this->assertTrue(Hash::check('4829', (string) $user->transaction_pin_hash));

        $audit = AuditLog::query()
            ->where('actor_id', $user->id)
            ->where('action', 'auth.transaction_pin_set')
            ->first();
        $this->assertNotNull($audit);
        $this->assertStringNotContainsString('4829', json_encode($audit->toArray()) ?: '');
    }

    public function test_pin_change_requires_correct_current_pin_and_rejects_wrong_current_pin(): void
    {
        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '1357',
            'pin_confirmation' => '1357',
        ])->assertOk();

        // Missing current_pin is rejected.
        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '2468',
            'pin_confirmation' => '2468',
        ])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'current_pin_required');

        // Wrong current_pin is rejected and preserves old PIN.
        $this->postJson('/api/v1/auth/transaction-pin', [
            'current_pin' => '9999',
            'pin' => '2468',
            'pin_confirmation' => '2468',
        ])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_current_pin');

        $user->refresh();
        $this->assertTrue(Hash::check('1357', (string) $user->transaction_pin_hash));

        // Correct current_pin updates the PIN and logs audit.
        $this->postJson('/api/v1/auth/transaction-pin', [
            'current_pin' => '1357',
            'pin' => '2468',
            'pin_confirmation' => '2468',
        ])
            ->assertOk()
            ->assertJsonPath('data.transaction_pin_set', true);

        $user->refresh();
        $this->assertTrue(Hash::check('2468', (string) $user->transaction_pin_hash));

        $audit = AuditLog::query()
            ->where('actor_id', $user->id)
            ->where('action', 'auth.transaction_pin_updated')
            ->first();
        $this->assertNotNull($audit);
        $encodedAudit = json_encode($audit->toArray()) ?: '';
        $this->assertStringNotContainsString('1357', $encodedAudit);
        $this->assertStringNotContainsString('2468', $encodedAudit);
    }

    public function test_pin_verification_succeeds_rejects_wrong_pin_and_resets_attempts_on_success(): void
    {
        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '5521',
            'pin_confirmation' => '5521',
        ])->assertOk();

        // Wrong PIN rejected.
        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '0000',
        ])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_transaction_pin')
            ->assertJsonPath('attempts_remaining', 4);

        // Correct PIN succeeds and resets failed attempts back to 0.
        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '5521',
        ])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // Next wrong PIN starts at 4 remaining again (attempts were reset).
        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '0000',
        ])
            ->assertStatus(422)
            ->assertJsonPath('attempts_remaining', 4);
    }

    public function test_five_failed_attempts_lock_out_for_fifteen_minutes_and_expire_after_lockout(): void
    {
        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/auth/transaction-pin', [
            'pin' => '7391',
            'pin_confirmation' => '7391',
        ])->assertOk();

        for ($i = 1; $i <= 4; $i++) {
            $this->postJson('/api/v1/auth/transaction-pin/verify', [
                'pin' => '1111',
            ])->assertStatus(422);
        }

        // 5th failed attempt triggers 15-minute lockout (429).
        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '1111',
        ])
            ->assertStatus(429)
            ->assertJsonPath('reason', 'transaction_pin_locked');

        // Even the correct PIN is blocked during the 15-minute lockout.
        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '7391',
        ])
            ->assertStatus(429)
            ->assertJsonPath('reason', 'transaction_pin_locked');

        // After 16 minutes, lockout expires and the correct PIN succeeds.
        $this->travel(16)->minutes();

        $this->postJson('/api/v1/auth/transaction-pin/verify', [
            'pin' => '7391',
        ])
            ->assertOk()
            ->assertJsonPath('data.verified', true);
    }

    public function test_all_five_purchase_endpoints_enforce_transaction_pin_before_wallet_debit_and_provider_calls(): void
    {
        config()->set('services.vtu.driver', 'mock');
        config()->set('services.electricity.driver', 'mock');
        config()->set('services.cable_tv.driver', 'mock');
        config()->set('services.education_pin.driver', 'mock');

        $this->app->instance(VtuProviderInterface::class, new MockVtuProvider());
        $this->app->instance(ElectricityProviderInterface::class, new MockElectricityProvider());
        $this->app->instance(CableTvProviderInterface::class, new MockCableTvProvider());
        $this->app->instance(EducationPinProviderInterface::class, new MockEducationPinProvider());

        $user = $this->createCustomer();
        $user->forceFill(['transaction_pin_hash' => Hash::make('4321')])->save();

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 5000000,
            'ledger_balance_kobo' => 5000000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        VtuProduct::create([
            'code' => 'AIR-MTN-PIN-TEST',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        VtuProduct::create([
            'code' => 'DATA-MTN-PIN-TEST',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'name' => 'MTN 1GB',
            'customer_price_kobo' => 35000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        ElectricityProvider::create([
            'code' => 'KEDCO',
            'name' => 'KEDCO — Kano & Katsina Electricity',
            'short_name' => 'KEDCO',
            'states_covered' => 'Katsina, Kano, Jigawa',
            'provider_code' => 'SECRET-AGG-KEDCO',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 50000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $dstv = CableTvProvider::create([
            'code' => CableTvProvider::CODE_DSTV,
            'name' => 'DStv Nigeria',
            'short_name' => 'DStv',
            'provider_code' => 'SECRET-VENDOR-DSTV',
            'supports_renewal' => true,
            'supports_bouquet_change' => true,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);
        CableTvPackage::create([
            'cable_tv_provider_id' => $dstv->id,
            'code' => 'DSTV-PADI',
            'name' => 'DStv Padi',
            'provider_package_code' => 'SECRET-BOUQUET-DSTV-PADI',
            'duration_months' => 1,
            'validity_days' => 30,
            'price_kobo' => 360000,
            'fee_kobo' => 10000,
            'active' => true,
        ]);

        $waec = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_WAEC,
            'name' => 'West African Examinations Council',
            'short_name' => 'WAEC',
            'provider_code' => 'SECRET-VENDOR-WAEC',
            'service_fee_kobo' => 5000,
            'active' => true,
        ]);
        EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-PIN-TEST',
            'name' => 'WAEC Result Checker',
            'exam_type' => 'WASSCE',
            'exam_session' => '2026',
            'provider_product_code' => 'SECRET-PROD-WAEC-01',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 350000,
            'fee_kobo' => 10000,
            'active' => true,
        ]);

        $endpoints = [
            ['/api/v1/vtu/orders/airtime', ['network' => 'MTN', 'phone' => '08012345678', 'amount' => 100]],
            ['/api/v1/vtu/orders/data', ['product_code' => 'DATA-MTN-PIN-TEST', 'network' => 'MTN', 'phone' => '08012345678']],
            ['/api/v1/electricity/orders', ['disco_code' => 'KEDCO', 'meter_type' => 'prepaid', 'meter_number' => '45029811402', 'amount' => 1000]],
            ['/api/v1/cable-tv/orders', ['provider_code' => 'DSTV', 'package_code' => 'DSTV-PADI', 'smartcard_number' => '1234567890']],
            ['/api/v1/education/orders', ['provider_code' => 'WAEC', 'product_code' => 'WAEC-PIN-TEST', 'quantity' => 1]],
        ];

        Sanctum::actingAs($user);

        // Even if client calls /transaction-pin/verify first, purchase endpoints must still require transaction_pin.
        $this->postJson('/api/v1/auth/transaction-pin/verify', ['pin' => '4321'])->assertOk();

        foreach ($endpoints as [$url, $payload]) {
            $balanceBefore = $wallet->fresh()->available_balance_kobo;

            // Missing PIN -> 422 without debiting wallet.
            $this->postJson($url, $payload, ['Idempotency-Key' => (string) Str::uuid()])
                ->assertStatus(422)
                ->assertJsonPath('reason', 'transaction_pin_required');

            $this->assertSame($balanceBefore, $wallet->fresh()->available_balance_kobo);

            // Wrong PIN -> 422 without debiting wallet.
            $this->postJson($url, array_merge($payload, ['transaction_pin' => '0000']), ['Idempotency-Key' => (string) Str::uuid()])
                ->assertStatus(422)
                ->assertJsonPath('reason', 'invalid_transaction_pin');

            $this->assertSame($balanceBefore, $wallet->fresh()->available_balance_kobo);

            // Valid PIN -> passes PIN gate and completes purchase.
            $res = $this->postJson($url, array_merge($payload, ['transaction_pin' => '4321']), ['Idempotency-Key' => (string) Str::uuid()]);
            $this->assertContains($res->status(), [201, 202], "{$url} returned {$res->status()}: {$res->getContent()}");
        }

        // 5 failed attempts on purchase endpoints trigger 15-minute lockout (429) even with correct PIN.
        for ($i = 1; $i <= 4; $i++) {
            $this->postJson('/api/v1/vtu/orders/airtime', [
                'network' => 'MTN',
                'phone' => '08012345678',
                'amount' => 100,
                'transaction_pin' => '9999',
            ], ['Idempotency-Key' => (string) Str::uuid()])->assertStatus(422);
        }

        $this->postJson('/api/v1/electricity/orders', [
            'disco_code' => 'KEDCO',
            'meter_type' => 'prepaid',
            'meter_number' => '45029811402',
            'amount' => 1000,
            'transaction_pin' => '9999',
        ], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertStatus(429)
            ->assertJsonPath('reason', 'transaction_pin_locked');

        $this->postJson('/api/v1/cable-tv/orders', [
            'provider_code' => 'DSTV',
            'package_code' => 'DSTV-PADI',
            'smartcard_number' => '1234567890',
            'transaction_pin' => '4321',
        ], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertStatus(429)
            ->assertJsonPath('reason', 'transaction_pin_locked');
    }
}
