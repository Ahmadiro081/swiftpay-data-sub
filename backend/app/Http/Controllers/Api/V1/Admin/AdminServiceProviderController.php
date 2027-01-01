<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\SecurityEvent;
use App\Models\VtuProduct;
use App\Services\Security\SecurityEventService;
use App\Services\Vtu\AmigoProvider;
use App\Services\Vtu\VtuDataProviderSettingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Validation\Rule;
use Throwable;

class AdminServiceProviderController extends Controller
{
    /**
     * GET /api/v1/admin/service-providers
     *
     * Read-only Super Admin view of VTU provider configuration and
     * active catalog availability. Never makes upstream HTTP calls or
     * exposes API keys, webhook secrets, or credentials.
     */
    public function index(): JsonResponse
    {
        $activeDriver = strtolower(trim((string) config('services.vtu.driver', 'null')));
        if ($activeDriver === '') {
            $activeDriver = 'null';
        }

        $activeDataProvider = app(VtuDataProviderSettingService::class)->getActiveDataProvider();

        $providers = [
            $this->buildProviderSummary('vtu_ng', 'VTU.ng', $activeDriver),
            $this->buildProviderSummary('datasnap', 'DataSnap', $activeDriver),
            $this->buildProviderSummary('amigo', 'Amigo', $activeDataProvider),
        ];

        return response()->json([
            'success' => true,
            'data' => [
                'active_driver' => $activeDriver,
                'active_data_provider' => $activeDataProvider,
                'health_status' => 'unverified',
                'health_verified' => false,
                'providers' => $providers,
                'generated_at' => now()->toIso8601String(),
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/service-providers/data-provider
     *
     * Switch the persistent active DATA provider between DataSnap and Amigo.
     * Restricted to Super Admins; Airtime provider remains unchanged.
     */
    public function switchDataProvider(
        Request $request,
        VtuDataProviderSettingService $dataProviderSettings,
        SecurityEventService $securityEvents,
    ): JsonResponse {
        $validated = $request->validate([
            'provider' => ['required', 'string', Rule::in(VtuDataProviderSettingService::ALLOWED_DATA_PROVIDERS)],
        ]);

        $targetProvider = strtolower(trim((string) $validated['provider']));
        $configState = $this->resolveConfigurationState($targetProvider);

        if ($targetProvider === VtuProduct::PROVIDER_AMIGO && app()->isProduction()) {
            $liveEnabled = filter_var(config('services.amigo.live_enabled', false), FILTER_VALIDATE_BOOL);
            if (! $liveEnabled) {
                return response()->json([
                    'success' => false,
                    'message' => 'Amigo live purchases are disabled until AMIGO_LIVE_ENABLED=true is explicitly configured.',
                ], 422);
            }
        }

        if (! $configState['configured']) {
            return response()->json([
                'success' => false,
                'message' => sprintf(
                    '%s is not properly configured for the current (%s) environment.',
                    $targetProvider === VtuProduct::PROVIDER_AMIGO ? 'Amigo' : 'DataSnap',
                    $configState['environment']
                ),
            ], 422);
        }

        $previousProvider = $dataProviderSettings->getActiveDataProvider();
        $actor = $request->user();
        $actorId = $actor ? (string) $actor->id : null;

        $activeProvider = $dataProviderSettings->setActiveDataProvider($targetProvider, $actorId);

        if ($previousProvider !== $activeProvider) {
            try {
                AuditLog::create([
                    'actor_id' => $actorId,
                    'action' => 'admin.vtu.data_provider_switched',
                    'entity_type' => 'vtu_provider_setting',
                    'entity_id' => VtuDataProviderSettingService::SETTING_KEY,
                    'old_values' => ['active_data_provider' => $previousProvider],
                    'new_values' => ['active_data_provider' => $activeProvider],
                ]);
            } catch (Throwable) {
                // Best-effort audit log; setting is already persisted.
            }

            $securityEvents->record(
                eventType: 'vtu.data_provider.switched',
                severity: SecurityEvent::SEVERITY_WARNING,
                actorUserId: $actorId,
                sourceIp: $request->ip(),
                metadata: [
                    'previous_provider' => $previousProvider,
                    'new_provider' => $activeProvider,
                ],
            );
        }

        $label = $activeProvider === VtuProduct::PROVIDER_AMIGO ? 'Amigo' : 'DataSnap';

        return response()->json([
            'success' => true,
            'message' => "Active data provider switched to {$label}. New data purchases will use {$label}; Airtime and pending orders are unaffected.",
            'data' => [
                'active_data_provider' => $activeProvider,
                'previous_data_provider' => $previousProvider,
            ],
        ]);
    }

    /**
     * GET /api/v1/admin/service-providers/data-comparison
     *
     * Side-by-side wholesale cost and selling price comparison between DataSnap and Amigo.
     */
    public function dataComparison(VtuDataProviderSettingService $dataProviderSettings): JsonResponse
    {
        $products = VtuProduct::query()
            ->where('service', VtuProduct::SERVICE_DATA)
            ->whereIn('provider', [VtuProduct::PROVIDER_DATASNAP, VtuProduct::PROVIDER_AMIGO])
            ->orderBy('network')
            ->orderBy('provider_cost_kobo')
            ->get([
                'id',
                'code',
                'network',
                'provider',
                'environment',
                'provider_code',
                'name',
                'category',
                'allowance_label',
                'validity_days',
                'provider_cost_kobo',
                'customer_price_kobo',
                'reseller_price_kobo',
                'active',
            ]);

        $buckets = [];
        foreach ($products as $p) {
            $allowance = strtoupper(trim((string) ($p->allowance_label ?? '')));
            if ($allowance === '' && preg_match('/\b(\d+(?:\.\d+)?(?:MB|GB|TB))\b/i', (string) $p->name, $m)) {
                $allowance = strtoupper($m[1]);
            }
            if ($allowance === '') {
                $allowance = strtoupper((string) $p->name);
            }
            $validity = $p->validity_days !== null ? (int) $p->validity_days : 0;
            $key = "{$p->network}|{$allowance}|{$validity}";

            if (! isset($buckets[$key])) {
                $buckets[$key] = [
                    'network' => (string) $p->network,
                    'allowance_label' => $allowance,
                    'validity_days' => $validity > 0 ? $validity : null,
                    'datasnap' => null,
                    'amigo' => null,
                ];
            }

            $entry = [
                'id' => (string) $p->id,
                'code' => (string) $p->code,
                'provider_code' => $p->provider_code,
                'environment' => $p->environment,
                'name' => (string) $p->name,
                'category' => $p->category,
                'provider_cost_kobo' => $p->provider_cost_kobo !== null ? (int) $p->provider_cost_kobo : null,
                'customer_price_kobo' => (int) $p->customer_price_kobo,
                'reseller_price_kobo' => $p->reseller_price_kobo !== null ? (int) $p->reseller_price_kobo : null,
                'active' => (bool) $p->active,
            ];

            if ($p->provider === VtuProduct::PROVIDER_AMIGO) {
                $buckets[$key]['amigo'] ??= $entry;
            } elseif ($p->provider === VtuProduct::PROVIDER_DATASNAP) {
                $buckets[$key]['datasnap'] ??= $entry;
            }
        }

        $rows = [];
        foreach ($buckets as $row) {
            $dsCost = $row['datasnap']['provider_cost_kobo'] ?? null;
            $amCost = $row['amigo']['provider_cost_kobo'] ?? null;
            $diffKobo = ($dsCost !== null && $amCost !== null) ? ($amCost - $dsCost) : null;
            $cheaper = null;
            if ($diffKobo !== null) {
                $cheaper = $diffKobo < 0 ? 'amigo' : ($diffKobo > 0 ? 'datasnap' : 'equal');
            }

            $rows[] = array_merge($row, [
                'diff_kobo' => $diffKobo,
                'cheaper_provider' => $cheaper,
            ]);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'active_data_provider' => $dataProviderSettings->getActiveDataProvider(),
                'items' => $rows,
            ],
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function buildProviderSummary(string $key, string $label, string $activeDriver): array
    {
        $configState = $this->resolveConfigurationState($key);
        $activeCounts = $this->loadActiveProductCounts($key);

        $airtimeTotal = 0;
        $dataTotal = 0;
        $networks = [];

        foreach (VtuProduct::SUPPORTED_NETWORKS as $network) {
            $airtimeCount = (int) ($activeCounts->get("{$network}:airtime") ?? 0);
            $dataCount = (int) ($activeCounts->get("{$network}:data") ?? 0);
            $airtimeTotal += $airtimeCount;
            $dataTotal += $dataCount;

            $networks[] = [
                'network' => $network,
                'airtime_products' => $airtimeCount,
                'data_products' => $dataCount,
                'total_active_products' => $airtimeCount + $dataCount,
                'available' => ($airtimeCount + $dataCount) > 0,
            ];
        }

        $balanceKobo = null;
        $balanceCurrency = 'NGN';
        $balanceObservedAt = null;
        $balanceSource = null;
        $balanceMode = 'unsupported';
        $supportsBalance = $key === VtuProduct::PROVIDER_AMIGO;

        if ($supportsBalance) {
            $balanceMode = 'live';
            $balanceSource = 'live_api';
            if ($configState['configured']) {
                try {
                    $balance = app(AmigoProvider::class)->getBalance();
                    if (is_array($balance) && isset($balance['balance_kobo'])) {
                        $balanceKobo = (int) $balance['balance_kobo'];
                        $balanceCurrency = (string) ($balance['currency'] ?? 'NGN');
                        $balanceObservedAt = now()->toIso8601String();
                    }
                } catch (Throwable) {
                    $balanceKobo = null;
                }
            }
        } elseif ($key === VtuProduct::PROVIDER_DATASNAP) {
            $balanceMode = 'last_known';
            $lastKnown = app(VtuDataProviderSettingService::class)->getDataSnapLastKnownBalance();
            $balanceKobo = $lastKnown['balance_kobo'];
            $balanceCurrency = $lastKnown['currency'];
            $balanceObservedAt = $lastKnown['observed_at'];
            $balanceSource = $lastKnown['source'];
        }

        return [
            'key' => $key,
            'name' => $label,
            'is_active' => $activeDriver === $key,
            'configured' => $configState['configured'],
            'configuration_status' => $configState['configured'] ? 'configured' : 'unconfigured',
            'environment' => $configState['environment'],
            'supports_balance' => $supportsBalance,
            'balance_mode' => $balanceMode,
            'balance_kobo' => $balanceKobo,
            'balance_currency' => $balanceCurrency,
            'balance_observed_at' => $balanceObservedAt,
            'balance_source' => $balanceSource,
            'supported_services' => [
                VtuProduct::SERVICE_AIRTIME,
                VtuProduct::SERVICE_DATA,
            ],
            'services' => [
                VtuProduct::SERVICE_AIRTIME => [
                    'supported' => true,
                    'active_products' => $airtimeTotal,
                    'available' => $airtimeTotal > 0,
                ],
                VtuProduct::SERVICE_DATA => [
                    'supported' => true,
                    'active_products' => $dataTotal,
                    'available' => $dataTotal > 0,
                ],
            ],
            'networks' => $networks,
            'health_status' => 'unverified',
            'health_verified' => false,
        ];
    }

    /**
     * @return array{configured: bool, environment: string}
     */
    private function resolveConfigurationState(string $key): array
    {
        if ($key === 'vtu_ng') {
            $cfg = (array) config('services.vtu_ng', []);
            $env = strtolower(trim((string) ($cfg['environment'] ?? 'sandbox')));
            $env = $env !== '' ? $env : 'sandbox';
            $baseUrl = trim((string) ($cfg['base_url'] ?? ''));
            $apiKey = trim((string) ($cfg['api_key'] ?? ''));

            $configured = in_array($env, ['sandbox', 'production'], true)
                && str_starts_with(strtolower($baseUrl), 'https://')
                && $apiKey !== '';

            return [
                'configured' => $configured,
                'environment' => $env,
            ];
        }

        if ($key === 'amigo') {
            $cfg = (array) config('services.amigo', []);
            $env = strtolower(trim((string) ($cfg['environment'] ?? 'sandbox')));
            $env = $env !== '' ? $env : 'sandbox';
            $liveEnabled = filter_var($cfg['live_enabled'] ?? false, FILTER_VALIDATE_BOOL);
            $baseUrl = trim((string) ($cfg['base_url'] ?? ''));
            $apiKey = trim((string) ($cfg['api_key'] ?? ''));

            $configured = str_starts_with(strtolower($baseUrl), 'https://')
                && $apiKey !== ''
                && ($env === 'sandbox' || $liveEnabled);

            return [
                'configured' => $configured,
                'environment' => $env,
            ];
        }

        $cfg = (array) config('services.datasnap', []);
        $baseUrl = trim((string) ($cfg['base_url'] ?? ''));
        $apiKey = trim((string) ($cfg['api_key'] ?? ''));

        $configured = str_starts_with(strtolower($baseUrl), 'https://')
            && $apiKey !== '';

        return [
            'configured' => $configured,
            'environment' => 'production',
        ];
    }

    /**
     * @return Collection<string, int>
     */
    private function loadActiveProductCounts(string $providerKey): Collection
    {
        $rows = VtuProduct::query()
            ->where('active', true)
            ->forActiveVtuEnvironment($providerKey)
            ->whereIn('service', [VtuProduct::SERVICE_AIRTIME, VtuProduct::SERVICE_DATA])
            ->whereIn('network', VtuProduct::SUPPORTED_NETWORKS)
            ->selectRaw('network, service, COUNT(*) as total_count')
            ->groupBy('network', 'service')
            ->get();

        $mapped = collect();
        foreach ($rows as $row) {
            $mapped->put("{$row->network}:{$row->service}", (int) $row->total_count);
        }

        return $mapped;
    }
}
