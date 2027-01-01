<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\Api\MonnifyWebhookController;
use App\Http\Controllers\Api\PaystackWebhookController;
use App\Http\Controllers\Api\VtuNgWebhookController;
use App\Http\Controllers\Api\V1\Admin\AdminAuditLogController;
use App\Http\Controllers\Api\V1\Admin\AdminDepositController;
use App\Http\Controllers\Api\V1\Admin\AdminNotificationController;
use App\Http\Controllers\Api\V1\Admin\AdminOverviewController;
use App\Http\Controllers\Api\V1\Admin\AdminProductController;
use App\Http\Controllers\Api\V1\Admin\AdminReferralController;
use App\Http\Controllers\Api\V1\Admin\AdminServiceProviderController;
use App\Http\Controllers\Api\V1\Admin\AdminSettingsController;
use App\Http\Controllers\Api\V1\Admin\AdminStaffController;
use App\Http\Controllers\Api\V1\Admin\AdminContactEnquiryController;
use App\Http\Controllers\Api\V1\Admin\AdminTicketController;
use App\Http\Controllers\Api\V1\ContactEnquiryController;
use App\Http\Controllers\Api\V1\Admin\AdminTransactionController;
use App\Http\Controllers\Api\V1\Admin\AdminUserController;
use App\Http\Controllers\Api\V1\Admin\AdminWalletController;
use App\Http\Controllers\Api\V1\Admin\AdminWithdrawalController;
use App\Http\Controllers\Api\V1\Admin\SuperAdminIpMonitoringController;
use App\Http\Controllers\Api\V1\Admin\SuperAdminPerformanceMonitoringController;
use App\Http\Controllers\Api\V1\Admin\SuperAdminSecurityMonitoringController;
use App\Http\Controllers\Api\V1\Admin\SuperAdminSessionMonitoringController;
use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\BeneficiaryController;
use App\Http\Controllers\Api\V1\CableTvController;
use App\Http\Controllers\Api\V1\EducationPinController;
use App\Http\Controllers\Api\V1\ElectricityController;
use App\Http\Controllers\Api\V1\NotificationController;
use App\Http\Controllers\Api\V1\OtpController;
use App\Http\Controllers\Api\V1\PaystackFundingController;
use App\Http\Controllers\Api\V1\ReferralController;
use App\Http\Controllers\Api\V1\SupportTicketController;
use App\Http\Controllers\Api\V1\TransactionPinController;
use App\Http\Controllers\Api\V1\VtuOrderController;
use App\Http\Controllers\Api\V1\VtuProductController;
use App\Http\Controllers\Api\V1\WalletController;
use App\Http\Controllers\Api\V1\WalletFundingController;

Route::post('/webhooks/paystack', [PaystackWebhookController::class, 'handle'])
    ->middleware('throttle:paystack-webhook');
Route::post('/webhooks/monnify', [MonnifyWebhookController::class, 'handle'])
    ->middleware('throttle:monnify-webhook');
Route::post('/webhooks/vtu-ng', [VtuNgWebhookController::class, 'handle'])
    ->middleware('throttle:vtu-ng-webhook');

Route::prefix('v1')->group(function () {
    Route::get('/platform/status', [AdminSettingsController::class, 'publicStatus'])
        ->middleware('throttle:vtu-read');

    Route::middleware('ip.not.blocked')->group(function () {
        Route::post('/public/contact', [ContactEnquiryController::class, 'store'])
            ->middleware('throttle:public-contact');
        Route::post('/auth/register', [AuthController::class, 'register'])
            ->middleware('throttle:auth-register');
        Route::post('/auth/login', [AuthController::class, 'login'])
            ->middleware('throttle:auth-login');
        Route::post('/auth/google', [AuthController::class, 'googleAuth'])
            ->middleware('throttle:auth-login');
        Route::post('/auth/password/forgot', [AuthController::class, 'forgotPassword'])
            ->middleware('throttle:auth-password-reset');
        Route::post('/auth/password/reset', [AuthController::class, 'resetPassword'])
            ->middleware('throttle:auth-password-reset');
    });

    Route::middleware('auth:sanctum')->group(function () {
        Route::post('/auth/logout', [AuthController::class, 'logout']);
        Route::post('/auth/logout-all', [AuthController::class, 'logoutAll']);
    });

    Route::middleware(['ip.not.blocked', 'auth:sanctum', 'not.suspended'])->group(function () {
        Route::get('/auth/me', [AuthController::class, 'me'])
            ->middleware('throttle:wallet-read');
        Route::patch('/auth/me', [AuthController::class, 'updateProfile'])
            ->middleware('throttle:wallet-read');
        Route::post('/auth/transaction-pin', [TransactionPinController::class, 'upsert'])
            ->middleware('throttle:transaction-pin');
        Route::post('/auth/transaction-pin/verify', [TransactionPinController::class, 'verify'])
            ->middleware('throttle:transaction-pin');
        Route::post('/auth/otp/request', [OtpController::class, 'request'])
            ->middleware('throttle:otp-request');
        Route::post('/auth/otp/verify', [OtpController::class, 'verify'])
            ->middleware('throttle:otp-verify');

        Route::get('/wallet', [WalletController::class, 'balance'])
            ->middleware('throttle:wallet-read');
        Route::get('/wallet/transactions', [WalletController::class, 'transactions'])
            ->middleware('throttle:wallet-read');
        Route::get('/wallet/deposit-account', [WalletFundingController::class, 'depositAccount'])
            ->middleware('throttle:wallet-read');
        Route::post('/wallet/deposit-account', [WalletFundingController::class, 'assignDepositAccount'])
            ->middleware('throttle:paystack-init');
        Route::get('/wallet/deposit-account/paystack', [WalletFundingController::class, 'paystackDepositAccount'])
            ->middleware('throttle:wallet-read');
        Route::post('/wallet/deposit-account/paystack', [WalletFundingController::class, 'assignPaystackDepositAccount'])
            ->middleware('throttle:paystack-init');
        Route::post('/wallet/fund/bank-transfer', [WalletFundingController::class, 'initiateBankTransfer'])
            ->middleware(['not.maintenance', 'throttle:paystack-init', 'idempotency']);
        Route::get('/wallet/deposits', [WalletFundingController::class, 'deposits'])
            ->middleware('throttle:wallet-read');
        Route::get('/wallet/deposits/{reference}', [WalletFundingController::class, 'showDeposit'])
            ->middleware('throttle:wallet-read');
        Route::post('/wallet/deposits/{reference}/verify', [WalletFundingController::class, 'verifyDeposit'])
            ->middleware('throttle:paystack-verify');
        Route::post('/wallet/fund/paystack/initialize', [PaystackFundingController::class, 'initialize'])
            ->middleware(['not.maintenance', 'throttle:paystack-init', 'idempotency']);
        Route::get('/payments/paystack/verify/{reference}', [PaystackFundingController::class, 'verify'])
            ->middleware('throttle:paystack-verify');

        Route::get('/vtu/products', [VtuProductController::class, 'index'])
            ->middleware('throttle:vtu-read');
        Route::get('/vtu/airtime/networks', [VtuProductController::class, 'airtimeNetworks'])
            ->middleware('throttle:vtu-read');
        Route::get('/vtu/data/plans', [VtuProductController::class, 'dataPlans'])
            ->middleware('throttle:vtu-read');
        Route::post('/vtu/orders/airtime', [VtuOrderController::class, 'purchaseAirtime'])
            ->middleware(['not.maintenance', 'throttle:vtu-purchase', 'verify.pin', 'idempotency']);
        Route::post('/vtu/orders/data', [VtuOrderController::class, 'purchaseData'])
            ->middleware(['not.maintenance', 'throttle:vtu-purchase', 'verify.pin', 'idempotency']);
        Route::get('/vtu/orders', [VtuOrderController::class, 'index'])
            ->middleware('throttle:vtu-read');
        Route::get('/vtu/orders/{reference}', [VtuOrderController::class, 'show'])
            ->middleware('throttle:vtu-read');

        Route::get('/beneficiaries', [BeneficiaryController::class, 'index'])
            ->middleware('throttle:wallet-read');
        Route::post('/beneficiaries', [BeneficiaryController::class, 'store'])
            ->middleware('throttle:transaction-pin');
        Route::delete('/beneficiaries/{id}', [BeneficiaryController::class, 'destroy'])
            ->middleware('throttle:transaction-pin');
        Route::get('/referrals', [ReferralController::class, 'index'])
            ->middleware('throttle:wallet-read');

        Route::get('/support/tickets', [SupportTicketController::class, 'index'])
            ->middleware('throttle:wallet-read');
        Route::post('/support/tickets', [SupportTicketController::class, 'store'])
            ->middleware('throttle:transaction-pin');
        Route::get('/support/tickets/{id}', [SupportTicketController::class, 'show'])
            ->middleware('throttle:wallet-read');
        Route::post('/support/tickets/{id}/messages', [SupportTicketController::class, 'reply'])
            ->middleware('throttle:transaction-pin');

        Route::get('/notifications', [NotificationController::class, 'index'])
            ->middleware('throttle:wallet-read');
        Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead'])
            ->middleware('throttle:wallet-read');
        Route::post('/notifications/{id}/read', [NotificationController::class, 'markRead'])
            ->middleware('throttle:wallet-read');
        Route::post('/notifications/push-token', [NotificationController::class, 'registerPushToken'])
            ->middleware('throttle:wallet-read');
        Route::delete('/notifications/push-token', [NotificationController::class, 'unregisterPushToken'])
            ->middleware('throttle:wallet-read');

        Route::get('/electricity/providers', [ElectricityController::class, 'providers'])
            ->middleware('throttle:electricity-read');
        Route::post('/electricity/meters/validate', [ElectricityController::class, 'validateMeter'])
            ->middleware('throttle:electricity-validate');
        Route::post('/electricity/orders', [ElectricityController::class, 'purchase'])
            ->middleware(['not.maintenance', 'throttle:electricity-purchase', 'verify.pin', 'idempotency']);
        Route::get('/electricity/orders', [ElectricityController::class, 'orders'])
            ->middleware('throttle:electricity-read');
        Route::get('/electricity/orders/{reference}', [ElectricityController::class, 'showOrder'])
            ->middleware('throttle:electricity-read');

        Route::get('/cable-tv/providers', [CableTvController::class, 'providers'])
            ->middleware('throttle:cable-tv-read');
        Route::get('/cable-tv/packages', [CableTvController::class, 'packages'])
            ->middleware('throttle:cable-tv-read');
        Route::post('/cable-tv/validate', [CableTvController::class, 'validateSmartcard'])
            ->middleware('throttle:cable-tv-validate');
        Route::post('/cable-tv/orders', [CableTvController::class, 'purchase'])
            ->middleware(['not.maintenance', 'throttle:cable-tv-purchase', 'verify.pin', 'idempotency']);
        Route::get('/cable-tv/orders', [CableTvController::class, 'orders'])
            ->middleware('throttle:cable-tv-read');
        Route::get('/cable-tv/orders/{reference}', [CableTvController::class, 'showOrder'])
            ->middleware('throttle:cable-tv-read');

        Route::get('/education/providers', [EducationPinController::class, 'providers'])
            ->middleware('throttle:education-read');
        Route::get('/education/products', [EducationPinController::class, 'products'])
            ->middleware('throttle:education-read');
        Route::post('/education/orders', [EducationPinController::class, 'purchase'])
            ->middleware(['not.maintenance', 'throttle:education-purchase', 'verify.pin', 'idempotency']);
        Route::get('/education/orders', [EducationPinController::class, 'orders'])
            ->middleware('throttle:education-read');
        Route::get('/education/orders/{reference}', [EducationPinController::class, 'showOrder'])
            ->middleware('throttle:education-read');
    });

    Route::middleware(['auth:sanctum', 'not.suspended', 'admin'])
        ->prefix('admin')
        ->group(function () {
            // Keep Super Admin IP block listing & unblock exempt from `ip.not.blocked`
            // so an active Super Admin session can recover an accidentally blocked IP.
            Route::middleware('super.admin')->group(function () {
                Route::get('/monitoring/ips', [SuperAdminIpMonitoringController::class, 'index'])
                    ->middleware('throttle:wallet-read');
                Route::post('/monitoring/ips/{id}/unblock', [SuperAdminIpMonitoringController::class, 'unblock'])
                    ->middleware('throttle:wallet-read');
            });

            Route::middleware('ip.not.blocked')->group(function () {
                Route::middleware('super.admin')->group(function () {
                    Route::get('/staff', [AdminStaffController::class, 'index'])
                        ->middleware('throttle:wallet-read');
                    Route::patch('/staff/{id}/role', [AdminStaffController::class, 'updateRole'])
                        ->middleware('throttle:wallet-read');
                    Route::get('/all-users', [AdminUserController::class, 'allUsers'])
                        ->middleware('throttle:wallet-read');
                    Route::patch('/all-users/{id}', [AdminUserController::class, 'updateUserDetails'])
                        ->middleware('throttle:transaction-pin');
                    Route::patch('/all-users/{id}/role', [AdminUserController::class, 'updateUserRole'])
                        ->middleware('throttle:wallet-read');
                    Route::get('/service-providers', [AdminServiceProviderController::class, 'index'])
                        ->middleware('throttle:wallet-read');
                    Route::patch('/service-providers/data-provider', [AdminServiceProviderController::class, 'switchDataProvider'])
                        ->middleware('throttle:transaction-pin');
                    Route::get('/service-providers/data-comparison', [AdminServiceProviderController::class, 'dataComparison'])
                        ->middleware('throttle:wallet-read');
                    Route::post('/wallets/adjust', [AdminWalletController::class, 'adjust'])
                        ->middleware(['throttle:transaction-pin', 'idempotency']);
                    Route::post('/transactions/{id}/reverse', [AdminTransactionController::class, 'reverse'])
                        ->middleware(['throttle:transaction-pin', 'idempotency']);
                    Route::get('/platform/export-records', [AdminSettingsController::class, 'exportRecords'])
                        ->middleware('throttle:wallet-read');
                    Route::post('/platform/clear-records', [AdminSettingsController::class, 'clearRecords'])
                        ->middleware(['verify.pin', 'throttle:transaction-pin']);
                    Route::get('/monitoring/security', [SuperAdminSecurityMonitoringController::class, 'index'])
                        ->middleware('throttle:wallet-read');
                    Route::get('/monitoring/performance', [SuperAdminPerformanceMonitoringController::class, 'index'])
                        ->middleware('throttle:wallet-read');
                    Route::get('/monitoring/sessions', [SuperAdminSessionMonitoringController::class, 'index'])
                        ->middleware('throttle:wallet-read');
                    Route::delete('/monitoring/sessions/{tokenId}', [SuperAdminSessionMonitoringController::class, 'destroy'])
                        ->middleware('throttle:wallet-read');
                    Route::post('/monitoring/ips/block', [SuperAdminIpMonitoringController::class, 'store'])
                        ->middleware('throttle:wallet-read');
                });

            Route::get('/overview', [AdminOverviewController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/users', [AdminUserController::class, 'customers'])
                ->middleware('throttle:wallet-read');
            Route::patch('/users/{id}/status', [AdminUserController::class, 'updateStatus'])
                ->middleware('throttle:wallet-read');
            Route::get('/resellers', [AdminUserController::class, 'resellers'])
                ->middleware('throttle:wallet-read');
            Route::patch('/resellers/{id}/tier', [AdminUserController::class, 'updateResellerTier'])
                ->middleware('throttle:wallet-read');
            Route::get('/transactions', [AdminTransactionController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/transactions/{id}', [AdminTransactionController::class, 'show'])
                ->middleware('throttle:wallet-read');
            Route::get('/deposits', [AdminDepositController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/deposits/{id}', [AdminDepositController::class, 'show'])
                ->middleware('throttle:wallet-read');
            Route::post('/deposits/{id}/reconcile', [AdminDepositController::class, 'reconcile'])
                ->middleware(['throttle:paystack-verify', 'idempotency']);
            Route::get('/withdrawals', [AdminWithdrawalController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/withdrawals/{id}', [AdminWithdrawalController::class, 'show'])
                ->middleware('throttle:wallet-read');
            Route::get('/products', [AdminProductController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::post('/products', [AdminProductController::class, 'store'])
                ->middleware('throttle:wallet-read');
            Route::post('/products/sync-datasnap', [AdminProductController::class, 'syncDataSnap'])
                ->middleware('throttle:transaction-pin');
            Route::post('/products/sync-amigo', [AdminProductController::class, 'syncAmigo'])
                ->middleware('throttle:transaction-pin');
            Route::patch('/products/{id}', [AdminProductController::class, 'update'])
                ->middleware('throttle:wallet-read');
            Route::patch('/products/{id}/status', [AdminProductController::class, 'updateStatus'])
                ->middleware('throttle:wallet-read');
            Route::get('/tickets', [AdminTicketController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/tickets/{id}', [AdminTicketController::class, 'show'])
                ->middleware('throttle:wallet-read');
            Route::patch('/tickets/{id}/status', [AdminTicketController::class, 'updateStatus'])
                ->middleware('throttle:wallet-read');
            Route::get('/contact-enquiries', [AdminContactEnquiryController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::patch('/contact-enquiries/{id}/status', [AdminContactEnquiryController::class, 'updateStatus'])
                ->middleware('throttle:wallet-read');
            Route::get('/notifications', [AdminNotificationController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::post('/notifications/send', [AdminNotificationController::class, 'send'])
                ->middleware('throttle:transaction-pin');
            Route::patch('/notifications/popup', [AdminSettingsController::class, 'updatePopupNotice'])
                ->middleware('throttle:transaction-pin');
            Route::patch('/notifications/app-update', [AdminSettingsController::class, 'updateAppVersion'])
                ->middleware('throttle:transaction-pin');
            Route::get('/audit-logs', [AdminAuditLogController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::get('/settings', [AdminSettingsController::class, 'show'])
                ->middleware('throttle:wallet-read');
            Route::patch('/settings', [AdminSettingsController::class, 'update'])
                ->middleware('throttle:transaction-pin');
            Route::get('/referrals', [AdminReferralController::class, 'index'])
                ->middleware('throttle:wallet-read');
            Route::patch('/referrals/rules', [AdminReferralController::class, 'updateRules'])
                ->middleware('throttle:transaction-pin');
            });
        });
});