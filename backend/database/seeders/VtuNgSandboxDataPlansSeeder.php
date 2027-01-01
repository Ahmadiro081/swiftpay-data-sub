<?php

namespace Database\Seeders;

use App\Models\VtuProduct;
use Illuminate\Database\Seeder;
use RuntimeException;

class VtuNgSandboxDataPlansSeeder extends Seeder
{
    /**
     * Exact 11 VTU.ng sandbox data plans verified from GET /v1/bills/data-plans.
     *
     * @return list<array{
     *     code: string,
     *     network: string,
     *     provider_code: string,
     *     name: string,
     *     allowance_label: string,
     *     validity_days: int,
     *     provider_cost_kobo: int
     * }>
     */
    public static function verifiedSandboxPlans(): array
    {
        return [
            // MTN
            [
                'code' => 'VTUNG-SBX-MTN-100MB',
                'network' => 'MTN',
                'provider_code' => 'sbx_mtn_100mb',
                'name' => 'MTN 100MB (1 Day)',
                'allowance_label' => '100MB',
                'validity_days' => 1,
                'provider_cost_kobo' => 10000,
            ],
            [
                'code' => 'VTUNG-SBX-MTN-1GB',
                'network' => 'MTN',
                'provider_code' => 'sbx_mtn_1gb',
                'name' => 'MTN 1GB (30 Days)',
                'allowance_label' => '1GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 50000,
            ],
            [
                'code' => 'VTUNG-SBX-MTN-5GB',
                'network' => 'MTN',
                'provider_code' => 'sbx_mtn_5gb',
                'name' => 'MTN 5GB (30 Days)',
                'allowance_label' => '5GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 200000,
            ],

            // Airtel
            [
                'code' => 'VTUNG-SBX-AIRTEL-100MB',
                'network' => 'Airtel',
                'provider_code' => 'sbx_airtel_100mb',
                'name' => 'Airtel 100MB (1 Day)',
                'allowance_label' => '100MB',
                'validity_days' => 1,
                'provider_cost_kobo' => 10000,
            ],
            [
                'code' => 'VTUNG-SBX-AIRTEL-1GB',
                'network' => 'Airtel',
                'provider_code' => 'sbx_airtel_1gb',
                'name' => 'Airtel 1GB (30 Days)',
                'allowance_label' => '1GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 50000,
            ],
            [
                'code' => 'VTUNG-SBX-AIRTEL-10GB',
                'network' => 'Airtel',
                'provider_code' => 'sbx_airtel_10gb',
                'name' => 'Airtel 10GB (30 Days)',
                'allowance_label' => '10GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 300000,
            ],

            // Glo
            [
                'code' => 'VTUNG-SBX-GLO-200MB',
                'network' => 'Glo',
                'provider_code' => 'sbx_glo_200mb',
                'name' => 'Glo 200MB (5 Days)',
                'allowance_label' => '200MB',
                'validity_days' => 5,
                'provider_cost_kobo' => 10000,
            ],
            [
                'code' => 'VTUNG-SBX-GLO-1GB',
                'network' => 'Glo',
                'provider_code' => 'sbx_glo_1gb',
                'name' => 'Glo 1GB (30 Days)',
                'allowance_label' => '1GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 50000,
            ],
            [
                'code' => 'VTUNG-SBX-GLO-5GB',
                'network' => 'Glo',
                'provider_code' => 'sbx_glo_5gb',
                'name' => 'Glo 5GB (30 Days)',
                'allowance_label' => '5GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 150000,
            ],

            // 9mobile
            [
                'code' => 'VTUNG-SBX-9MOBILE-1GB',
                'network' => '9mobile',
                'provider_code' => 'sbx_9mobile_1gb',
                'name' => '9mobile 1GB (30 Days)',
                'allowance_label' => '1GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 100000,
            ],
            [
                'code' => 'VTUNG-SBX-9MOBILE-2GB',
                'network' => '9mobile',
                'provider_code' => 'sbx_9mobile_2gb',
                'name' => '9mobile 2GB (30 Days)',
                'allowance_label' => '2GB',
                'validity_days' => 30,
                'provider_cost_kobo' => 150000,
            ],
        ];
    }

    public function run(): void
    {
        if (app()->isProduction()) {
            throw new RuntimeException('VtuNgSandboxDataPlansSeeder cannot run in production.');
        }

        $vtuNgEnvironment = strtolower(trim((string) config('services.vtu_ng.environment', '')));
        if ($vtuNgEnvironment !== VtuProduct::ENV_SANDBOX) {
            throw new RuntimeException('VtuNgSandboxDataPlansSeeder requires services.vtu_ng.environment to be set to sandbox.');
        }

        foreach (self::verifiedSandboxPlans() as $plan) {
            VtuProduct::updateOrCreate(
                ['code' => $plan['code']],
                [
                    'service' => VtuProduct::SERVICE_DATA,
                    'network' => $plan['network'],
                    'provider' => VtuProduct::PROVIDER_VTU_NG,
                    'environment' => VtuProduct::ENV_SANDBOX,
                    'provider_code' => $plan['provider_code'],
                    'name' => $plan['name'],
                    'category' => 'Sandbox',
                    'allowance_label' => $plan['allowance_label'],
                    'validity_days' => $plan['validity_days'],
                    'provider_cost_kobo' => $plan['provider_cost_kobo'],
                    'customer_price_kobo' => $plan['provider_cost_kobo'],
                    'fee_kobo' => 0,
                    'active' => true,
                ],
            );
        }
    }
}
