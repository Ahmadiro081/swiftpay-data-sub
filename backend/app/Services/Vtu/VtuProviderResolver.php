<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use Illuminate\Contracts\Container\Container;
use InvalidArgumentException;

class VtuProviderResolver
{
    public function __construct(
        private readonly Container $container,
        private readonly VtuProviderInterface $defaultProvider,
        private readonly VtuDataProviderSettingService $dataProviderSettings,
    ) {}

    /**
     * Resolve the active provider for DATA purchases.
     * Preserves 'mock' in test environments when explicitly bound as default.
     */
    public function resolveForDataPurchase(): VtuProviderInterface
    {
        $defaultName = strtolower(trim($this->defaultProvider->providerName()));
        if (in_array($defaultName, ['mock', 'vtu_ng'], true)) {
            return $this->defaultProvider;
        }

        $configuredDataProvider = $this->dataProviderSettings->getActiveDataProvider();

        return $this->resolveByName($configuredDataProvider);
    }

    /**
     * Resolve a provider instance by its stored metadata key (for pending order reconciliation).
     */
    public function resolveByName(?string $providerName): VtuProviderInterface
    {
        $normalized = strtolower(trim((string) ($providerName ?? '')));
        if ($normalized === '' || $normalized === strtolower(trim($this->defaultProvider->providerName()))) {
            return $this->defaultProvider;
        }

        return match ($normalized) {
            'null' => new NullVtuProvider(),
            'mock' => new MockVtuProvider(),
            'vtu_ng' => $this->container->make(VtuNgProvider::class),
            'datasnap' => $this->container->make(DataSnapProvider::class),
            'amigo' => $this->container->make(AmigoProvider::class),
            default => throw new InvalidArgumentException("Unsupported VTU provider driver [{$normalized}]."),
        };
    }
}
