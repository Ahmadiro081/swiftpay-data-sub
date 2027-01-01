<?php

namespace Database\Seeders;

use App\Models\VtuProduct;
use Illuminate\Database\Seeder;

class ProductionAirtimeNetworksSeeder extends Seeder
{
    /**
     * Production airtime network definitions for DataSnap and VTU.ng.
     *
     * @return list<array{
     *     code: string,
     *     network: string,
     *     provider: string,
     *     provider_code: string,
     *     name: string
     * }>
     */
    public static function productionAirtimeNetworks(): array
    {
        return [
            // DataSnap production airtime networks
            [
                'code' => 'DS-PROD-AIRTIME-MTN',
                'network' => 'MTN',
                'provider' => VtuProduct::PROVIDER_DATASNAP,
                'provider_code' => '1',
                'name' => 'MTN Airtime VTU',
            ],
            [
                'code' => 'DS-PROD-AIRTIME-AIRTEL',
                'network' => 'Airtel',
                'provider' => VtuProduct::PROVIDER_DATASNAP,
                'provider_code' => '2',
                'name' => 'Airtel Airtime VTU',
            ],
            [
                'code' => 'DS-PROD-AIRTIME-GLO',
                'network' => 'Glo',
                'provider' => VtuProduct::PROVIDER_DATASNAP,
                'provider_code' => '3',
                'name' => 'Glo Airtime VTU',
            ],
            [
                'code' => 'DS-PROD-AIRTIME-9MOBILE',
                'network' => '9mobile',
                'provider' => VtuProduct::PROVIDER_DATASNAP,
                'provider_code' => '4',
                'name' => '9mobile Airtime VTU',
            ],
            // VTU.ng production airtime networks
            [
                'code' => 'VTUNG-PROD-AIRTIME-MTN',
                'network' => 'MTN',
                'provider' => VtuProduct::PROVIDER_VTU_NG,
                'provider_code' => 'mtn',
                'name' => 'MTN Airtime VTU',
            ],
            [
                'code' => 'VTUNG-PROD-AIRTIME-AIRTEL',
                'network' => 'Airtel',
                'provider' => VtuProduct::PROVIDER_VTU_NG,
                'provider_code' => 'airtel',
                'name' => 'Airtel Airtime VTU',
            ],
            [
                'code' => 'VTUNG-PROD-AIRTIME-GLO',
                'network' => 'Glo',
                'provider' => VtuProduct::PROVIDER_VTU_NG,
                'provider_code' => 'glo',
                'name' => 'Glo Airtime VTU',
            ],
            [
                'code' => 'VTUNG-PROD-AIRTIME-9MOBILE',
                'network' => '9mobile',
                'provider' => VtuProduct::PROVIDER_VTU_NG,
                'provider_code' => 't2mobile',
                'name' => '9mobile Airtime VTU',
            ],
        ];
    }

    public function run(): void
    {
        foreach (self::productionAirtimeNetworks() as $item) {
            VtuProduct::query()->updateOrCreate(
                ['code' => $item['code']],
                [
                    'service' => VtuProduct::SERVICE_AIRTIME,
                    'network' => $item['network'],
                    'provider' => $item['provider'],
                    'environment' => VtuProduct::ENV_PRODUCTION,
                    'provider_code' => $item['provider_code'],
                    'name' => $item['name'],
                    'customer_price_kobo' => 0,
                    'fee_kobo' => 0,
                    'active' => true,
                ]
            );
        }
    }
}
