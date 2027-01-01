<?php

namespace App\Services\Operations;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Models\CableTvOrder;
use App\Models\Deposit;
use App\Models\EducationPinOrder;
use App\Models\ElectricityOrder;
use App\Models\Payment;
use App\Models\VtuOrder;
use App\Services\CableTv\CableTvService;
use App\Services\Education\EducationPinService;
use App\Services\Electricity\ElectricityBillService;
use App\Services\Vtu\VtuPurchaseService;
use App\Services\WalletLedgerService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

class FinancialReconciliationService
{
    public const OPERATION_NAME = 'financial-reconciliation';

    public const DOMAIN_PAYSTACK = 'paystack';
    public const DOMAIN_VTU = 'vtu';
    public const DOMAIN_ELECTRICITY = 'electricity';
    public const DOMAIN_CABLE_TV = 'cable_tv';
    public const DOMAIN_EDUCATION_PIN = 'education_pin';

    /**
     * @var list<string>
     */
    public const ALL_DOMAINS = [
        self::DOMAIN_PAYSTACK,
        self::DOMAIN_VTU,
        self::DOMAIN_ELECTRICITY,
        self::DOMAIN_CABLE_TV,
        self::DOMAIN_EDUCATION_PIN,
    ];

    public function __construct(
        private readonly WalletLedgerService $walletLedgerService,
        private readonly VtuPurchaseService $vtuPurchaseService,
        private readonly ElectricityBillService $electricityBillService,
        private readonly CableTvService $cableTvService,
        private readonly EducationPinService $educationPinService,
        private readonly VtuProviderInterface $vtuProvider,
        private readonly ElectricityProviderInterface $electricityProvider,
        private readonly CableTvProviderInterface $cableTvProvider,
        private readonly EducationPinProviderInterface $educationPinProvider,
        private readonly OperationalLockManager $lockManager,
    ) {}

    /**
     * Reconcile eligible pending financial orders across selected or all domains under an atomic lock.
     * Uses existing idempotent domain reconciliation methods and never auto-refunds uncertain orders.
     *
     * @param  list<string>|null  $domains
     * @return array<string, mixed>
     */
    public function reconcileAll(?int $batchSize = null, ?array $domains = null): array
    {
        $limit = max(1, min(200, (int) ($batchSize ?? config('operations.reconciliation.batch_size', 25))));
        $lockTtl = max(60, (int) config('operations.reconciliation.lock_ttl_seconds', 300));

        $selectedDomains = $this->resolveDomains($domains);

        $locked = $this->lockManager->runWithLock(self::OPERATION_NAME, $lockTtl, function () use ($limit, $selectedDomains): array {
            $results = [];
            $totals = [
                'scanned' => 0,
                'settled' => 0,
                'refunded' => 0,
                'still_pending' => 0,
                'errors' => 0,
            ];

            foreach ($selectedDomains as $domain) {
                $domainResult = match ($domain) {
                    self::DOMAIN_PAYSTACK => $this->reconcilePaystackDeposits($limit),
                    self::DOMAIN_VTU => $this->reconcileVtuOrders($limit),
                    self::DOMAIN_ELECTRICITY => $this->reconcileElectricityOrders($limit),
                    self::DOMAIN_CABLE_TV => $this->reconcileCableTvOrders($limit),
                    self::DOMAIN_EDUCATION_PIN => $this->reconcileEducationPinOrders($limit),
                };

                $results[$domain] = $domainResult;
                $totals['scanned'] += $domainResult['scanned'];
                $totals['settled'] += $domainResult['settled'];
                $totals['refunded'] += $domainResult['refunded'];
                $totals['still_pending'] += $domainResult['still_pending'];
                $totals['errors'] += $domainResult['errors'];
            }

            $summary = [
                'status' => 'completed',
                'batch_limit' => $limit,
                'totals' => $totals,
                'domains' => $results,
            ];

            // Sanitized metrics only — no tokens, PINs, OTPs, credentials, or user PII.
            Log::info('Scheduled financial reconciliation completed.', [
                'batch_limit' => $limit,
                'totals' => $totals,
            ]);

            $this->lockManager->recordLastRun(self::OPERATION_NAME, $summary);

            return $summary;
        });

        if (! $locked['acquired']) {
            return [
                'acquired' => false,
                'status' => 'skipped_locked',
                'totals' => ['scanned' => 0, 'settled' => 0, 'refunded' => 0, 'still_pending' => 0, 'errors' => 0],
                'domains' => [],
            ];
        }

        return array_merge(['acquired' => true], $locked['result']);
    }

    /**
     * Reconcile eligible pending Paystack deposits using WalletLedgerService::verifyAndSettlePaystackDeposit().
     * Never alters unsettled deposits and skips gracefully if Paystack secret key is unconfigured.
     *
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    public function reconcilePaystackDeposits(int $batchSize): array
    {
        if (! Schema::hasTable('payments') || ! Schema::hasTable('deposits')) {
            return $this->emptyDomainResult('skipped_table_missing');
        }

        if (trim((string) config('services.paystack.secret_key', '')) === '') {
            return $this->emptyDomainResult('skipped_unconfigured');
        }

        $minAgeSeconds = max(0, (int) config('operations.reconciliation.paystack_min_age_seconds', 120));
        $maxAgeHours = max(1, (int) config('operations.reconciliation.paystack_max_age_hours', 72));

        $upperCutoff = now()->subSeconds($minAgeSeconds);
        $lowerCutoff = now()->subHours($maxAgeHours);

        $payments = Payment::query()
            ->where('gateway', Payment::GATEWAY_PAYSTACK)
            ->whereIn('status', [Payment::STATUS_INITIALIZED, Payment::STATUS_PENDING])
            ->where('created_at', '<=', $upperCutoff)
            ->where('created_at', '>=', $lowerCutoff)
            ->whereHas('deposit', fn ($q) => $q->where('status', Deposit::STATUS_PENDING))
            ->orderBy('created_at')
            ->limit($batchSize)
            ->get();

        $metrics = $this->emptyDomainResult('completed');

        foreach ($payments as $payment) {
            if ($this->isPaystackInBackoff($payment->reference)) {
                continue;
            }

            $metrics['scanned']++;

            try {
                $outcome = $this->walletLedgerService->verifyAndSettlePaystackDeposit($payment->reference);

                if ($outcome['settled'] || $outcome['already_settled']) {
                    $this->clearPaystackBackoff($payment->reference);
                    $metrics['settled']++;
                } else {
                    $this->recordPaystackBackoff($payment->reference);
                    $metrics['still_pending']++;
                }
            } catch (WalletSettlementException $e) {
                // Pending/abandoned/failed payments on Paystack are NOT settled and NOT mutated.
                if (in_array($e->reasonCode, ['gateway_status_not_success', 'gateway_payment_not_successful'], true)) {
                    $this->recordPaystackBackoff($payment->reference);
                    $metrics['still_pending']++;
                } else {
                    $this->recordPaystackBackoff($payment->reference);
                    $metrics['errors']++;
                    Log::warning('Paystack deposit reconciliation rejected ineligible record.', [
                        'domain' => self::DOMAIN_PAYSTACK,
                        'reference' => $payment->reference,
                        'reason' => $e->reasonCode,
                    ]);
                }
            } catch (PaymentGatewayException $e) {
                $this->recordPaystackBackoff($payment->reference);
                $metrics['errors']++;
                Log::warning('Paystack deposit reconciliation gateway call failed.', [
                    'domain' => self::DOMAIN_PAYSTACK,
                    'reference' => $payment->reference,
                    'http_status' => $e->httpStatus,
                ]);
            } catch (Throwable $e) {
                $this->recordPaystackBackoff($payment->reference);
                $metrics['errors']++;
                Log::error('Unexpected error reconciling Paystack deposit.', [
                    'domain' => self::DOMAIN_PAYSTACK,
                    'reference' => $payment->reference,
                    'exception' => $e::class,
                ]);
            }
        }

        return $metrics;
    }

    /**
     * Reconcile eligible Pending VTU orders flagged with metadata.reconciliation_required = true.
     *
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    public function reconcileVtuOrders(int $batchSize): array
    {
        if (! Schema::hasTable('vtu_orders')) {
            return $this->emptyDomainResult('skipped_table_missing');
        }

        if ($this->vtuProvider->providerName() === 'null') {
            return $this->emptyDomainResult('skipped_unconfigured');
        }

        $cutoff = now()->subSeconds(max(0, (int) config('operations.reconciliation.min_age_seconds', 30)));

        // Portable across SQLite and MariaDB without JSON boolean dialect differences.
        $candidates = VtuOrder::query()
            ->where('status', VtuOrder::STATUS_PENDING)
            ->where('created_at', '<=', $cutoff)
            ->orderBy('created_at')
            ->limit($batchSize * 4)
            ->get()
            ->filter(fn (VtuOrder $order): bool => (bool) (($order->metadata ?? [])['reconciliation_required'] ?? false))
            ->take($batchSize);

        return $this->processOrderBatch(
            domain: self::DOMAIN_VTU,
            references: $candidates->pluck('reference')->all(),
            reconciler: fn (string $ref): array => $this->vtuPurchaseService->reconcileOrder($ref),
            successOutcome: VtuProviderInterface::OUTCOME_SUCCESS,
            failedOutcome: VtuProviderInterface::OUTCOME_FAILED,
        );
    }

    /**
     * Reconcile eligible Pending Electricity orders where reconciliation_required = true.
     *
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    public function reconcileElectricityOrders(int $batchSize): array
    {
        if (! Schema::hasTable('electricity_orders')) {
            return $this->emptyDomainResult('skipped_table_missing');
        }

        if ($this->electricityProvider->providerName() === 'null') {
            return $this->emptyDomainResult('skipped_unconfigured');
        }

        $cutoff = now()->subSeconds(max(0, (int) config('operations.reconciliation.min_age_seconds', 30)));

        $references = ElectricityOrder::query()
            ->where('status', ElectricityOrder::STATUS_PENDING)
            ->where('reconciliation_required', true)
            ->where('created_at', '<=', $cutoff)
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('reference')
            ->all();

        return $this->processOrderBatch(
            domain: self::DOMAIN_ELECTRICITY,
            references: $references,
            reconciler: fn (string $ref): array => $this->electricityBillService->reconcileOrder($ref),
            successOutcome: ElectricityProviderInterface::OUTCOME_SUCCESS,
            failedOutcome: ElectricityProviderInterface::OUTCOME_FAILED,
        );
    }

    /**
     * Reconcile eligible Pending Cable TV orders where reconciliation_required = true.
     *
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    public function reconcileCableTvOrders(int $batchSize): array
    {
        if (! Schema::hasTable('cable_tv_orders')) {
            return $this->emptyDomainResult('skipped_table_missing');
        }

        if ($this->cableTvProvider->providerName() === 'null') {
            return $this->emptyDomainResult('skipped_unconfigured');
        }

        $cutoff = now()->subSeconds(max(0, (int) config('operations.reconciliation.min_age_seconds', 30)));

        $references = CableTvOrder::query()
            ->where('status', CableTvOrder::STATUS_PENDING)
            ->where('reconciliation_required', true)
            ->where('created_at', '<=', $cutoff)
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('reference')
            ->all();

        return $this->processOrderBatch(
            domain: self::DOMAIN_CABLE_TV,
            references: $references,
            reconciler: fn (string $ref): array => $this->cableTvService->reconcileOrder($ref),
            successOutcome: CableTvProviderInterface::OUTCOME_SUCCESS,
            failedOutcome: CableTvProviderInterface::OUTCOME_FAILED,
        );
    }

    /**
     * Reconcile eligible Pending Education PIN orders where reconciliation_required = true.
     * Never logs delivered PINs.
     *
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    public function reconcileEducationPinOrders(int $batchSize): array
    {
        if (! Schema::hasTable('education_pin_orders')) {
            return $this->emptyDomainResult('skipped_table_missing');
        }

        if ($this->educationPinProvider->providerName() === 'null') {
            return $this->emptyDomainResult('skipped_unconfigured');
        }

        $cutoff = now()->subSeconds(max(0, (int) config('operations.reconciliation.min_age_seconds', 30)));

        $references = EducationPinOrder::query()
            ->where('status', EducationPinOrder::STATUS_PENDING)
            ->where('reconciliation_required', true)
            ->where('created_at', '<=', $cutoff)
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('reference')
            ->all();

        return $this->processOrderBatch(
            domain: self::DOMAIN_EDUCATION_PIN,
            references: $references,
            reconciler: fn (string $ref): array => $this->educationPinService->reconcileOrder($ref),
            successOutcome: EducationPinProviderInterface::OUTCOME_SUCCESS,
            failedOutcome: EducationPinProviderInterface::OUTCOME_FAILED,
        );
    }

    /**
     * @param  list<string>  $references
     * @param  callable(string): array<string, mixed>  $reconciler
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    private function processOrderBatch(
        string $domain,
        array $references,
        callable $reconciler,
        string $successOutcome,
        string $failedOutcome,
    ): array {
        $metrics = $this->emptyDomainResult('completed');

        foreach ($references as $reference) {
            $metrics['scanned']++;

            try {
                $result = $reconciler($reference);
                $outcome = (string) ($result['outcome'] ?? '');

                if ($outcome === $successOutcome) {
                    $metrics['settled']++;
                } elseif ($outcome === $failedOutcome && ! empty($result['refunded'])) {
                    $metrics['refunded']++;
                } else {
                    $metrics['still_pending']++;
                }
            } catch (Throwable $e) {
                $metrics['errors']++;
                Log::warning('Order reconciliation failed safely; order left untouched.', [
                    'domain' => $domain,
                    'reference' => $reference,
                    'exception' => $e::class,
                ]);
            }
        }

        return $metrics;
    }

    /**
     * @param  list<string>|null  $domains
     * @return list<string>
     */
    private function resolveDomains(?array $domains): array
    {
        if ($domains === null || $domains === []) {
            return self::ALL_DOMAINS;
        }

        $filtered = [];
        foreach ($domains as $raw) {
            $normalized = strtolower(trim($raw));
            if (in_array($normalized, self::ALL_DOMAINS, true) && ! in_array($normalized, $filtered, true)) {
                $filtered[] = $normalized;
            }
        }

        return $filtered !== [] ? $filtered : self::ALL_DOMAINS;
    }

    /**
     * @return array{status: string, scanned: int, settled: int, refunded: int, still_pending: int, errors: int}
     */
    private function emptyDomainResult(string $status): array
    {
        return [
            'status' => $status,
            'scanned' => 0,
            'settled' => 0,
            'refunded' => 0,
            'still_pending' => 0,
            'errors' => 0,
        ];
    }

    private function paystackBackoffKey(string $reference): string
    {
        return 'danmusa:ops:paystack_backoff:' . $reference;
    }

    private function paystackBackoffCache(): \Illuminate\Contracts\Cache\Repository
    {
        $store = config('operations.locks.store');

        return is_string($store) && trim($store) !== '' ? Cache::store($store) : Cache::store();
    }

    private function isPaystackInBackoff(string $reference): bool
    {
        $state = $this->paystackBackoffCache()->get($this->paystackBackoffKey($reference));
        if (! is_array($state) || ! isset($state['next_check_at'])) {
            return false;
        }

        return ((int) $state['next_check_at']) > now()->getTimestamp();
    }

    private function recordPaystackBackoff(string $reference): void
    {
        $cache = $this->paystackBackoffCache();
        $key = $this->paystackBackoffKey($reference);
        $existing = $cache->get($key);
        $attempt = is_array($existing) ? ((int) ($existing['attempts'] ?? 0) + 1) : 1;

        $schedule = config('operations.reconciliation.paystack_backoff_seconds', [600, 1800, 7200, 21600, 43200]);
        $index = max(0, min($attempt - 1, count($schedule) - 1));
        $delaySeconds = max(60, (int) ($schedule[$index] ?? 600));

        $cache->put($key, [
            'attempts' => $attempt,
            'next_check_at' => now()->getTimestamp() + $delaySeconds,
        ], now()->addHours(max(1, (int) config('operations.reconciliation.paystack_max_age_hours', 72))));
    }

    private function clearPaystackBackoff(string $reference): void
    {
        $this->paystackBackoffCache()->forget($this->paystackBackoffKey($reference));
    }
}
