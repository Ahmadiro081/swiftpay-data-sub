<?php

namespace Tests;

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Env;
use RuntimeException;

abstract class TestCase extends BaseTestCase
{
    private const TESTING_CONFIG_CACHE_RELATIVE_PATH = 'storage/framework/testing-config.php';

    /**
     * Create the test application while ensuring the development config cache
     * (bootstrap/cache/config.php) can never be loaded and verifying SQLite :memory:
     * isolation immediately after bootstrap.
     */
    public function createApplication(): Application
    {
        self::enforceTestingConfigCachePath();

        $app = parent::createApplication();

        $this->assertIsolatedTestingDatabase($app);

        return $app;
    }

    /**
     * Enforce isolated SQLite :memory: database guard strictly BEFORE
     * RefreshDatabase, DatabaseMigrations, or DatabaseTruncation can execute.
     *
     * @return array<class-string, int>
     */
    protected function setUpTraits()
    {
        $this->assertIsolatedTestingDatabase($this->app);

        return parent::setUpTraits();
    }

    /**
     * Ensure APP_CONFIG_CACHE points to a test-only path that cannot resolve to
     * bootstrap/cache/config.php, even if PHPUnit is invoked without phpunit.xml.
     */
    private static function enforceTestingConfigCachePath(): void
    {
        $current = Env::get('APP_CONFIG_CACHE');
        $normalized = is_string($current) ? str_replace('\\', '/', trim($current)) : '';

        if ($normalized === '' || str_ends_with(strtolower($normalized), 'bootstrap/cache/config.php')) {
            Env::getRepository()->set('APP_CONFIG_CACHE', self::TESTING_CONFIG_CACHE_RELATIVE_PATH);
            putenv('APP_CONFIG_CACHE=' . self::TESTING_CONFIG_CACHE_RELATIVE_PATH);
            $_ENV['APP_CONFIG_CACHE'] = self::TESTING_CONFIG_CACHE_RELATIVE_PATH;
            $_SERVER['APP_CONFIG_CACHE'] = self::TESTING_CONFIG_CACHE_RELATIVE_PATH;
        }
    }

    /**
     * Hard pre-migration guard: abort immediately if tests are not isolated on
     * an uncached SQLite :memory: database.
     */
    protected function assertIsolatedTestingDatabase(?Application $app): void
    {
        if (! $app instanceof Application) {
            throw new RuntimeException('Test safety guard aborted: application instance is not initialized.');
        }

        $cachedConfigPath = self::normalizePath($app->getCachedConfigPath());
        $devConfigCachePath = self::normalizePath($app->bootstrapPath('cache/config.php'));

        if ($cachedConfigPath === $devConfigCachePath) {
            throw new RuntimeException(
                'Test safety guard aborted: APP_CONFIG_CACHE resolved to development bootstrap/cache/config.php.'
            );
        }

        if ($app->configurationIsCached()) {
            throw new RuntimeException(
                sprintf(
                    'Test safety guard aborted: configuration was loaded from cache (%s) instead of testing environment variables.',
                    $app->getCachedConfigPath(),
                )
            );
        }

        $connection = (string) $app['config']->get('database.default', '');
        $driver = (string) $app['config']->get("database.connections.{$connection}.driver", '');
        $database = (string) $app['config']->get("database.connections.{$connection}.database", '');

        if ($connection !== 'sqlite' || $driver !== 'sqlite' || $database !== ':memory:') {
            throw new RuntimeException(
                sprintf(
                    'Test safety guard aborted: expected sqlite (:memory:) database, got connection="%s", driver="%s", database="%s".',
                    $connection,
                    $driver,
                    $database,
                )
            );
        }
    }

    private static function normalizePath(string $path): string
    {
        return strtolower(str_replace('\\', '/', rtrim(trim($path), '\\/')));
    }
}
