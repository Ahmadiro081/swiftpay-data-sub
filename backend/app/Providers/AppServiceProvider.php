<?php

namespace App\Providers;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Contracts\Integrations\VtuProviderInterface;
use App\Services\CableTv\MockCableTvProvider;
use App\Services\CableTv\NullCableTvProvider;
use App\Services\Education\MockEducationPinProvider;
use App\Services\Education\NullEducationPinProvider;
use App\Services\Electricity\MockElectricityProvider;
use App\Services\Electricity\NullElectricityProvider;
use App\Services\Notifications\Email\BrevoEmailNotificationProvider;
use App\Services\Notifications\Email\MockEmailNotificationProvider;
use App\Services\Notifications\Email\NullEmailNotificationProvider;
use App\Services\Notifications\Email\ResendEmailNotificationProvider;
use App\Services\Notifications\Sms\MockSmsProvider;
use App\Services\Notifications\Sms\NullSmsProvider;
use App\Services\Payments\PaystackService;
use App\Services\Vtu\AmigoProvider;
use App\Services\Vtu\DataSnapProvider;
use App\Services\Vtu\MockVtuProvider;
use App\Services\Vtu\NullVtuProvider;
use App\Services\Vtu\VtuNgProvider;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\ServiceProvider;
use InvalidArgumentException;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->bind(PaymentGatewayInterface::class, PaystackService::class);

        $this->app->bind(VtuProviderInterface::class, function (): VtuProviderInterface {
            $driver = strtolower(trim((string) config('services.vtu.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullVtuProvider(),
                'mock' => new MockVtuProvider(),
                'vtu_ng' => $this->app->make(VtuNgProvider::class),
                'datasnap' => $this->app->make(DataSnapProvider::class),
                'amigo' => $this->app->make(AmigoProvider::class),
                default => throw new InvalidArgumentException("Unsupported VTU provider driver [{$driver}]."),
            };
        });

        $this->app->bind(ElectricityProviderInterface::class, function (): ElectricityProviderInterface {
            $driver = strtolower(trim((string) config('services.electricity.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullElectricityProvider(),
                'mock' => new MockElectricityProvider(),
                default => throw new InvalidArgumentException("Unsupported electricity provider driver [{$driver}]."),
            };
        });

        $this->app->bind(CableTvProviderInterface::class, function (): CableTvProviderInterface {
            $driver = strtolower(trim((string) config('services.cable_tv.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullCableTvProvider(),
                'mock' => new MockCableTvProvider(),
                default => throw new InvalidArgumentException("Unsupported Cable TV provider driver [{$driver}]."),
            };
        });

        $this->app->bind(EducationPinProviderInterface::class, function (): EducationPinProviderInterface {
            $driver = strtolower(trim((string) config('services.education_pin.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullEducationPinProvider(),
                'mock' => new MockEducationPinProvider(),
                default => throw new InvalidArgumentException("Unsupported Education PIN provider driver [{$driver}]."),
            };
        });

        $this->app->bind(SmsProviderInterface::class, function (): SmsProviderInterface {
            $driver = strtolower(trim((string) config('services.sms.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullSmsProvider(),
                'mock' => new MockSmsProvider(),
                default => throw new InvalidArgumentException("Unsupported SMS provider driver [{$driver}]."),
            };
        });

        $this->app->bind(EmailNotificationProviderInterface::class, function (): EmailNotificationProviderInterface {
            $driver = strtolower(trim((string) config('services.email_notifications.driver', 'null')));

            return match ($driver) {
                'null', '' => new NullEmailNotificationProvider(),
                'mock' => new MockEmailNotificationProvider(),
                'resend' => new ResendEmailNotificationProvider(),
                'brevo' => new BrevoEmailNotificationProvider(),
                default => throw new InvalidArgumentException("Unsupported email notification provider driver [{$driver}]."),
            };
        });
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->configureLocalHttpCaBundle();

        if (config('app.force_https') || ($this->app->environment('production') && str_starts_with((string) config('app.url'), 'https://'))) {
            URL::forceScheme('https');
        }

        RateLimiter::for('auth-login', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.auth.login_rate_limit_per_minute', 5));
            $rawIdentifier = trim((string) $request->input('identifier', ''));
            $normalizedPhone = \App\Support\NigerianPhone::normalize($rawIdentifier);
            $keyIdentifier = $normalizedPhone ?? strtolower($rawIdentifier);

            return Limit::perMinute($perMinute)
                ->by($keyIdentifier . '|' . $request->ip());
        });

        ResetPassword::createUrlUsing(function (object $notifiable, string $token): string {
            $configured = trim((string) config('app.frontend_url', 'https://swiftpaydatasub.com.ng'));
            if (
                $configured === ''
                || (app()->environment('production') && preg_match('/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i', $configured) === 1)
            ) {
                $configured = 'https://swiftpaydatasub.com.ng';
            }
            $frontendBase = rtrim($configured, '/');
            $email = method_exists($notifiable, 'getEmailForPasswordReset')
                ? (string) $notifiable->getEmailForPasswordReset()
                : (string) ($notifiable->email ?? '');

            return $frontendBase . '/forgot-password?token=' . urlencode($token) . '&email=' . urlencode($email);
        });

        RateLimiter::for('auth-register', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.auth.register_rate_limit_per_minute', 5));

            return Limit::perMinute($perMinute)->by((string) $request->ip());
        });

        RateLimiter::for('auth-password-reset', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.auth.password_reset_rate_limit_per_minute', 5));
            $email = strtolower(trim((string) $request->input('email', '')));

            return Limit::perMinute($perMinute)->by($email . '|' . $request->ip());
        });

        RateLimiter::for('wallet-read', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.wallet.read_rate_limit_per_minute', 60));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('transaction-pin', function (Request $request): Limit {
            return Limit::perMinute(10)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('paystack-webhook', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.paystack.webhook_rate_limit_per_minute', 120));

            return Limit::perMinute($perMinute)->by((string) $request->ip());
        });

        RateLimiter::for('monnify-webhook', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.monnify.webhook_rate_limit_per_minute', 120));

            return Limit::perMinute($perMinute)->by((string) $request->ip());
        });

        RateLimiter::for('vtu-ng-webhook', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.vtu_ng.webhook_rate_limit_per_minute', 120));

            return Limit::perMinute($perMinute)->by((string) $request->ip());
        });

        RateLimiter::for('paystack-init', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.paystack.init_rate_limit_per_minute', 10));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('paystack-verify', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.paystack.verify_rate_limit_per_minute', 20));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('vtu-purchase', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.vtu.purchase_rate_limit_per_minute', 15));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('vtu-read', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.vtu.read_rate_limit_per_minute', 60));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('electricity-purchase', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.electricity.purchase_rate_limit_per_minute', 10));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('electricity-validate', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.electricity.validate_rate_limit_per_minute', 20));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('electricity-read', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.electricity.read_rate_limit_per_minute', 60));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('cable-tv-purchase', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.cable_tv.purchase_rate_limit_per_minute', 10));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('cable-tv-validate', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.cable_tv.validate_rate_limit_per_minute', 20));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('cable-tv-read', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.cable_tv.read_rate_limit_per_minute', 60));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('education-purchase', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.education_pin.purchase_rate_limit_per_minute', 10));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('education-read', function (Request $request): Limit {
            $perMinute = max(1, (int) config('services.education_pin.read_rate_limit_per_minute', 60));

            return Limit::perMinute($perMinute)
                ->by((string) ($request->user()?->getAuthIdentifier() ?? $request->ip()));
        });

        RateLimiter::for('otp-request', function (Request $request): Limit {
            $perMinute = max(1, (int) config('notifications.otp.request_rate_limit_per_minute', 5));

            return Limit::perMinute($perMinute)
                ->by(($request->user()?->getAuthIdentifier() ?? 'guest') . '|' . $request->ip());
        });

        RateLimiter::for('otp-verify', function (Request $request): Limit {
            $perMinute = max(1, (int) config('notifications.otp.verify_rate_limit_per_minute', 10));

            return Limit::perMinute($perMinute)
                ->by(($request->user()?->getAuthIdentifier() ?? 'guest') . '|' . $request->ip());
        });

        RateLimiter::for('public-contact', function (Request $request): Limit {
            return Limit::perMinute(5)
                ->by((string) ($request->ip() ?: 'public-contact'));
        });
    }

    /**
     * Allow local environments (e.g. XAMPP behind an HTTPS proxy) to honor a
     * runtime-provided CA bundle via CURL_CA_BUNDLE or SSL_CERT_FILE without
     * disabling TLS verification or modifying global php.ini.
     */
    private function configureLocalHttpCaBundle(): void
    {
        if (! $this->app->isLocal()) {
            return;
        }

        foreach (['CURL_CA_BUNDLE', 'SSL_CERT_FILE'] as $envKey) {
            $raw = getenv($envKey);
            if (! is_string($raw)) {
                $raw = $_SERVER[$envKey] ?? $_ENV[$envKey] ?? '';
            }

            $caBundle = is_string($raw) ? trim($raw) : '';
            if ($caBundle !== '' && is_file($caBundle) && is_readable($caBundle)) {
                Http::globalOptions(['verify' => $caBundle]);

                return;
            }
        }
    }
}
