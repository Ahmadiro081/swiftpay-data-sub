<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Jobs\ProcessVtuNgWebhookJob;
use App\Models\User;
use App\Models\VtuNgWebhookEvent;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Vtu\VtuNgWebhookService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class VtuNgWebhookTest extends TestCase
{
    use RefreshDatabase;

    private const WEBHOOK_SECRET = 'vtung_webhook_secret_test_only_987654';
    private const SANDBOX_API_KEY = 'vtu_sk_test_sandbox_987654';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.vtu.driver', 'vtu_ng');
        config()->set('services.vtu_ng', [
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => self::SANDBOX_API_KEY,
            'webhook_secret' => self::WEBHOOK_SECRET,
            'timeout' => 25,
            'webhook_rate_limit_per_minute' => 120,
        ]);
        $this->app->forgetInstance(VtuProviderInterface::class);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(int $balanceKobo = 1000000): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'Webhook VTU User',
            'email' => "vtung-wh-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $balanceKobo,
            'ledger_balance_kobo' => $balanceKobo,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return compact('user', 'wallet');
    }

    private function seedAirtimeProduct(): VtuProduct
    {
        return VtuProduct::create([
            'code' => 'MTN-AIR-WH',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);
    }

    private function createPendingVtuNgOrder(User $user, int $amountNgn, string $custIdemKey): VtuOrder
    {
        Http::fake([
            'https://sandbox.vtu.ng/v1/bills/airtime' => Http::response([
                'message' => 'Your airtime purchase is being processed.',
                'transaction' => [
                    'id' => (string) Str::uuid(),
                    'reference' => 'BILL-PEND-' . strtoupper(Str::random(6)),
                    'status' => ['value' => 'processing', 'is_final' => false],
                ],
            ], 201),
        ]);

        Sanctum::actingAs($user);
        $res = $this->postJson('/api/v1/vtu/orders/airtime', [
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => $amountNgn,
            'transaction_pin' => '1234',
        ], ['Idempotency-Key' => $custIdemKey])->assertStatus(202);

        return VtuOrder::where('reference', $res->json('data.order.reference'))->firstOrFail();
    }

    private function postSignedWebhook(
        string $rawBody,
        ?string $signatureOverride = null,
        bool $omitSignature = false,
        ?string $deliveryId = null,
    ) {
        $headers = [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ];

        if (! $omitSignature) {
            $sig = $signatureOverride ?? ('sha256=' . hash_hmac('sha256', $rawBody, self::WEBHOOK_SECRET));
            $headers['HTTP_X_VTU_SIGNATURE_256'] = $sig;
        }

        if ($deliveryId !== null) {
            $headers['HTTP_X_VTU_DELIVERY'] = $deliveryId;
        }

        return $this->call('POST', '/api/webhooks/vtu-ng', [], [], [], $headers, $rawBody);
    }

    public function test_webhook_signature_validation_malformed_json_and_ping(): void
    {
        $pingBody = json_encode(['event' => 'ping', 'timestamp' => now()->toIso8601String()]);

        // 1. Missing signature -> 401
        $this->postSignedWebhook($pingBody, omitSignature: true)
            ->assertStatus(401)
            ->assertJsonPath('success', false);

        // 2. Incorrect prefixed, unprefixed 64-char, and malformed signatures -> 401
        $this->postSignedWebhook($pingBody, signatureOverride: 'sha256=' . str_repeat('a', 64))
            ->assertStatus(401)
            ->assertJsonPath('success', false);

        $unprefixedValidHex = hash_hmac('sha256', $pingBody, self::WEBHOOK_SECRET);
        $this->postSignedWebhook($pingBody, signatureOverride: $unprefixedValidHex)
            ->assertStatus(401)
            ->assertJsonPath('success', false);

        $this->postSignedWebhook($pingBody, signatureOverride: 'sha256=not-hex')
            ->assertStatus(401)
            ->assertJsonPath('success', false);

        $this->postSignedWebhook($pingBody, signatureOverride: 'SHA256=' . $unprefixedValidHex)
            ->assertStatus(401)
            ->assertJsonPath('success', false);

        // 3. Missing webhook secret fails closed -> 401
        config()->set('services.vtu_ng.webhook_secret', '');
        $this->postSignedWebhook($pingBody)
            ->assertStatus(401);
        config()->set('services.vtu_ng.webhook_secret', self::WEBHOOK_SECRET);

        // 4. Malformed JSON with valid signature -> 400 without DB mutation
        $this->postSignedWebhook('{not-valid-json')
            ->assertStatus(400)
            ->assertJsonPath('success', false);

        // 5. Valid ping acknowledgement -> 200 without financial processing
        $this->postSignedWebhook($pingBody)
            ->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.event', 'ping')
            ->assertJsonPath('data.processed', false);

        $this->assertSame(0, VtuNgWebhookEvent::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_transaction_completed_uses_persisted_idempotency_key_and_deduplicates(): void
    {
        $this->seedAirtimeProduct();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);

        $logs = [];
        Log::listen(function (MessageLogged $event) use (&$logs): void {
            $logs[] = $event->message . ' ' . json_encode($event->context);
        });

        $order = $this->createPendingVtuNgOrder($user, 1000, 'wh-cust-ok-1');
        $providerIdemKey = (string) ($order->metadata['provider_idempotency_key'] ?? '');
        $this->assertNotSame('', $providerIdemKey);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        $rawBody = json_encode([
            'event' => 'transaction.completed',
            'data' => [
                'idempotency_key' => $providerIdemKey,
                'reference' => 'BILL-FINAL-999',
                'status' => 'completed',
                'message' => 'Airtime delivered.',
            ],
        ]);

        // First delivery -> settles order as Successful, updates provider_reference, keeps provider_idempotency_key separate.
        $this->postSignedWebhook($rawBody, deliveryId: 'deliv-ok-1')
            ->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.duplicate', false);

        $order->refresh();
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $order->status);
        $this->assertSame('BILL-FINAL-999', $order->provider_reference);
        $this->assertSame($providerIdemKey, $order->metadata['provider_idempotency_key']);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());

        // Duplicate delivery -> deduplicated cleanly with zero duplicate financial operations.
        $this->postSignedWebhook($rawBody, deliveryId: 'deliv-ok-2')
            ->assertStatus(200)
            ->assertJsonPath('data.duplicate', true);

        $this->assertSame(1, VtuNgWebhookEvent::count());
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        // Webhook secret never appears in logs.
        $this->assertStringNotContainsString(self::WEBHOOK_SECRET, implode("\n", $logs));
    }

    public function test_failed_cancelled_and_refunded_events_refund_once_only(): void
    {
        $this->seedAirtimeProduct();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);

        $cases = [
            'transaction.failed' => 'wh-cust-fail-1',
            'transaction.cancelled' => 'wh-cust-cancel-1',
            'transaction.refunded' => 'wh-cust-refund-1',
        ];

        foreach ($cases as $eventName => $custKey) {
            $order = $this->createPendingVtuNgOrder($user, 500, $custKey);
            $providerKey = (string) $order->metadata['provider_idempotency_key'];

            $body = json_encode([
                'event' => $eventName,
                'data' => [
                    'idempotency_key' => $providerKey,
                    'reference' => 'BILL-' . strtoupper(Str::random(6)),
                    'message' => "Upstream {$eventName}",
                ],
            ]);

            $this->postSignedWebhook($body)->assertStatus(200);

            $order->refresh();
            $this->assertSame(VtuOrder::STATUS_REVERSED, $order->status);
            $this->assertSame(500000, $wallet->fresh()->available_balance_kobo);

            // Re-send a different failure event for the SAME order -> must NEVER refund twice!
            $followUpBody = json_encode([
                'event' => 'transaction.refunded',
                'data' => [
                    'idempotency_key' => $providerKey,
                    'reference' => $order->provider_reference,
                ],
            ]);
            $this->postSignedWebhook($followUpBody)->assertStatus(200);
            $this->assertSame(500000, $wallet->fresh()->available_balance_kobo);
        }

        // 3 orders x (1 debit + 1 reversal) = 6 ledger transactions total.
        $this->assertSame(6, WalletTransaction::count());
    }

    public function test_unknown_idempotency_key_never_falls_back_to_reference_and_out_of_order_events_are_safe(): void
    {
        $this->seedAirtimeProduct();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);

        $orderA = $this->createPendingVtuNgOrder($user, 1000, 'wh-ooo-A');
        $keyA = (string) $orderA->metadata['provider_idempotency_key'];

        // 1. Unknown idempotency_key even with matching data.reference must NOT match or mutate orderA!
        $unknownBody = json_encode([
            'event' => 'transaction.completed',
            'data' => [
                'idempotency_key' => (string) Str::uuid(),
                'reference' => $orderA->provider_reference,
            ],
        ]);
        $this->postSignedWebhook($unknownBody)->assertStatus(200);
        $this->assertSame(VtuOrder::STATUS_PENDING, $orderA->fresh()->status);

        // 2. Out-of-order: transaction.completed arrives first, then late transaction.failed arrives.
        $completeBody = json_encode([
            'event' => 'transaction.completed',
            'data' => [
                'idempotency_key' => $keyA,
                'reference' => 'BILL-OOO-OK',
            ],
        ]);
        $lateFailBody = json_encode([
            'event' => 'transaction.failed',
            'data' => [
                'idempotency_key' => $keyA,
                'reference' => 'BILL-OOO-OK',
            ],
        ]);

        $this->postSignedWebhook($completeBody)->assertStatus(200);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $orderA->fresh()->status);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        $this->postSignedWebhook($lateFailBody)->assertStatus(200);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $orderA->fresh()->status);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());

        // 3. Out-of-order reverse: transaction.failed arrives first, then late transaction.completed arrives.
        $orderB = $this->createPendingVtuNgOrder($user, 500, 'wh-ooo-B');
        $keyB = (string) $orderB->metadata['provider_idempotency_key'];

        $failB = json_encode([
            'event' => 'transaction.failed',
            'data' => [
                'idempotency_key' => $keyB,
                'reference' => 'BILL-OOO-FAIL',
            ],
        ]);
        $lateCompleteB = json_encode([
            'event' => 'transaction.completed',
            'data' => [
                'idempotency_key' => $keyB,
                'reference' => 'BILL-OOO-FAIL',
            ],
        ]);

        $this->postSignedWebhook($failB)->assertStatus(200);
        $this->assertSame(VtuOrder::STATUS_REVERSED, $orderB->fresh()->status);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        $this->postSignedWebhook($lateCompleteB)->assertStatus(200);
        $this->assertSame(VtuOrder::STATUS_REVERSED, $orderB->fresh()->status);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(3, WalletTransaction::count());
    }

    public function test_queue_job_failure_marks_webhook_event_failed_and_allows_retry_recovery(): void
    {
        $this->seedAirtimeProduct();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);

        $order = $this->createPendingVtuNgOrder($user, 500, 'wh-qfail-1');
        $providerKey = (string) $order->metadata['provider_idempotency_key'];

        $rawBody = json_encode([
            'event' => 'transaction.completed',
            'data' => [
                'idempotency_key' => $providerKey,
                'reference' => 'BILL-QFAIL-1',
            ],
        ]);

        // Simulate initial durable registration followed by permanent queue job failure.
        $service = $this->app->make(VtuNgWebhookService::class);
        $registered = $service->registerWebhookEvent('transaction.completed', $providerKey, 'BILL-QFAIL-1', 'deliv-qf-1');
        $webhookRecord = $registered['webhook_event'];
        $this->assertNotNull($webhookRecord);

        $job = new ProcessVtuNgWebhookJob(
            event: 'transaction.completed',
            mappedOutcome: VtuProviderInterface::OUTCOME_SUCCESS,
            idempotencyKey: $providerKey,
            providerReference: 'BILL-QFAIL-1',
            message: 'Completed',
            webhookEventId: $webhookRecord->id,
        );
        $job->failed(new \RuntimeException('Simulated transient DB outage'));

        $webhookRecord->refresh();
        $this->assertSame(VtuNgWebhookEvent::STATUS_FAILED, $webhookRecord->status);
        $this->assertNotNull($webhookRecord->processed_at);

        // Retrying the same webhook delivery recovers cleanly and completes the order.
        $this->postSignedWebhook($rawBody, deliveryId: 'deliv-qf-1')
            ->assertStatus(200)
            ->assertJsonPath('data.duplicate', false);

        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $order->fresh()->status);
        $this->assertSame(VtuNgWebhookEvent::STATUS_PROCESSED, $webhookRecord->fresh()->status);
        $this->assertSame(450000, $wallet->fresh()->available_balance_kobo);
    }
}
