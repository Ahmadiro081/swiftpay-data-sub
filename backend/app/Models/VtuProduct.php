<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class VtuProduct extends Model
{
    use HasUuids;

    public const SERVICE_AIRTIME = 'airtime';
    public const SERVICE_DATA = 'data';

    public const PROVIDER_VTU_NG = 'vtu_ng';
    public const PROVIDER_DATASNAP = 'datasnap';
    public const PROVIDER_AMIGO = 'amigo';

    public const ENV_SANDBOX = 'sandbox';
    public const ENV_PRODUCTION = 'production';

    /**
     * @var list<string>
     */
    public const SUPPORTED_NETWORKS = [
        'MTN',
        'Airtel',
        'Glo',
        '9mobile',
    ];

    protected $fillable = [
        'code',
        'service',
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
        'agent_price_kobo',
        'premium_price_kobo',
        'enterprise_price_kobo',
        'fee_kobo',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'validity_days' => 'integer',
            'provider_cost_kobo' => 'integer',
            'customer_price_kobo' => 'integer',
            'reseller_price_kobo' => 'integer',
            'agent_price_kobo' => 'integer',
            'premium_price_kobo' => 'integer',
            'enterprise_price_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function orders(): HasMany
    {
        return $this->hasMany(VtuOrder::class, 'product_id');
    }

    /**
     * Resolve the configured VTU provider environment ('sandbox' or 'production').
     */
    public static function configuredProviderEnvironment(?string $provider = null): string
    {
        $resolvedProvider = strtolower(trim((string) ($provider ?? config('services.vtu.driver', 'null'))));
        if ($resolvedProvider === self::PROVIDER_DATASNAP) {
            return self::ENV_PRODUCTION;
        }
        if ($resolvedProvider === self::PROVIDER_AMIGO) {
            $amigoEnv = strtolower(trim((string) config('services.amigo.environment', self::ENV_SANDBOX)));

            return $amigoEnv !== '' ? $amigoEnv : self::ENV_SANDBOX;
        }

        $configured = strtolower(trim((string) config('services.vtu_ng.environment', self::ENV_SANDBOX)));

        return $configured !== '' ? $configured : self::ENV_SANDBOX;
    }

    /**
     * Determine whether sandbox VTU catalogue products are permitted in the current runtime.
     * Sandbox products are strictly forbidden whenever APP_ENV=production.
     */
    public static function allowsSandboxCatalog(?string $provider = null): bool
    {
        if (app()->isProduction()) {
            return false;
        }

        return self::configuredProviderEnvironment($provider) === self::ENV_SANDBOX;
    }

    /**
     * Scope products to those visible for the active runtime provider/environment while
     * preserving compatibility with legacy products whose provider/environment is null.
     *
     * @param  Builder<self>  $query
     * @return Builder<self>
     */
    public function scopeForActiveVtuEnvironment(Builder $query, ?string $activeProvider = null): Builder
    {
        $resolvedProvider = strtolower(trim((string) ($activeProvider ?? config('services.vtu.driver', 'null'))));

        if ($resolvedProvider !== '' && ! in_array($resolvedProvider, ['null', 'mock'], true)) {
            $query->where(function (Builder $providerQuery) use ($resolvedProvider): void {
                $providerQuery
                    ->whereNull('provider')
                    ->orWhere('provider', $resolvedProvider);
            });
        }

        if (self::allowsSandboxCatalog($resolvedProvider !== '' ? $resolvedProvider : null)) {
            return $query->where(function (Builder $envQuery): void {
                $envQuery
                    ->whereNull('environment')
                    ->orWhere('environment', self::ENV_SANDBOX);
            });
        }

        return $query->where(function (Builder $envQuery): void {
            $envQuery
                ->whereNull('environment')
                ->orWhere('environment', self::ENV_PRODUCTION);
        });
    }

    /**
     * Resolve authoritative server-side product price in integer kobo for a user.
     */
    public function resolvePriceKoboForUser(User $user): int
    {
        if (strtolower((string) $user->role) === 'reseller' && $this->reseller_price_kobo !== null && $this->reseller_price_kobo > 0) {
            return (int) $this->reseller_price_kobo;
        }

        return (int) $this->customer_price_kobo;
    }
}
