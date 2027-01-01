<?php

namespace Tests\Feature;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Models\NotificationOutbox;
use App\Models\SupportTicket;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\Notifications\NotificationOutboxService;
use App\Services\Notifications\NotificationResponseNormalizer;
use App\Services\Payments\PaystackDepositService;
use App\Services\WalletLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class Phase62TransactionalEmailsTest extends TestCase
{
    use RefreshDatabase;

    private function bindFakePaystack(string $reference, int $amountKobo): void
    {
        $fakeGateway = new class($reference, $amountKobo) implements PaymentGatewayInterface {
            public function __construct(
                private readonly string $ref,
                private readonly int $amountKobo,
            ) {}

            public function gatewayName(): string
            {
                return 'paystack';
            }

            public function initializeTransaction(
                string $email,
                int $amountKobo,
                string $reference,
                array $metadata = [],
                ?string $callbackUrl = null
            ): array {
                return [
                    'reference' => $reference,
                    'access_code' => 'AC_' . $reference,
                    'authorization_url' => 'https://checkout.paystack.com/' . $reference,
                    'raw' => ['status' => true],
                ];
            }

            public function verifyTransaction(string $reference): array
            {
                return [
                    'status' => 'success',
                    'reference' => $reference,
                    'amount_kobo' => $this->amountKobo,
                    'currency' => 'NGN',
                    'channel' => 'card',
                    'paid_at' => now()->toIso8601String(),
                ];
            }

            public function isValidWebhookSignature(string $rawPayload, ?string $signatureHeader): bool
            {
                return true;
            }
        };

        $this->app->instance(PaymentGatewayInterface::class, $fakeGateway);
    }

    public function test_deposit_settled_twice_with_same_reference_credits_once_and_enqueues_one_email(): void
    {
        $user = User::create([
            'full_name' => 'Deposit Tester',
            'email' => 'deposit@danmusa.test',
            'phone' => '08031112222',
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DEP' . strtoupper(Str::random(6)),
        ]);
        $user->forceFill(['email_verified_at' => now()])->save();

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 100000,
            'ledger_balance_kobo' => 100000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $ref = 'PSK-TEST-9001';
        $this->bindFakePaystack($ref, 500000);

        $init = app(PaystackDepositService::class)->initialize($user, 500000, (string) Str::uuid());
        $depositRef = (string) $init['deposit']->reference;
        $paymentRef = (string) $init['payment']->reference;

        $ledger = app(WalletLedgerService::class);
        $verifiedPayload = [
            'status' => 'success',
            'reference' => $paymentRef,
            'amount_kobo' => 500000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => now()->toIso8601String(),
        ];

        $first = $ledger->settleVerifiedPaystackDeposit($paymentRef, $verifiedPayload, $user->id);
        $second = $ledger->settleVerifiedPaystackDeposit($paymentRef, $verifiedPayload, $user->id);

        $this->assertTrue($first['settled']);
        $this->assertFalse($first['already_settled']);
        $this->assertTrue($second['already_settled']);
        $this->assertSame(600000, $wallet->fresh()->available_balance_kobo);

        $emails = NotificationOutbox::query()
            ->where('event_type', 'wallet_deposit_credited')
            ->where('user_id', $user->id)
            ->get();

        $this->assertCount(1, $emails);
        $this->assertStringContainsString('₦5,000.00', (string) $emails->first()->subject);
        $this->assertStringContainsString($depositRef, (string) ($emails->first()->payload['html_body'] ?? ''));
        $this->assertStringContainsString('₦6,000.00', (string) ($emails->first()->payload['html_body'] ?? ''));
    }

    public function test_vtu_purchase_success_and_refund_enqueue_accurate_receipts(): void
    {
        config([
            'services.vtu.driver' => 'datasnap',
            'services.datasnap.base_url' => 'https://datasnap.ng',
            'services.datasnap.api_key' => 'test-datasnap-key',
            'services.datasnap.timeout' => 15,
        ]);

        $customer = User::create([
            'full_name' => 'Buyer One',
            'email' => 'buyer@danmusa.test',
            'phone' => '08034445555',
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'BUY' . strtoupper(Str::random(6)),
        ]);
        $customer->forceFill(['email_verified_at' => now()])->save();

        Wallet::create([
            'user_id' => $customer->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 200000,
            'ledger_balance_kobo' => 200000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $product = VtuProduct::create([
            'code' => 'MTN-SME-1GB-TEST',
            'provider' => 'datasnap',
            'provider_plan_id' => '101',
            'service' => 'data',
            'network' => 'MTN',
            'name' => '1GB SME (30 Days)',
            'category' => 'SME',
            'price_kobo' => 35000,
            'customer_price_kobo' => 35000,
            'reseller_price_kobo' => 32000,
            'is_active' => true,
        ]);

        Sanctum::actingAs($customer);

        Http::fake([
            'https://datasnap.ng/*' => Http::sequence()
                ->push(['transaction_status' => 0, 'status' => 'success', 'reference' => 'DS-OK-1'], 200)
                ->push(['transaction_status' => 1, 'message' => 'Vendor wallet empty'], 200),
        ]);

        $okRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'network' => 'MTN',
                'phone' => '08031234567',
                'product_code' => $product->code,
                'transaction_pin' => '1234',
            ]);
        $okRes->assertStatus(201)->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);

        $failRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'network' => 'MTN',
                'phone' => '08031234568',
                'product_code' => $product->code,
                'transaction_pin' => '1234',
            ]);
        $failRes->assertStatus(502)->assertJsonPath('data.order.status', VtuOrder::STATUS_REVERSED);

        $receipts = NotificationOutbox::query()
            ->where('event_type', 'transaction_status_update')
            ->where('user_id', $customer->id)
            ->orderBy('created_at')
            ->get();

        $this->assertCount(2, $receipts);

        $okEmail = $receipts[0];
        $this->assertStringContainsString('successful', strtolower((string) $okEmail->subject));
        $this->assertStringContainsString('08031234567', (string) ($okEmail->payload['html_body'] ?? ''));
        $this->assertStringContainsString('1GB SME (30 Days)', (string) ($okEmail->payload['html_body'] ?? ''));
        $this->assertStringContainsString('₦1,650.00', (string) ($okEmail->payload['html_body'] ?? ''));

        $refundEmail = $receipts[1];
        $this->assertStringContainsString('refunded', strtolower((string) $refundEmail->subject));
        $this->assertStringNotContainsString('Successful', (string) ($refundEmail->payload['html_body'] ?? ''));
        $this->assertStringContainsString('08031234568', (string) ($refundEmail->payload['html_body'] ?? ''));
        $this->assertStringContainsString('₦1,650.00', (string) ($refundEmail->payload['html_body'] ?? ''));
    }

    public function test_email_enqueue_failure_never_breaks_deposit(): void
    {
        $brokenOutbox = new class(
            app(SmsProviderInterface::class),
            app(EmailNotificationProviderInterface::class),
            app(NotificationResponseNormalizer::class),
        ) extends NotificationOutboxService {
            public function enqueueWalletDepositNotification(
                User $user,
                string $depositReference,
                int $amountKobo,
                string $channel = NotificationOutbox::CHANNEL_EMAIL,
                ?int $balanceAfterKobo = null,
            ): array {
                throw new \RuntimeException('Simulated outbox failure');
            }
        };

        $this->app->instance(NotificationOutboxService::class, $brokenOutbox);

        $user = User::create([
            'full_name' => 'Resilient User',
            'email' => 'resilient@danmusa.test',
            'phone' => '08036667777',
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'RES' . strtoupper(Str::random(6)),
        ]);
        $user->forceFill(['email_verified_at' => now()])->save();

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 0,
            'ledger_balance_kobo' => 0,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $ref = 'PSK-FAIL-OUTBOX';
        $this->bindFakePaystack($ref, 100000);

        $init = app(PaystackDepositService::class)->initialize($user, 100000, (string) Str::uuid());
        $paymentRef = (string) $init['payment']->reference;

        $settled = app(WalletLedgerService::class)->settleVerifiedPaystackDeposit($paymentRef, [
            'status' => 'success',
            'reference' => $paymentRef,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => now()->toIso8601String(),
        ], $user->id);

        $this->assertTrue($settled['settled']);
        $this->assertSame(100000, $wallet->fresh()->available_balance_kobo);
    }

    public function test_welcome_and_support_reply_emails_enqueue_clean_templates(): void
    {
        $regRes = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'New Customer',
            'email' => 'welcome@danmusa.test',
            'phone' => '08038889999',
            'state' => 'Katsina',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ]);
        $regRes->assertStatus(201);

        $welcome = NotificationOutbox::query()
            ->where('event_type', 'account_welcome')
            ->first();
        $this->assertNotNull($welcome);
        $this->assertSame('Welcome to SWIFTPAY DATA SUB', $welcome->subject);
        $this->assertStringContainsString('Fund wallet', (string) ($welcome->payload['html_body'] ?? ''));

        $customer = User::query()->where('email', 'welcome@danmusa.test')->firstOrFail();
        $customer->forceFill(['email_verified_at' => now()])->save();
        $admin = User::create([
            'full_name' => 'Support Admin',
            'email' => 'supadmin@danmusa.test',
            'phone' => '08030001111',
            'password' => 'Str0ngPass!23',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'SUP' . strtoupper(Str::random(6)),
        ]);

        $ticket = SupportTicket::create([
            'user_id' => $customer->id,
            'subject' => 'Data delay check',
            'category' => 'Customer Support',
            'priority' => 'normal',
            'status' => SupportTicket::STATUS_OPEN,
        ]);

        Sanctum::actingAs($admin);
        $this->patchJson("/api/v1/admin/tickets/{$ticket->id}/status", [
            'status' => 'in_progress',
            'message' => 'We have verified your transaction and credited your line.',
        ])->assertStatus(200);

        $replyMail = NotificationOutbox::query()
            ->where('event_type', 'support_ticket_reply')
            ->where('user_id', $customer->id)
            ->first();
        $this->assertNotNull($replyMail);
        $this->assertSame('Support ticket reply: Data delay check', $replyMail->subject);
        $this->assertStringContainsString(
            'We have verified your transaction and credited your line.',
            (string) ($replyMail->payload['html_body'] ?? '')
        );
    }

    public function test_unverified_email_does_not_receive_deposit_receipt(): void
    {
        $user = User::create([
            'full_name' => 'Unverified User',
            'email' => 'unverified@danmusa.test',
            'email_verified_at' => null,
            'phone' => '08039990000',
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'UNV' . strtoupper(Str::random(6)),
        ]);

        Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 0,
            'ledger_balance_kobo' => 0,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $this->bindFakePaystack('PSK-UNV-1', 100000);
        $init = app(PaystackDepositService::class)->initialize($user, 100000, (string) Str::uuid());
        $paymentRef = (string) $init['payment']->reference;

        $settled = app(WalletLedgerService::class)->settleVerifiedPaystackDeposit($paymentRef, [
            'status' => 'success',
            'reference' => $paymentRef,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => now()->toIso8601String(),
        ], $user->id);

        $this->assertTrue($settled['settled']);
        $this->assertSame(
            0,
            NotificationOutbox::query()
                ->where('event_type', 'wallet_deposit_credited')
                ->where('user_id', $user->id)
                ->count()
        );
    }
}
