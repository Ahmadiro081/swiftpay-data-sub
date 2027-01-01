<?php

namespace Tests\Unit;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\PaymentGatewayException;
use App\Models\Deposit;
use App\Models\IdempotencyKey;
use App\Models\Payment;
use App\Models\WalletTransaction;
use App\Services\Payments\PaystackService;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use LogicException;
use Tests\TestCase;

class PaystackServiceTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Http::preventStrayRequests();
    }

    public function test_centralized_services_config_exposes_all_seven_independent_integrations(): void
    {
        $services = config('services');

        foreach (['paystack', 'vtu', 'electricity', 'cable_tv', 'education_pin', 'sms', 'email_notifications'] as $key) {
            $this->assertArrayHasKey($key, $services);
            $this->assertIsArray($services[$key]);
        }

        // Provider-agnostic defaults — no VTU/bill/SMS vendor is hardcoded
        $this->assertSame('null', config('services.vtu.driver'));
        $this->assertSame('null', config('services.electricity.driver'));
        $this->assertSame('null', config('services.cable_tv.driver'));
        $this->assertSame('null', config('services.education_pin.driver'));
        $this->assertSame('null', config('services.sms.driver'));
        $this->assertSame('https://api.paystack.co', config('services.paystack.base_url'));

        // All integration interfaces load cleanly
        $this->assertTrue(interface_exists(PaymentGatewayInterface::class));
        $this->assertTrue(interface_exists(VtuProviderInterface::class));
        $this->assertTrue(interface_exists(ElectricityProviderInterface::class));
        $this->assertTrue(interface_exists(CableTvProviderInterface::class));
        $this->assertTrue(interface_exists(EducationPinProviderInterface::class));
        $this->assertTrue(interface_exists(SmsProviderInterface::class));
    }

    public function test_container_binds_payment_gateway_interface_to_paystack_service(): void
    {
        $gateway = $this->app->make(PaymentGatewayInterface::class);

        $this->assertInstanceOf(PaystackService::class, $gateway);
        $this->assertSame('paystack', $gateway->gatewayName());
    }

    public function test_initialize_throws_without_sending_http_when_secret_key_missing(): void
    {
        Http::fake();

        $service = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => '',
        ]);

        $this->assertFalse($service->isConfigured());

        try {
            $service->initializeTransaction('customer@danmusa.local', 50000, 'DMS-DEP-001');
            $this->fail('Expected PaymentGatewayException when secret key is missing.');
        } catch (PaymentGatewayException $e) {
            $this->assertSame('Paystack secret key is not configured.', $e->getMessage());
        }

        Http::assertNothingSent();
    }

    public function test_initialize_transaction_sends_kobo_payload_and_normalizes_response(): void
    {
        Http::fake([
            'https://api.paystack.co/transaction/initialize' => Http::response([
                'status' => true,
                'message' => 'Authorization URL created',
                'data' => [
                    'authorization_url' => 'https://checkout.paystack.com/mock-session',
                    'access_code' => 'mock_access_code_123',
                    'reference' => 'DMS-DEP-1001',
                ],
            ], 200),
        ]);

        $service = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => 'sk_test_fake_unit_only',
            'currency' => 'NGN',
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'timeout' => 10,
        ]);

        $result = $service->initializeTransaction(
            email: 'customer@danmusa.local',
            amountKobo: 250000,
            reference: 'DMS-DEP-1001',
            metadata: ['deposit_id' => 'dep-uuid-1'],
        );

        $this->assertSame('DMS-DEP-1001', $result['reference']);
        $this->assertSame('https://checkout.paystack.com/mock-session', $result['authorization_url']);
        $this->assertSame('mock_access_code_123', $result['access_code']);

        Http::assertSent(function (Request $request): bool {
            return $request->url() === 'https://api.paystack.co/transaction/initialize'
                && $request->method() === 'POST'
                && $request->hasHeader('Authorization', 'Bearer sk_test_fake_unit_only')
                && $request['email'] === 'customer@danmusa.local'
                && $request['amount'] === 250000
                && $request['reference'] === 'DMS-DEP-1001'
                && $request['currency'] === 'NGN'
                && $request['callback_url'] === 'https://swiftpaydatasub.com.ng/wallet/callback'
                && $request['metadata'] === ['deposit_id' => 'dep-uuid-1'];
        });
    }

    public function test_verify_transaction_normalizes_verified_payload(): void
    {
        Http::fake([
            'https://api.paystack.co/transaction/verify/DMS-DEP-1001' => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'reference' => 'DMS-DEP-1001',
                    'status' => 'success',
                    'amount' => 250000,
                    'currency' => 'NGN',
                    'channel' => 'card',
                    'gateway_response' => 'Successful',
                    'paid_at' => '2026-12-13T12:00:00.000Z',
                    'customer' => [
                        'email' => 'customer@danmusa.local',
                    ],
                ],
            ], 200),
        ]);

        $service = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => 'sk_test_fake_unit_only',
        ]);

        $result = $service->verifyTransaction('DMS-DEP-1001');

        $this->assertSame('DMS-DEP-1001', $result['reference']);
        $this->assertSame('success', $result['status']);
        $this->assertSame(250000, $result['amount_kobo']);
        $this->assertSame('NGN', $result['currency']);
        $this->assertSame('card', $result['channel']);
        $this->assertSame('customer@danmusa.local', $result['customer_email']);
    }

    public function test_verify_transaction_throws_on_upstream_error(): void
    {
        Http::fake([
            'https://api.paystack.co/transaction/verify/DMS-MISSING' => Http::response([
                'status' => false,
                'message' => 'Transaction reference not found',
            ], 404),
        ]);

        $service = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => 'sk_test_fake_unit_only',
        ]);

        try {
            $service->verifyTransaction('DMS-MISSING');
            $this->fail('Expected PaymentGatewayException on 404.');
        } catch (PaymentGatewayException $e) {
            $this->assertSame(404, $e->httpStatus);
            $this->assertSame('Transaction reference not found', $e->getMessage());
            $this->assertStringNotContainsString('sk_test_fake_unit_only', $e->getMessage());
        }
    }

    public function test_webhook_hmac_sha512_validation_accepts_valid_and_rejects_invalid_signatures(): void
    {
        $rawBody = '{"event":"charge.success","data":{"reference":"DMS-DEP-1001","amount":250000}}';
        $secret = 'sk_test_webhook_signing_key';
        $validSignature = hash_hmac('sha512', $rawBody, $secret);

        // Fallback to secret_key when webhook_secret is omitted
        $serviceFallback = new PaystackService([
            'secret_key' => $secret,
            'webhook_secret' => '',
        ]);

        $this->assertTrue($serviceFallback->isValidWebhookSignature($rawBody, $validSignature));
        $this->assertTrue($serviceFallback->isValidWebhookSignature($rawBody, strtoupper($validSignature)));
        $this->assertFalse($serviceFallback->isValidWebhookSignature($rawBody . ' ', $validSignature));
        $this->assertFalse($serviceFallback->isValidWebhookSignature($rawBody, 'invalid_signature'));
        $this->assertFalse($serviceFallback->isValidWebhookSignature($rawBody, null));
        $this->assertFalse($serviceFallback->isValidWebhookSignature($rawBody, ''));

        // Explicit webhook_secret takes precedence over secret_key
        $dedicatedSecret = 'whsec_test_dedicated_key';
        $serviceDedicated = new PaystackService([
            'secret_key' => $secret,
            'webhook_secret' => $dedicatedSecret,
        ]);

        $this->assertFalse($serviceDedicated->isValidWebhookSignature($rawBody, $validSignature));
        $this->assertTrue(
            $serviceDedicated->isValidWebhookSignature($rawBody, hash_hmac('sha512', $rawBody, $dedicatedSecret))
        );

        // Fail-closed when no key is configured
        $unconfigured = new PaystackService([
            'secret_key' => '',
            'webhook_secret' => '',
        ]);
        $this->assertFalse($unconfigured->isValidWebhookSignature($rawBody, $validSignature));
    }

    public function test_phase_1_models_enforce_types_and_ledger_immutability(): void
    {
        $deposit = new Deposit([
            'amount_kobo' => '100000',
            'fee_kobo' => '0',
            'net_amount_kobo' => '100000',
            'channel' => Deposit::CHANNEL_PAYSTACK,
            'status' => Deposit::STATUS_PENDING,
        ]);
        $this->assertSame(100000, $deposit->amount_kobo);
        $this->assertSame(100000, $deposit->net_amount_kobo);

        $payment = new Payment([
            'amount_kobo' => '100000',
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'status' => Payment::STATUS_INITIALIZED,
            'gateway_payload' => ['status' => true],
        ]);
        $this->assertSame(100000, $payment->amount_kobo);
        $this->assertSame(['status' => true], $payment->gateway_payload);

        $idempotency = new IdempotencyKey([
            'response_status' => '201',
            'response_body' => ['success' => true],
        ]);
        $this->assertSame(201, $idempotency->response_status);
        $this->assertSame(['success' => true], $idempotency->response_body);

        // WalletTransaction immutability guard blocks updates & deletes before any DB query executes
        $tx = new WalletTransaction([
            'amount_kobo' => '100000',
            'balance_before_kobo' => '0',
            'balance_after_kobo' => '100000',
        ]);
        $this->assertSame(100000, $tx->amount_kobo);

        $tx->exists = true;
        $tx->status = WalletTransaction::STATUS_FAILED;

        $updateBlocked = false;
        try {
            $tx->save();
        } catch (LogicException) {
            $updateBlocked = true;
        }
        $this->assertTrue($updateBlocked, 'WalletTransaction updates must be blocked.');

        $deleteBlocked = false;
        try {
            $tx->delete();
        } catch (LogicException) {
            $deleteBlocked = true;
        }
        $this->assertTrue($deleteBlocked, 'WalletTransaction deletes must be blocked.');
    }
}
