<?php

namespace Tests\Feature;

use App\Models\Deposit;
use App\Models\Payment;
use App\Models\PaystackWebhookEvent;
use App\Models\User;
use App\Models\VirtualAccount;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PaystackDedicatedVirtualAccountTest extends TestCase
{
    use RefreshDatabase;

    private const WEBHOOK_ENDPOINT = '/api/webhooks/paystack';
    private const FAKE_SECRET = 'sk_test_dva_secret_never_leak';
    private const FAKE_WEBHOOK_SECRET = 'whsec_test_dva_signing_key';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_dva',
            'secret_key' => self::FAKE_SECRET,
            'webhook_secret' => self::FAKE_WEBHOOK_SECRET,
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'currency' => 'NGN',
            'timeout' => 10,
            'min_deposit_ngn' => 500,
            'max_deposit_ngn' => 2000000,
            'init_rate_limit_per_minute' => 10,
            'verify_rate_limit_per_minute' => 20,
            'webhook_rate_limit_per_minute' => 120,
            'dva_preferred_bank' => 'test-bank',
            'dva_country' => 'NG',
            'dva_require_identity' => false,
        ]);
        config()->set('services.virtual_account_provider', 'monnify');
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createCustomerWithWallet(string $status = 'Active'): array
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'full_name' => 'Amina Bello',
            'email' => "amina.{$suffix}@example.com",
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Str0ngPass!123',
            'role' => 'customer',
            'status' => $status,
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(6)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 100000,
            'ledger_balance_kobo' => 100000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return ['user' => $user, 'wallet' => $wallet];
    }

    private function postSignedWebhook(array $payload, ?string $signatureOverride = null): TestResponse
    {
        $rawBody = json_encode($payload, JSON_THROW_ON_ERROR);
        $signature = $signatureOverride ?? hash_hmac('sha512', $rawBody, self::FAKE_WEBHOOK_SECRET);

        return $this->call(
            'POST',
            self::WEBHOOK_ENDPOINT,
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_ACCEPT' => 'application/json',
                'HTTP_X_PAYSTACK_SIGNATURE' => $signature,
            ],
            $rawBody,
        );
    }

    public function test_successful_asynchronous_dva_request_and_webhook_assignment(): void
    {
        ['user' => $user] = $this->createCustomerWithWallet();
        Sanctum::actingAs($user->fresh());

        Http::fake([
            'https://api.paystack.co/customer' => Http::response([
                'status' => true,
                'message' => 'Customer created',
                'data' => [
                    'customer_code' => 'CUS_test_12345',
                    'email' => $user->email,
                    'identified' => false,
                ],
            ], 200),
            'https://api.paystack.co/dedicated_account/assign' => Http::response([
                'status' => true,
                'message' => 'Assign dedicated account in progress',
            ], 200),
        ]);

        $requestResponse = $this->postJson('/api/v1/wallet/deposit-account/paystack');
        $requestResponse->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.provider', 'paystack')
            ->assertJsonPath('data.assignment_status', 'pending')
            ->assertJsonPath('data.virtual_account', null);

        // Must never create an active VirtualAccount before Paystack confirms via webhook.
        $this->assertDatabaseCount('virtual_accounts', 0);

        $webhookResponse = $this->postSignedWebhook([
            'event' => 'dedicatedaccount.assign.success',
            'data' => [
                'customer' => [
                    'customer_code' => 'CUS_test_12345',
                    'email' => $user->email,
                ],
                'dedicated_account' => [
                    'id' => 98765,
                    'account_name' => 'DANMUSA / Amina Bello',
                    'account_number' => '9988776655',
                    'bank' => [
                        'name' => 'Test Bank',
                        'id' => 99,
                        'slug' => 'test-bank',
                    ],
                ],
            ],
        ]);

        $webhookResponse->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.assignment_status', 'active')
            ->assertJsonPath('data.account_number', '9988776655');

        $this->assertDatabaseHas('virtual_accounts', [
            'user_id' => $user->id,
            'provider' => VirtualAccount::PROVIDER_PAYSTACK,
            'account_number' => '9988776655',
            'bank_name' => 'Test Bank',
            'status' => VirtualAccount::STATUS_ACTIVE,
        ]);

        $fetchResponse = $this->getJson('/api/v1/wallet/deposit-account/paystack');
        $fetchResponse->assertOk()
            ->assertJsonPath('data.assignment_status', 'active')
            ->assertJsonPath('data.virtual_account.account_number', '9988776655')
            ->assertJsonPath('data.virtual_account.bank_name', 'Test Bank');
    }

    public function test_failed_dva_assignment_webhook_marks_failed_without_creating_account(): void
    {
        ['user' => $user] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_fail_001';
        $user->paystack_dva_status = VirtualAccount::STATUS_PENDING;
        $user->save();

        $response = $this->postSignedWebhook([
            'event' => 'dedicatedaccount.assign.failed',
            'data' => [
                'customer' => [
                    'customer_code' => 'CUS_fail_001',
                    'email' => $user->email,
                ],
                'reason' => 'Bank validation failed for customer.',
            ],
        ]);

        $response->assertOk()
            ->assertJsonPath('data.assignment_status', 'failed');

        $this->assertDatabaseCount('virtual_accounts', 0);

        Sanctum::actingAs($user->fresh());
        $this->getJson('/api/v1/wallet/deposit-account/paystack')
            ->assertOk()
            ->assertJsonPath('data.assignment_status', 'failed')
            ->assertJsonPath('data.virtual_account', null);
    }

    public function test_customer_identification_success_and_failure_webhooks_and_identity_requirement(): void
    {
        config()->set('services.paystack.dva_require_identity', true);
        ['user' => $user] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_kyc_001';
        $user->save();

        Sanctum::actingAs($user->fresh());
        // Without BVN/account details when identity is required, request fails safely.
        $this->postJson('/api/v1/wallet/deposit-account/paystack')
            ->assertStatus(422)
            ->assertJsonPath('reason', 'identity_validation_required');

        // Customer identification failed webhook
        $this->postSignedWebhook([
            'event' => 'customeridentification.failed',
            'data' => [
                'customer_code' => 'CUS_kyc_001',
                'email' => $user->email,
                'reason' => 'BVN mismatch',
            ],
        ])->assertOk()->assertJsonPath('data.identified', false);

        $this->assertSame('identification_failed', $user->fresh()->paystack_dva_status);
        $this->assertNull($user->fresh()->kyc_verified_at);

        // Customer identification success webhook
        $this->postSignedWebhook([
            'event' => 'customeridentification.success',
            'data' => [
                'customer_code' => 'CUS_kyc_001',
                'email' => $user->email,
            ],
        ])->assertOk()->assertJsonPath('data.identified', true);

        $this->assertNotNull($user->fresh()->kyc_verified_at);
    }

    public function test_successful_dedicated_account_deposit_and_duplicate_webhook_protection(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_dep_001';
        $user->paystack_dva_status = VirtualAccount::STATUS_ACTIVE;
        $user->save();

        VirtualAccount::create([
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'provider' => VirtualAccount::PROVIDER_PAYSTACK,
            'environment' => 'test',
            'account_reference' => 'PSK-DVA-777',
            'account_name' => 'DANMUSA / Amina Bello',
            'account_number' => '9012345678',
            'bank_name' => 'Test Bank',
            'bank_code' => 'test-bank',
            'currency' => 'NGN',
            'status' => VirtualAccount::STATUS_ACTIVE,
        ]);

        $reference = 'PSK-DVA-TX-10001';

        Http::fake([
            "https://api.paystack.co/transaction/verify/{$reference}" => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'reference' => $reference,
                    'status' => 'success',
                    'amount' => 250000,
                    'currency' => 'NGN',
                    'channel' => 'dedicated_nuban',
                    'paid_at' => '2026-12-20T15:00:00Z',
                    'customer' => [
                        'email' => $user->email,
                        'customer_code' => 'CUS_dep_001',
                    ],
                    'authorization' => [
                        'channel' => 'dedicated_nuban',
                        'receiver_bank_account_number' => '9012345678',
                    ],
                ],
            ], 200),
        ]);

        $payload = [
            'event' => 'charge.success',
            'data' => [
                'reference' => $reference,
                'amount' => 250000,
                'currency' => 'NGN',
                'channel' => 'dedicated_nuban',
                'authorization' => [
                    'receiver_bank_account_number' => '9012345678',
                ],
            ],
        ];

        $first = $this->postSignedWebhook($payload);
        $first->assertOk()
            ->assertJsonPath('data.settled', true)
            ->assertJsonPath('data.already_settled', false);

        $this->assertSame(350000, $wallet->fresh()->available_balance_kobo);
        $this->assertDatabaseCount('deposits', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseCount('wallet_transactions', 1);

        // Duplicate webhook delivery must not credit again.
        $duplicate = $this->postSignedWebhook($payload);
        $duplicate->assertOk()
            ->assertJsonPath('data.duplicate', true);

        $this->assertSame(350000, $wallet->fresh()->available_balance_kobo);
        $this->assertDatabaseCount('wallet_transactions', 1);
        $this->assertDatabaseHas('paystack_webhook_events', [
            'event_type' => 'charge.success',
            'status' => PaystackWebhookEvent::STATUS_PROCESSED,
        ]);
    }

    public function test_invalid_webhook_signature_is_rejected(): void
    {
        $response = $this->postSignedWebhook([
            'event' => 'charge.success',
            'data' => ['reference' => 'REF-INVALID-SIG'],
        ], 'bad_signature');

        $response->assertStatus(401);
        $this->assertDatabaseCount('paystack_webhook_events', 0);
    }

    public function test_incorrect_currency_or_amount_is_rejected_without_crediting_wallet(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createCustomerWithWallet();

        VirtualAccount::create([
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'provider' => VirtualAccount::PROVIDER_PAYSTACK,
            'environment' => 'test',
            'account_reference' => 'PSK-DVA-888',
            'account_name' => 'DANMUSA / Amina Bello',
            'account_number' => '9098765432',
            'bank_name' => 'Test Bank',
            'currency' => 'NGN',
            'status' => VirtualAccount::STATUS_ACTIVE,
        ]);

        Http::fake([
            'https://api.paystack.co/transaction/verify/PSK-USD-1' => Http::response([
                'status' => true,
                'data' => [
                    'reference' => 'PSK-USD-1',
                    'status' => 'success',
                    'amount' => 100000,
                    'currency' => 'USD',
                    'channel' => 'dedicated_nuban',
                    'authorization' => [
                        'receiver_bank_account_number' => '9098765432',
                    ],
                ],
            ], 200),
        ]);

        $response = $this->postSignedWebhook([
            'event' => 'charge.success',
            'data' => [
                'reference' => 'PSK-USD-1',
                'channel' => 'dedicated_nuban',
                'authorization' => [
                    'receiver_bank_account_number' => '9098765432',
                ],
            ],
        ]);

        $response->assertStatus(422)
            ->assertJsonPath('reason', 'currency_mismatch');

        $this->assertSame(100000, $wallet->fresh()->available_balance_kobo);
        $this->assertDatabaseCount('wallet_transactions', 0);
    }

    public function test_unknown_account_number_does_not_credit_any_wallet(): void
    {
        ['wallet' => $wallet] = $this->createCustomerWithWallet();

        Http::fake([
            'https://api.paystack.co/transaction/verify/PSK-UNK-1' => Http::response([
                'status' => true,
                'data' => [
                    'reference' => 'PSK-UNK-1',
                    'status' => 'success',
                    'amount' => 50000,
                    'currency' => 'NGN',
                    'channel' => 'dedicated_nuban',
                    'authorization' => [
                        'receiver_bank_account_number' => '0000000000',
                    ],
                ],
            ], 200),
        ]);

        $response = $this->postSignedWebhook([
            'event' => 'charge.success',
            'data' => [
                'reference' => 'PSK-UNK-1',
                'channel' => 'dedicated_nuban',
                'authorization' => [
                    'receiver_bank_account_number' => '0000000000',
                ],
            ],
        ]);

        $response->assertOk()
            ->assertJsonPath('data.settled', false)
            ->assertJsonPath('data.reason', 'virtual_account_not_found');

        $this->assertSame(100000, $wallet->fresh()->available_balance_kobo);
    }

    public function test_unauthorized_and_suspended_customer_access_are_blocked(): void
    {
        $this->getJson('/api/v1/wallet/deposit-account/paystack')->assertStatus(401);
        $this->postJson('/api/v1/wallet/deposit-account/paystack')->assertStatus(401);

        ['user' => $suspended] = $this->createCustomerWithWallet('Suspended');
        Sanctum::actingAs($suspended);

        $this->postJson('/api/v1/wallet/deposit-account/paystack')->assertStatus(403);
    }

    public function test_pending_dva_recovers_from_paystack_customer_endpoint_and_is_idempotent(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_rec_001';
        $user->paystack_dva_status = VirtualAccount::STATUS_PENDING;
        $user->paystack_dva_note = 'Dedicated virtual account assignment is in progress.';
        $user->save();

        Http::fake([
            'https://api.paystack.co/customer/CUS_rec_001' => Http::response([
                'status' => true,
                'message' => 'Customer retrieved',
                'data' => [
                    'customer_code' => 'CUS_rec_001',
                    'email' => $user->email,
                    'identified' => true,
                    'dedicated_account' => [
                        'id' => 54321,
                        'account_name' => 'DANMUSA / Amina Bello',
                        'account_number' => '9911223344',
                        'currency' => 'NGN',
                        'active' => true,
                        'assigned' => true,
                        'bank' => [
                            'name' => 'Test Bank',
                            'id' => 99,
                            'slug' => 'test-bank',
                        ],
                    ],
                ],
            ], 200),
        ]);

        Sanctum::actingAs($user->fresh());

        $first = $this->getJson('/api/v1/wallet/deposit-account/paystack');
        $first->assertOk()
            ->assertJsonPath('data.assignment_status', 'active')
            ->assertJsonPath('data.virtual_account.account_number', '9911223344')
            ->assertJsonPath('data.virtual_account.bank_name', 'Test Bank');

        $this->assertDatabaseCount('virtual_accounts', 1);
        $this->assertSame(100000, $wallet->fresh()->available_balance_kobo);

        // Repeated refresh must not re-call Paystack or create duplicate virtual accounts.
        $second = $this->getJson('/api/v1/wallet/deposit-account/paystack');
        $second->assertOk()
            ->assertJsonPath('data.assignment_status', 'active')
            ->assertJsonPath('data.virtual_account.account_number', '9911223344');

        $this->assertDatabaseCount('virtual_accounts', 1);
        Http::assertSentCount(1);
    }

    public function test_pending_dva_recovery_ignores_missing_inactive_mismatched_and_non_ngn_accounts(): void
    {
        ['user' => $user] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_edge_001';
        $user->paystack_dva_status = VirtualAccount::STATUS_PENDING;
        $user->save();

        Sanctum::actingAs($user->fresh());

        // 1. Missing dedicated_account
        Http::fake([
            'https://api.paystack.co/customer/CUS_edge_001' => Http::sequence()
                ->push([
                    'status' => true,
                    'data' => [
                        'customer_code' => 'CUS_edge_001',
                        'email' => $user->email,
                        'dedicated_account' => null,
                    ],
                ], 200)
                // 2. Inactive account
                ->push([
                    'status' => true,
                    'data' => [
                        'customer_code' => 'CUS_edge_001',
                        'email' => $user->email,
                        'dedicated_account' => [
                            'account_number' => '9911000001',
                            'currency' => 'NGN',
                            'active' => false,
                            'assigned' => true,
                            'bank' => ['name' => 'Test Bank'],
                        ],
                    ],
                ], 200)
                // 3. Non-NGN account
                ->push([
                    'status' => true,
                    'data' => [
                        'customer_code' => 'CUS_edge_001',
                        'email' => $user->email,
                        'dedicated_account' => [
                            'account_number' => '9911000002',
                            'currency' => 'USD',
                            'active' => true,
                            'assigned' => true,
                            'bank' => ['name' => 'Test Bank'],
                        ],
                    ],
                ], 200)
                // 4. Mismatched customer email
                ->push([
                    'status' => true,
                    'data' => [
                        'customer_code' => 'CUS_edge_001',
                        'email' => 'other@example.com',
                        'dedicated_account' => [
                            'account_number' => '9911000003',
                            'currency' => 'NGN',
                            'active' => true,
                            'assigned' => true,
                            'bank' => ['name' => 'Test Bank'],
                        ],
                    ],
                ], 200),
        ]);

        for ($i = 0; $i < 4; $i++) {
            $this->getJson('/api/v1/wallet/deposit-account/paystack')
                ->assertOk()
                ->assertJsonPath('data.assignment_status', 'pending')
                ->assertJsonPath('data.virtual_account', null);
        }

        $this->assertDatabaseCount('virtual_accounts', 0);
    }

    public function test_pending_dva_recovery_preserves_pending_when_paystack_api_fails(): void
    {
        ['user' => $user] = $this->createCustomerWithWallet();
        $user->paystack_customer_code = 'CUS_err_001';
        $user->paystack_dva_status = VirtualAccount::STATUS_PENDING;
        $user->save();

        Http::fake([
            'https://api.paystack.co/customer/CUS_err_001' => Http::response([
                'status' => false,
                'message' => 'Service unavailable',
            ], 503),
        ]);

        Sanctum::actingAs($user->fresh());

        $this->getJson('/api/v1/wallet/deposit-account/paystack')
            ->assertOk()
            ->assertJsonPath('data.assignment_status', 'pending')
            ->assertJsonPath('data.virtual_account', null);

        $this->assertDatabaseCount('virtual_accounts', 0);
    }

    public function test_webhook_treats_concurrent_duplicate_event_hash_constraint_as_duplicate(): void
    {
        $payload = [
            'event' => 'charge.success',
            'data' => [
                'reference' => 'PSK-RACE-DUP-001',
                'channel' => 'dedicated_nuban',
                'amount' => 100000,
                'currency' => 'NGN',
            ],
        ];
        $rawBody = json_encode($payload, JSON_THROW_ON_ERROR);
        $eventHash = hash('sha256', $rawBody);

        $injected = false;
        PaystackWebhookEvent::creating(function () use (&$injected, $eventHash): void {
            if ($injected) {
                return;
            }
            $injected = true;
            \Illuminate\Support\Facades\DB::table('paystack_webhook_events')->insert([
                'id' => (string) Str::uuid(),
                'event_hash' => $eventHash,
                'event_type' => 'charge.success',
                'reference' => 'PSK-RACE-DUP-001',
                'status' => PaystackWebhookEvent::STATUS_RECEIVED,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        try {
            $this->postSignedWebhook($payload)
                ->assertOk()
                ->assertJsonPath('success', true)
                ->assertJsonPath('message', 'Webhook already processed.')
                ->assertJsonPath('data.duplicate', true)
                ->assertJsonPath('data.processed', false)
                ->assertJsonPath('data.settled', false)
                ->assertJsonPath('data.already_settled', true);
        } finally {
            PaystackWebhookEvent::flushEventListeners();
        }
    }

    public function test_webhook_propagates_unrelated_database_failures_for_retry(): void
    {
        $payload = [
            'event' => 'charge.success',
            'data' => [
                'reference' => 'PSK-DB-ERR-001',
                'channel' => 'dedicated_nuban',
                'amount' => 100000,
                'currency' => 'NGN',
            ],
        ];

        PaystackWebhookEvent::creating(function (): void {
            $pdoException = new \PDOException('SQLSTATE[HY000]: General error: 2006 MySQL server has gone away', 2006);
            $pdoException->errorInfo = ['HY000', 2006, 'MySQL server has gone away'];
            throw new QueryException('mysql', 'insert into paystack_webhook_events ...', [], $pdoException);
        });

        try {
            $this->postSignedWebhook($payload)
                ->assertStatus(500);
        } finally {
            PaystackWebhookEvent::flushEventListeners();
        }
    }
}
