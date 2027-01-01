<?php

namespace Tests\Feature;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\NotificationProviderException;
use App\Models\CableTvOrder;
use App\Models\CableTvPackage;
use App\Models\CableTvProvider;
use App\Models\Deposit;
use App\Models\EducationPinOrder;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Models\ElectricityOrder;
use App\Models\ElectricityProvider;
use App\Models\IdempotencyKey;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\Payment;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\CableTv\CableTvService;
use App\Services\CableTv\MockCableTvProvider;
use App\Services\Education\EducationPinService;
use App\Services\Education\MockEducationPinProvider;
use App\Services\Electricity\ElectricityBillService;
use App\Services\Electricity\MockElectricityProvider;
use App\Services\Notifications\Email\MockEmailNotificationProvider;
use App\Services\Notifications\NotificationOutboxService;
use App\Services\Notifications\Sms\MockSmsProvider;
use App\Services\Operations\FinancialReconciliationService;
use App\Services\Operations\MaintenanceService;
use App\Services\Operations\NotificationDispatchRunner;
use App\Services\Operations\OperationalLockManager;
use App\Services\Operations\OperationalMonitoringService;
use App\Services\Vtu\MockVtuProvider;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class BackgroundOperationsAndReconciliationTest extends TestCase
{
    use RefreshDatabase;

    private MockVtuProvider $mockVtu;
    private MockElectricityProvider $mockElectricity;
    private MockCableTvProvider $mockCableTv;
    private MockEducationPinProvider $mockEducation;
    private MockSmsProvider $mockSms;
    private MockEmailNotificationProvider $mockEmail;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: strictly isolated SQLite :memory:, zero live calls.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack.secret_key', 'sk_test_mock_only_key');
        config()->set('services.paystack.base_url', 'https://api.paystack.co');
        config()->set('services.vtu.driver', 'mock');
        config()->set('services.electricity.driver', 'mock');
        config()->set('services.cable_tv.driver', 'mock');
        config()->set('services.education_pin.driver', 'mock');
        config()->set('services.sms.driver', 'mock');
        config()->set('services.email_notifications.driver', 'mock');

        config()->set('operations.reconciliation.min_age_seconds', 0);
        config()->set('operations.reconciliation.paystack_min_age_seconds', 120);
        config()->set('operations.reconciliation.paystack_max_age_hours', 72);
        config()->set('operations.reconciliation.batch_size', 25);
        config()->set('operations.notifications.batch_size', 50);
        config()->set('operations.maintenance', [
            'enabled' => true,
            'batch_size' => 500,
            'otp_expired_retention_hours' => 24,
            'notification_sent_retention_days' => 30,
            'notification_failed_retention_days' => 90,
            'stale_idempotency_reservation_minutes' => 60,
            'schedule_daily_at' => '02:30',
            'lock_ttl_seconds' => 300,
        ]);

        $this->mockVtu = new MockVtuProvider();
        $this->mockElectricity = new MockElectricityProvider();
        $this->mockCableTv = new MockCableTvProvider();
        $this->mockEducation = new MockEducationPinProvider();
        $this->mockSms = new MockSmsProvider();
        $this->mockEmail = new MockEmailNotificationProvider();

        $this->app->instance(VtuProviderInterface::class, $this->mockVtu);
        $this->app->instance(ElectricityProviderInterface::class, $this->mockElectricity);
        $this->app->instance(CableTvProviderInterface::class, $this->mockCableTv);
        $this->app->instance(EducationPinProviderInterface::class, $this->mockEducation);
        $this->app->instance(SmsProviderInterface::class, $this->mockSms);
        $this->app->instance(EmailNotificationProviderInterface::class, $this->mockEmail);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(int $balanceKobo = 5000000): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'Ops Test Customer',
            'email' => "ops-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'TestPass123!',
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

    public function test_laravel_scheduler_registers_all_background_tasks_with_overlap_protection(): void
    {
        /** @var Schedule $schedule */
        $schedule = $this->app->make(Schedule::class);
        $events = collect($schedule->events());

        $notifyEvent = $events->first(fn ($e) => str_contains((string) $e->command, 'danmusa:notifications:dispatch'));
        $reconcileEvent = $events->first(fn ($e) => str_contains((string) $e->command, 'danmusa:reconcile'));
        $maintenanceEvent = $events->first(fn ($e) => str_contains((string) $e->command, 'danmusa:maintenance:run'));

        $this->assertNotNull($notifyEvent, 'Expected danmusa:notifications:dispatch to be scheduled.');
        $this->assertNotNull($reconcileEvent, 'Expected danmusa:reconcile to be scheduled.');
        $this->assertNotNull($maintenanceEvent, 'Expected danmusa:maintenance:run to be scheduled.');

        $this->assertTrue($notifyEvent->withoutOverlapping);
        $this->assertTrue($reconcileEvent->withoutOverlapping);
        $this->assertTrue($maintenanceEvent->withoutOverlapping);

        $this->assertSame('* * * * *', $notifyEvent->expression);
        $this->assertSame('*/5 * * * *', $reconcileEvent->expression);
        $this->assertSame('30 2 * * *', $maintenanceEvent->expression);

        // Ensure no unauthenticated maintenance HTTP endpoints were exposed.
        $this->postJson('/api/v1/maintenance/run')->assertStatus(404);
        $this->getJson('/api/v1/ops/status')->assertStatus(404);
    }

    public function test_operational_locks_prevent_concurrent_duplicate_execution(): void
    {
        ['user' => $user] = $this->createUserWithWallet();

        /** @var NotificationOutboxService $outbox */
        $outbox = $this->app->make(NotificationOutboxService::class);
        $outbox->enqueueSecurityAlert($user, 'login', 'New sign-in.', 'ntf:lock:test:1', 'email');

        // Hold notification dispatch lock externally.
        $notifyLock = Cache::lock(OperationalLockManager::LOCK_PREFIX . NotificationDispatchRunner::OPERATION_NAME, 60);
        $this->assertTrue($notifyLock->get());

        try {
            $notifyRunner = $this->app->make(NotificationDispatchRunner::class);
            $skipped = $notifyRunner->run();
            $this->assertFalse($skipped['acquired']);
            $this->assertSame('skipped_locked', $skipped['status']);
            $this->assertCount(0, $this->mockEmail->recordedEmails);

            $this->artisan('danmusa:notifications:dispatch')->assertSuccessful();
            $this->assertCount(0, $this->mockEmail->recordedEmails);
        } finally {
            $notifyLock->release();
        }

        // After lock release, execution proceeds cleanly.
        $this->artisan('danmusa:notifications:dispatch')->assertSuccessful();
        $this->assertCount(1, $this->mockEmail->recordedEmails);

        // Hold reconciliation & maintenance locks and verify both skip safely.
        $reconLock = Cache::lock(OperationalLockManager::LOCK_PREFIX . FinancialReconciliationService::OPERATION_NAME, 60);
        $maintLock = Cache::lock(OperationalLockManager::LOCK_PREFIX . MaintenanceService::OPERATION_NAME, 60);
        $this->assertTrue($reconLock->get());
        $this->assertTrue($maintLock->get());

        try {
            $reconRes = $this->app->make(FinancialReconciliationService::class)->reconcileAll();
            $this->assertFalse($reconRes['acquired']);
            $this->assertSame('skipped_locked', $reconRes['status']);

            $maintRes = $this->app->make(MaintenanceService::class)->runAll();
            $this->assertFalse($maintRes['acquired']);
            $this->assertSame('skipped_locked', $maintRes['status']);
        } finally {
            $reconLock->release();
            $maintLock->release();
        }
    }

    public function test_scheduled_notification_dispatch_handles_backoff_retries_and_failure_isolation(): void
    {
        ['user' => $user] = $this->createUserWithWallet();

        /** @var NotificationOutboxService $outbox */
        $outbox = $this->app->make(NotificationOutboxService::class);

        $emailOk = $outbox->enqueueWalletDepositNotification($user, 'DMS-DEP-OPS-1', 100000, 'email')['outbox'];
        $smsRetry = $outbox->enqueueSecurityAlert($user, 'alert_1', 'Security notice.', 'ntf:ops:sms:retry', 'sms')['outbox'];
        $smsPermFail = $outbox->enqueueSecurityAlert($user, 'alert_2', 'Invalid target.', 'ntf:ops:sms:fail', 'sms')['outbox'];

        $this->mockSms->usingSendHandler(function (array $rec) use ($smsPermFail): array {
            if (($rec['options']['reference'] ?? null) === $smsPermFail->reference) {
                throw new NotificationProviderException('Permanent failure', isRetryable: false, errorCode: 'sms_rejected', httpStatus: 400);
            }

            throw new NotificationProviderException('Temporary timeout', isRetryable: true, errorCode: 'sms_timeout', httpStatus: 504);
        });

        // First run: email sent, smsRetry becomes retryable, smsPermFail becomes failed.
        $this->artisan('danmusa:notifications:dispatch')->assertSuccessful();

        $this->assertSame(NotificationOutbox::STATUS_SENT, $emailOk->fresh()->status);
        $this->assertSame(NotificationOutbox::STATUS_RETRYABLE, $smsRetry->fresh()->status);
        $this->assertSame(1, $smsRetry->fresh()->attempts);
        $this->assertSame(NotificationOutbox::STATUS_FAILED, $smsPermFail->fresh()->status);
        $this->assertSame(1, $smsPermFail->fresh()->attempts);

        // Immediate second run must respect retry backoff and not re-attempt smsRetry.
        $this->artisan('danmusa:notifications:dispatch')->assertSuccessful();
        $this->assertSame(1, $smsRetry->fresh()->attempts);
        $this->assertCount(1, $this->mockEmail->recordedEmails);

        // Advance past backoff (30s) and let SMS provider succeed.
        $this->travel(35)->seconds();
        $this->mockSms->usingSendHandler(null)->setDefaultOutcome(SmsProviderInterface::OUTCOME_SENT);

        $this->artisan('danmusa:notifications:dispatch')->assertSuccessful();

        $this->assertSame(NotificationOutbox::STATUS_SENT, $smsRetry->fresh()->status);
        $this->assertSame(2, $smsRetry->fresh()->attempts);
        $this->assertCount(1, $this->mockEmail->recordedEmails, 'Already-sent email must never duplicate.');
    }

    public function test_reconciliation_handles_all_five_domains_respects_flags_preserves_idempotency_and_never_auto_refunds_uncertain(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(5000000);

        $logs = [];
        Log::listen(function (MessageLogged $event) use (&$logs): void {
            $logs[] = $event->message . ' ' . json_encode($event->context);
        });

        // --- 1. Paystack deposits: 1 eligible, 1 too new, 1 too old ---
        $eligibleDeposit = Deposit::create([
            'reference' => 'DMS-DEP-REC-ELIG',
            'idempotency_key' => 'idem-dep-elig',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 200000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 200000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);
        $eligiblePayment = Payment::create([
            'reference' => 'DMS-PAY-REC-ELIG',
            'user_id' => $user->id,
            'deposit_id' => $eligibleDeposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 200000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);
        DB::table('payments')->where('id', $eligiblePayment->id)->update(['created_at' => now()->subMinutes(10)]);

        $tooNewDeposit = Deposit::create([
            'reference' => 'DMS-DEP-REC-NEW',
            'idempotency_key' => 'idem-dep-new',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 100000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 100000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);
        Payment::create([
            'reference' => 'DMS-PAY-REC-NEW',
            'user_id' => $user->id,
            'deposit_id' => $tooNewDeposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);

        $tooOldDeposit = Deposit::create([
            'reference' => 'DMS-DEP-REC-OLD',
            'idempotency_key' => 'idem-dep-old',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 100000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 100000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);
        $tooOldPayment = Payment::create([
            'reference' => 'DMS-PAY-REC-OLD',
            'user_id' => $user->id,
            'deposit_id' => $tooOldDeposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);
        DB::table('payments')->where('id', $tooOldPayment->id)->update(['created_at' => now()->subHours(100)]);

        Http::fake([
            'https://api.paystack.co/transaction/verify/DMS-PAY-REC-ELIG' => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'status' => 'success',
                    'reference' => 'DMS-PAY-REC-ELIG',
                    'amount' => 200000,
                    'currency' => 'NGN',
                    'channel' => 'card',
                    'paid_at' => now()->toIso8601String(),
                ],
            ], 200),
        ]);

        // --- 2. VTU orders: 1 flagged uncertain -> resolves success; 1 non-flagged -> skipped ---
        VtuProduct::create([
            'code' => 'MTN-AIRTIME-OPS',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);
        $this->mockVtu->setDefaultOutcome('timeout');
        $vtuService = $this->app->make(VtuPurchaseService::class);
        $vtuPending = $vtuService->purchaseAirtime($user, 'MTN', '08031234567', 100000, 'idem-vtu-rec-1')['order'];
        $this->assertSame(VtuOrder::STATUS_PENDING, $vtuPending->status);

        // Non-flagged Pending VTU order (must NOT be reconciled externally).
        VtuOrder::create([
            'reference' => 'DMS-AIR-NOFLAG-1',
            'user_id' => $user->id,
            'service' => VtuOrder::SERVICE_AIRTIME,
            'network' => 'MTN',
            'recipient' => '08031234567',
            'amount_kobo' => 50000,
            'fee_kobo' => 0,
            'total_charged_kobo' => 50000,
            'status' => VtuOrder::STATUS_PENDING,
            'metadata' => ['reconciliation_required' => false],
        ]);

        // --- 3. Electricity order: prepaid timeout -> reconciles to Successful with token ---
        ElectricityProvider::create([
            'code' => 'EKEDC',
            'name' => 'Eko Electric',
            'short_name' => 'EKEDC',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 50000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);
        $this->mockElectricity->setDefaultVendOutcome('timeout');
        $elecService = $this->app->make(ElectricityBillService::class);
        $elecPending = $elecService->purchase(
            user: $user,
            discoCode: 'EKEDC',
            meterNumber: '45123456789',
            meterType: 'prepaid',
            amountKobo: 200000,
            customerPhone: null,
            idempotencyKey: 'idem-elec-rec-1',
        )['order'];
        $this->assertSame(ElectricityOrder::STATUS_PENDING, $elecPending->status);

        // --- 4. Cable TV order: timeout -> reconciles to confirmed failure -> atomic refund ---
        $dstv = CableTvProvider::create([
            'code' => CableTvProvider::CODE_DSTV,
            'name' => 'DStv Nigeria',
            'short_name' => 'DStv',
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);
        CableTvPackage::create([
            'cable_tv_provider_id' => $dstv->id,
            'code' => 'DSTV-COMPACT',
            'name' => 'DStv Compact',
            'duration_months' => 1,
            'price_kobo' => 150000,
            'active' => true,
        ]);
        $this->mockCableTv->setDefaultVendOutcome('timeout');
        $cableService = $this->app->make(CableTvService::class);
        $cablePending = $cableService->purchase(
            user: $user,
            providerCode: 'DSTV',
            packageCode: 'DSTV-COMPACT',
            packageId: null,
            smartcardNumber: '1029384756',
            subscriptionType: 'renew',
            requestedDurationMonths: 1,
            customerPhone: null,
            idempotencyKey: 'idem-cable-rec-1',
        )['order'];
        $this->assertSame(CableTvOrder::STATUS_PENDING, $cablePending->status);

        // --- 5. Education PIN orders: #1 stays uncertain (NO auto-refund!), #2 resolves to Successful ---
        $waec = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_WAEC,
            'name' => 'WAEC',
            'short_name' => 'WAEC',
            'service_fee_kobo' => 5000,
            'active' => true,
        ]);
        EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-PIN',
            'name' => 'WAEC Checker',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 380000,
            'active' => true,
        ]);
        $this->mockEducation->setDefaultOutcome('timeout');
        $eduService = $this->app->make(EducationPinService::class);
        $eduUncertain = $eduService->purchase($user, 'WAEC', 'WAEC-PIN', null, 1, null, null, 'idem-edu-rec-1')['order'];
        $eduResolves = $eduService->purchase($user, 'WAEC', 'WAEC-PIN', null, 1, null, null, 'idem-edu-rec-2')['order'];

        // Expected balance before reconciliation:
        // 5,000,000 - 100,000 (VTU) - 210,000 (Elec) - 160,000 (Cable) - 385,000 (Edu1) - 385,000 (Edu2) = 3,760,000
        $this->assertSame(3760000, $wallet->fresh()->available_balance_kobo);

        // Configure upstream status query outcomes for reconciliation run.
        $secretPin = '5544-3322-1100';
        $this->mockVtu->usingStatusHandler(fn (string $ref): array => [
            'status' => 'success',
            'provider_reference' => 'VTU-RECON-OK',
            'message' => 'Delivered.',
        ]);
        $this->mockElectricity->usingStatusHandler(fn (string $ref): array => [
            'status' => 'success',
            'provider_reference' => 'ELEC-RECON-OK',
            'token' => '1122-3344-5566-7788-9900',
            'units' => '25.0 kWh',
            'message' => 'Token generated.',
        ]);
        $this->mockCableTv->usingStatusHandler(fn (string $ref): array => [
            'status' => 'failed',
            'provider_reference' => 'CABLE-RECON-FAIL',
            'message' => 'Confirmed failure.',
        ]);
        $this->mockEducation->usingStatusHandler(function (string $ref) use ($eduResolves, $secretPin): array {
            if ($ref === $eduResolves->reference) {
                return [
                    'status' => 'success',
                    'provider_reference' => 'EDU-RECON-OK',
                    'pins' => [['pin' => $secretPin, 'serial_number' => 'WAECSN5544332211']],
                    'message' => 'Issued.',
                ];
            }

            return [
                'status' => 'pending',
                'provider_reference' => 'EDU-STILL-PENDING',
                'message' => 'Still awaiting WAEC confirmation.',
            ];
        });

        // Execute centralized reconciliation across all 5 domains!
        $reconService = $this->app->make(FinancialReconciliationService::class);
        $firstRun = $reconService->reconcileAll();

        $this->assertTrue($firstRun['acquired']);
        $this->assertSame(1, $firstRun['domains']['paystack']['settled']);
        $this->assertSame(1, $firstRun['domains']['paystack']['scanned']);
        $this->assertSame(1, $firstRun['domains']['vtu']['settled']);
        $this->assertSame(1, $firstRun['domains']['vtu']['scanned']);
        $this->assertSame(1, $firstRun['domains']['electricity']['settled']);
        $this->assertSame(1, $firstRun['domains']['cable_tv']['refunded']);
        $this->assertSame(1, $firstRun['domains']['education_pin']['settled']);
        $this->assertSame(1, $firstRun['domains']['education_pin']['still_pending']);
        $this->assertSame(0, $firstRun['domains']['education_pin']['refunded']);

        // Paystack only polled the single eligible deposit (neither too-new nor too-old!).
        Http::assertSentCount(1);

        // Verify post-reconciliation balances:
        // 3,760,000 + 200,000 (Paystack deposit settled) + 160,000 (Cable TV confirmed failure refunded) = 4,120,000
        // Uncertain Education PIN #1 was NOT auto-refunded!
        $this->assertSame(4120000, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(Deposit::STATUS_APPROVED, $eligibleDeposit->fresh()->status);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $vtuPending->fresh()->status);
        $this->assertSame(ElectricityOrder::STATUS_SUCCESSFUL, $elecPending->fresh()->status);
        $this->assertSame(CableTvOrder::STATUS_REVERSED, $cablePending->fresh()->status);
        $this->assertSame(EducationPinOrder::STATUS_PENDING, $eduUncertain->fresh()->status);
        $this->assertSame(EducationPinOrder::STATUS_SUCCESSFUL, $eduResolves->fresh()->status);

        // Verify zero PINs or credentials leaked into logs.
        $allLogs = implode("\n", $logs);
        $this->assertStringNotContainsString($secretPin, $allLogs);
        $this->assertStringNotContainsString('sk_test_mock_only_key', $allLogs);

        // Second reconciliation run is strictly idempotent: finalized orders never re-polled or double-credited/refunded!
        $secondRun = $reconService->reconcileAll();
        $this->assertSame(0, $secondRun['domains']['paystack']['scanned']);
        $this->assertSame(0, $secondRun['domains']['vtu']['scanned']);
        $this->assertSame(0, $secondRun['domains']['electricity']['scanned']);
        $this->assertSame(0, $secondRun['domains']['cable_tv']['scanned']);
        $this->assertSame(1, $secondRun['domains']['education_pin']['scanned']);
        $this->assertSame(1, $secondRun['domains']['education_pin']['still_pending']);
        $this->assertSame(4120000, $wallet->fresh()->available_balance_kobo);
    }

    public function test_reconciliation_isolates_order_exceptions_and_skips_unconfigured_providers(): void
    {
        ['user' => $user] = $this->createUserWithWallet(5000000);

        VtuProduct::create([
            'code' => 'AIRTEL-AIR-OPS',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'Airtel',
            'name' => 'Airtel Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $this->mockVtu->setDefaultOutcome('timeout');
        $vtuService = $this->app->make(VtuPurchaseService::class);
        $orderCrash = $vtuService->purchaseAirtime($user, 'Airtel', '08021234567', 50000, 'idem-iso-crash')['order'];
        $orderGood = $vtuService->purchaseAirtime($user, 'Airtel', '08021234567', 50000, 'idem-iso-good')['order'];

        $this->mockVtu->usingStatusHandler(function (string $ref) use ($orderCrash): array {
            if ($ref === $orderCrash->reference) {
                throw new RuntimeException('Unexpected upstream parse explosion');
            }

            return ['status' => 'success', 'provider_reference' => 'VTU-ISO-OK', 'message' => 'OK'];
        });

        $recon = $this->app->make(FinancialReconciliationService::class);
        $result = $recon->reconcileAll(domains: [FinancialReconciliationService::DOMAIN_VTU]);

        $this->assertSame(2, $result['domains']['vtu']['scanned']);
        $this->assertSame(1, $result['domains']['vtu']['errors']);
        $this->assertSame(1, $result['domains']['vtu']['settled']);
        $this->assertSame(VtuOrder::STATUS_PENDING, $orderCrash->fresh()->status);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $orderGood->fresh()->status);

        // Unconfigured Paystack skips gracefully without throwing or making HTTP requests.
        config()->set('services.paystack.secret_key', '');
        $paystackSkip = $recon->reconcileAll(domains: [FinancialReconciliationService::DOMAIN_PAYSTACK]);
        $this->assertSame('skipped_unconfigured', $paystackSkip['domains']['paystack']['status']);
    }

    public function test_maintenance_enforces_retention_and_preserves_completed_idempotency_and_wallet_ledger(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(1000000);

        // --- OTP challenges ---
        $oldExpiredOtp = OtpChallenge::create([
            'user_id' => $user->id,
            'purpose' => OtpChallenge::PURPOSE_ACCOUNT_VERIFICATION,
            'channel' => OtpChallenge::CHANNEL_SMS,
            'destination_hash' => hash('sha256', 'a'),
            'destination_masked' => '080****0001',
            'otp_hash' => Hash::make('old'),
            'expires_at' => now()->subHours(30),
            'resend_available_at' => now()->subHours(29),
        ]);
        $recentExpiredOtp = OtpChallenge::create([
            'user_id' => $user->id,
            'purpose' => OtpChallenge::PURPOSE_ACCOUNT_VERIFICATION,
            'channel' => OtpChallenge::CHANNEL_SMS,
            'destination_hash' => hash('sha256', 'b'),
            'destination_masked' => '080****0002',
            'otp_hash' => Hash::make('recent'),
            'expires_at' => now()->subHours(2),
            'resend_available_at' => now()->subHour(),
        ]);
        $activeOtp = OtpChallenge::create([
            'user_id' => $user->id,
            'purpose' => OtpChallenge::PURPOSE_ACCOUNT_VERIFICATION,
            'channel' => OtpChallenge::CHANNEL_SMS,
            'destination_hash' => hash('sha256', 'c'),
            'destination_masked' => '080****0003',
            'otp_hash' => Hash::make('active'),
            'expires_at' => now()->addMinutes(10),
            'resend_available_at' => now()->addMinute(),
        ]);

        // --- Notification outbox records ---
        $agedSent = NotificationOutbox::create([
            'reference' => 'DMS-NTF-AGED-SENT',
            'idempotency_key' => 'ntf:maint:aged-sent',
            'user_id' => $user->id,
            'channel' => 'email',
            'event_type' => 'receipt',
            'recipient' => 'user@danmusa.test',
            'recipient_masked' => 'us***@danmusa.test',
            'status' => NotificationOutbox::STATUS_SENT,
            'sent_at' => now()->subDays(35),
        ]);
        $recentSent = NotificationOutbox::create([
            'reference' => 'DMS-NTF-RECENT-SENT',
            'idempotency_key' => 'ntf:maint:recent-sent',
            'user_id' => $user->id,
            'channel' => 'email',
            'event_type' => 'receipt',
            'recipient' => 'user@danmusa.test',
            'recipient_masked' => 'us***@danmusa.test',
            'status' => NotificationOutbox::STATUS_SENT,
            'sent_at' => now()->subDays(5),
        ]);
        $agedFailed = NotificationOutbox::create([
            'reference' => 'DMS-NTF-AGED-FAIL',
            'idempotency_key' => 'ntf:maint:aged-fail',
            'user_id' => $user->id,
            'channel' => 'sms',
            'event_type' => 'alert',
            'recipient' => '08031234567',
            'recipient_masked' => '080****4567',
            'status' => NotificationOutbox::STATUS_FAILED,
            'failed_at' => now()->subDays(95),
        ]);
        $recentFailed = NotificationOutbox::create([
            'reference' => 'DMS-NTF-RECENT-FAIL',
            'idempotency_key' => 'ntf:maint:recent-fail',
            'user_id' => $user->id,
            'channel' => 'sms',
            'event_type' => 'alert',
            'recipient' => '08031234567',
            'recipient_masked' => '080****4567',
            'status' => NotificationOutbox::STATUS_FAILED,
            'failed_at' => now()->subDays(40),
        ]);
        $pendingOld = NotificationOutbox::create([
            'reference' => 'DMS-NTF-PENDING-OLD',
            'idempotency_key' => 'ntf:maint:pending-old',
            'user_id' => $user->id,
            'channel' => 'email',
            'event_type' => 'receipt',
            'recipient' => 'user@danmusa.test',
            'recipient_masked' => 'us***@danmusa.test',
            'status' => NotificationOutbox::STATUS_PENDING,
        ]);
        $retryableOld = NotificationOutbox::create([
            'reference' => 'DMS-NTF-RETRY-OLD',
            'idempotency_key' => 'ntf:maint:retry-old',
            'user_id' => $user->id,
            'channel' => 'email',
            'event_type' => 'receipt',
            'recipient' => 'user@danmusa.test',
            'recipient_masked' => 'us***@danmusa.test',
            'status' => NotificationOutbox::STATUS_RETRYABLE,
        ]);
        DB::table('notification_outbox')->whereIn('id', [$pendingOld->id, $retryableOld->id])->update(['created_at' => now()->subDays(120), 'updated_at' => now()->subDays(120)]);

        // --- Idempotency keys ---
        $staleReservation = IdempotencyKey::create([
            'user_id' => $user->id,
            'idempotency_key' => 'stale-uncommitted-1',
            'endpoint' => '/api/v1/vtu/orders/airtime',
            'request_hash' => hash('sha256', '1'),
            'response_status' => null,
            'response_body' => null,
        ]);
        DB::table('idempotency_keys')->where('id', $staleReservation->id)->update(['created_at' => now()->subMinutes(90)]);

        $freshReservation = IdempotencyKey::create([
            'user_id' => $user->id,
            'idempotency_key' => 'fresh-inflight-1',
            'endpoint' => '/api/v1/vtu/orders/airtime',
            'request_hash' => hash('sha256', '2'),
            'response_status' => null,
            'response_body' => null,
        ]);

        $completedFinancialIdem = IdempotencyKey::create([
            'user_id' => $user->id,
            'idempotency_key' => 'completed-financial-1',
            'endpoint' => '/api/v1/wallet/fund/paystack/initialize',
            'request_hash' => hash('sha256', '3'),
            'response_status' => 201,
            'response_body' => ['success' => true],
        ]);
        DB::table('idempotency_keys')->where('id', $completedFinancialIdem->id)->update(['created_at' => now()->subDays(365)]);

        // --- Immutable wallet ledger transaction (aged 1 year — MUST NEVER BE DELETED) ---
        $ledgerTx = WalletTransaction::create([
            'wallet_id' => $wallet->id,
            'user_id' => $user->id,
            'reference' => 'DMS-LEDGER-OLD-1',
            'direction' => WalletTransaction::DIRECTION_CREDIT,
            'source' => WalletTransaction::SOURCE_DEPOSIT_PAYSTACK,
            'amount_kobo' => 1000000,
            'balance_before_kobo' => 0,
            'balance_after_kobo' => 1000000,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => 'Historical deposit',
        ]);
        DB::table('wallet_transactions')->where('id', $ledgerTx->id)->update(['created_at' => now()->subDays(365)]);

        // Run maintenance via service & verify exact retention rules.
        $summary = $this->app->make(MaintenanceService::class)->runAll();

        $this->assertTrue($summary['acquired']);
        $this->assertSame(1, $summary['expired_otp_challenges_deleted']);
        $this->assertSame(1, $summary['sent_notifications_pruned']);
        $this->assertSame(1, $summary['failed_notifications_pruned']);
        $this->assertSame(1, $summary['stale_idempotency_reservations_deleted']);

        // Deleted records are gone.
        $this->assertNull(OtpChallenge::find($oldExpiredOtp->id));
        $this->assertNull(NotificationOutbox::find($agedSent->id));
        $this->assertNull(NotificationOutbox::find($agedFailed->id));
        $this->assertNull(IdempotencyKey::find($staleReservation->id));

        // Preserved records remain completely untouched!
        $this->assertNotNull(OtpChallenge::find($recentExpiredOtp->id));
        $this->assertNotNull(OtpChallenge::find($activeOtp->id));
        $this->assertNotNull(NotificationOutbox::find($recentSent->id));
        $this->assertNotNull(NotificationOutbox::find($recentFailed->id));
        $this->assertNotNull(NotificationOutbox::find($pendingOld->id));
        $this->assertNotNull(NotificationOutbox::find($retryableOld->id));
        $this->assertNotNull(IdempotencyKey::find($freshReservation->id));
        $this->assertNotNull(IdempotencyKey::find($completedFinancialIdem->id));
        $this->assertNotNull(WalletTransaction::find($ledgerTx->id));
    }

    public function test_operational_monitoring_snapshot_and_cli_status_are_accurate_and_privacy_safe(): void
    {
        ['user' => $user] = $this->createUserWithWallet(5000000);

        // Seed sensitive records to prove zero PII/PIN/secret exposure in monitoring output.
        $waec = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_WAEC,
            'name' => 'WAEC',
            'short_name' => 'WAEC',
            'service_fee_kobo' => 5000,
            'active' => true,
        ]);
        EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-MON',
            'name' => 'WAEC Monitor',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 380000,
            'active' => true,
        ]);

        $secretPin = '8899-7766-5544';
        $this->mockEducation->usingPurchaseHandler(fn (): array => [
            'status' => 'success',
            'provider_reference' => 'MON-EDU-OK',
            'pins' => [['pin' => $secretPin, 'serial_number' => 'WAECSN88997766']],
            'message' => 'OK',
        ]);
        $this->app->make(EducationPinService::class)->purchase($user, 'WAEC', 'WAEC-MON', null, 1, null, null, 'idem-mon-ok');

        // Also seed 1 pending Education PIN order and 2 notifications (1 awaiting, 1 failed).
        $this->mockEducation->usingPurchaseHandler(null)->setDefaultOutcome('timeout');
        $this->app->make(EducationPinService::class)->purchase($user, 'WAEC', 'WAEC-MON', null, 1, null, null, 'idem-mon-pend');

        $outbox = $this->app->make(NotificationOutboxService::class);
        $outbox->enqueueSecurityAlert($user, 'mon_1', 'Pending alert.', 'ntf:mon:1', 'email');
        $failItem = $outbox->enqueueSecurityAlert($user, 'mon_2', 'Failed alert.', 'ntf:mon:2', 'sms')['outbox'];
        $this->mockSms->setDefaultOutcome('permanent_error');
        $outbox->dispatch($failItem->id);

        // Run maintenance so last_runs populates.
        $this->artisan('danmusa:maintenance:run')->assertSuccessful();

        $snapshot = $this->app->make(OperationalMonitoringService::class)->snapshot();

        $this->assertSame(1, $snapshot['pending_transactions']['education_pin_pending_total']);
        $this->assertSame(1, $snapshot['pending_transactions']['education_pin_reconciliation_required']);
        $this->assertSame(1, $snapshot['notifications']['pending']);
        $this->assertSame(1, $snapshot['notifications']['awaiting_delivery']);
        $this->assertSame(1, $snapshot['notifications']['failed']);
        $this->assertIsArray($snapshot['last_runs']['maintenance']);

        // Run CLI status command with --json and inspect output for privacy safety.
        $exitCode = Artisan::call('danmusa:ops:status', ['--json' => true]);
        $this->assertSame(0, $exitCode);
        $jsonOutput = Artisan::output();

        $decoded = json_decode($jsonOutput, true);
        $this->assertIsArray($decoded);
        $this->assertSame(1, $decoded['pending_transactions']['total_pending']);
        $this->assertSame(1, $decoded['notifications']['awaiting_delivery']);

        // Strictly zero PII, zero PINs, zero credentials in monitoring output.
        $this->assertStringNotContainsString($user->email, $jsonOutput);
        $this->assertStringNotContainsString((string) $user->phone, $jsonOutput);
        $this->assertStringNotContainsString($secretPin, $jsonOutput);
        $this->assertStringNotContainsString('sk_test_mock_only_key', $jsonOutput);
    }
}
