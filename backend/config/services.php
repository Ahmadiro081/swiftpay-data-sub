<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | SWIFTPAY DATA SUB — Backend-Only Service Integrations
    |--------------------------------------------------------------------------
    |
    | All provider credentials must remain strictly backend-only via .env and
    | must never be exposed to React web or Expo mobile applications.
    | Paystack wallet funding is kept independent from VTU/utility providers.
    |
    */

    // 1. Wallet funding gateway (Paystack)
    'paystack' => [
        'base_url' => env('PAYSTACK_BASE_URL', 'https://api.paystack.co'),
        'public_key' => env('PAYSTACK_PUBLIC_KEY'),
        'secret_key' => env('PAYSTACK_SECRET_KEY'),
        'webhook_secret' => env('PAYSTACK_WEBHOOK_SECRET'),
        'callback_url' => env('PAYSTACK_CALLBACK_URL'),
        'currency' => env('PAYSTACK_CURRENCY', 'NGN'),
        'timeout' => (int) env('PAYSTACK_TIMEOUT', 15),
        'min_deposit_ngn' => (int) env('PAYSTACK_MIN_DEPOSIT_NGN', 200),
        'max_deposit_ngn' => (int) env('PAYSTACK_MAX_DEPOSIT_NGN', 2000000),
        'init_rate_limit_per_minute' => (int) env('PAYSTACK_INIT_RATE_LIMIT_PER_MINUTE', 10),
        'verify_rate_limit_per_minute' => (int) env('PAYSTACK_VERIFY_RATE_LIMIT_PER_MINUTE', 20),
        'webhook_rate_limit_per_minute' => (int) env('PAYSTACK_WEBHOOK_RATE_LIMIT_PER_MINUTE', 120),
        'dva_preferred_bank' => env('PAYSTACK_DVA_PREFERRED_BANK', 'test-bank'),
        'dva_country' => env('PAYSTACK_DVA_COUNTRY', 'NG'),
        'dva_require_identity' => filter_var(env('PAYSTACK_DVA_REQUIRE_IDENTITY', false), FILTER_VALIDATE_BOOL),
    ],

    // Virtual account provider selector ('monnify' or 'paystack')
    'virtual_account_provider' => env('VIRTUAL_ACCOUNT_PROVIDER', 'monnify'),

    // 1b. Dedicated Virtual Accounts & Bank Transfer Funding (Monnify)
    'monnify' => [
        'environment' => env('MONNIFY_ENVIRONMENT', 'sandbox'),
        'base_url' => env('MONNIFY_BASE_URL', 'https://sandbox.monnify.com'),
        'api_key' => env('MONNIFY_API_KEY'),
        'secret_key' => env('MONNIFY_SECRET_KEY'),
        'contract_code' => env('MONNIFY_CONTRACT_CODE'),
        'preferred_banks' => env('MONNIFY_PREFERRED_BANKS', '035,232'),
        'currency' => env('MONNIFY_CURRENCY', 'NGN'),
        'timeout' => (int) env('MONNIFY_TIMEOUT', 15),
        'min_deposit_ngn' => (int) env('MONNIFY_MIN_DEPOSIT_NGN', 100),
        'max_deposit_ngn' => (int) env('MONNIFY_MAX_DEPOSIT_NGN', 2000000),
        'webhook_rate_limit_per_minute' => (int) env('MONNIFY_WEBHOOK_RATE_LIMIT_PER_MINUTE', 120),
    ],

    // Auth & wallet read rate limits
    'auth' => [
        'login_rate_limit_per_minute' => (int) env('AUTH_LOGIN_RATE_LIMIT_PER_MINUTE', 5),
        'register_rate_limit_per_minute' => (int) env('AUTH_REGISTER_RATE_LIMIT_PER_MINUTE', 5),
        'password_reset_rate_limit_per_minute' => (int) env('AUTH_PASSWORD_RESET_RATE_LIMIT_PER_MINUTE', 5),
    ],

    // Google OAuth 2.0 / OIDC server-side ID token verification
    'google' => [
        'client_ids' => env('GOOGLE_OAUTH_CLIENT_IDS', env('GOOGLE_CLIENT_ID', '')),
        'tokeninfo_url' => env('GOOGLE_TOKENINFO_URL', 'https://oauth2.googleapis.com/tokeninfo'),
        'timeout' => (int) env('GOOGLE_AUTH_TIMEOUT', 10),
    ],

    'wallet' => [
        'read_rate_limit_per_minute' => (int) env('WALLET_READ_RATE_LIMIT_PER_MINUTE', 60),
    ],

    // 2. VTU provider — airtime & data (provider-agnostic)
    'vtu' => [
        'driver' => env('VTU_PROVIDER_DRIVER', 'null') ?: 'null',
        'base_url' => env('VTU_PROVIDER_BASE_URL'),
        'api_key' => env('VTU_PROVIDER_API_KEY'),
        'secret_key' => env('VTU_PROVIDER_SECRET_KEY'),
        'public_key' => env('VTU_PROVIDER_PUBLIC_KEY'),
        'webhook_secret' => env('VTU_PROVIDER_WEBHOOK_SECRET'),
        'timeout' => (int) env('VTU_PROVIDER_TIMEOUT', 20),
        'min_airtime_ngn' => (int) env('VTU_MIN_AIRTIME_NGN', 50),
        'max_airtime_ngn' => (int) env('VTU_MAX_AIRTIME_NGN', 50000),
        'purchase_rate_limit_per_minute' => (int) env('VTU_PURCHASE_RATE_LIMIT_PER_MINUTE', 15),
        'read_rate_limit_per_minute' => (int) env('VTU_READ_RATE_LIMIT_PER_MINUTE', 60),
    ],

    // 2b. VTU.ng Partner API v1 configuration (activated only when VTU_PROVIDER_DRIVER=vtu_ng)
    'vtu_ng' => [
        'environment' => env('VTU_NG_ENVIRONMENT', 'sandbox'),
        'base_url' => env('VTU_NG_BASE_URL', 'https://sandbox.vtu.ng/v1'),
        'api_key' => env('VTU_NG_API_KEY'),
        'webhook_secret' => env('VTU_NG_WEBHOOK_SECRET'),
        'timeout' => (int) env('VTU_NG_TIMEOUT', 25),
        'webhook_rate_limit_per_minute' => (int) env('VTU_NG_WEBHOOK_RATE_LIMIT_PER_MINUTE', 120),
    ],

    // 2c. DataSnap VTU API configuration (activated only when VTU_PROVIDER_DRIVER=datasnap)
    'datasnap' => [
        'base_url' => env('DATASNAP_BASE_URL', 'https://datasnap.ng'),
        'api_key' => env('DATASNAP_API_KEY'),
        'timeout' => (int) env('DATASNAP_TIMEOUT', 25),
        'sync_enabled' => filter_var(env('DATASNAP_SYNC_ENABLED', false), FILTER_VALIDATE_BOOL),
    ],

    // 2d. Amigo Data API configuration (sandbox-only until AMIGO_LIVE_ENABLED=true)
    'amigo' => [
        'environment' => env('AMIGO_ENVIRONMENT', 'sandbox'),
        'live_enabled' => filter_var(env('AMIGO_LIVE_ENABLED', false), FILTER_VALIDATE_BOOL),
        'base_url' => env('AMIGO_BASE_URL', 'https://amigo.ng/api'),
        'catalog_url' => env('AMIGO_CATALOG_URL', 'https://amigo.ng/plans_catalog.php'),
        'api_key' => env('AMIGO_API_KEY'),
        'timeout' => (int) env('AMIGO_TIMEOUT', 25),
    ],

    // 3. Electricity bill providers (provider-agnostic)
    'electricity' => [
        'driver' => env('ELECTRICITY_PROVIDER_DRIVER', 'null') ?: 'null',
        'base_url' => env('ELECTRICITY_PROVIDER_BASE_URL'),
        'api_key' => env('ELECTRICITY_PROVIDER_API_KEY'),
        'secret_key' => env('ELECTRICITY_PROVIDER_SECRET_KEY'),
        'webhook_secret' => env('ELECTRICITY_PROVIDER_WEBHOOK_SECRET'),
        'timeout' => (int) env('ELECTRICITY_PROVIDER_TIMEOUT', 25),
        'purchase_rate_limit_per_minute' => (int) env('ELECTRICITY_PURCHASE_RATE_LIMIT_PER_MINUTE', 10),
        'validate_rate_limit_per_minute' => (int) env('ELECTRICITY_VALIDATE_RATE_LIMIT_PER_MINUTE', 20),
        'read_rate_limit_per_minute' => (int) env('ELECTRICITY_READ_RATE_LIMIT_PER_MINUTE', 60),
    ],

    // 4. Cable TV providers — DStv, GOtv, Startimes (provider-agnostic)
    'cable_tv' => [
        'driver' => env('CABLE_TV_PROVIDER_DRIVER', 'null') ?: 'null',
        'base_url' => env('CABLE_TV_PROVIDER_BASE_URL'),
        'api_key' => env('CABLE_TV_PROVIDER_API_KEY'),
        'secret_key' => env('CABLE_TV_PROVIDER_SECRET_KEY'),
        'webhook_secret' => env('CABLE_TV_PROVIDER_WEBHOOK_SECRET'),
        'timeout' => (int) env('CABLE_TV_PROVIDER_TIMEOUT', 25),
        'purchase_rate_limit_per_minute' => (int) env('CABLE_TV_PURCHASE_RATE_LIMIT_PER_MINUTE', 10),
        'validate_rate_limit_per_minute' => (int) env('CABLE_TV_VALIDATE_RATE_LIMIT_PER_MINUTE', 20),
        'read_rate_limit_per_minute' => (int) env('CABLE_TV_READ_RATE_LIMIT_PER_MINUTE', 60),
    ],

    // 5. Education PIN providers — WAEC, NECO, JAMB (provider-agnostic)
    'education_pin' => [
        'driver' => env('EDUCATION_PIN_PROVIDER_DRIVER', 'null') ?: 'null',
        'base_url' => env('EDUCATION_PIN_PROVIDER_BASE_URL'),
        'api_key' => env('EDUCATION_PIN_PROVIDER_API_KEY'),
        'secret_key' => env('EDUCATION_PIN_PROVIDER_SECRET_KEY'),
        'webhook_secret' => env('EDUCATION_PIN_PROVIDER_WEBHOOK_SECRET'),
        'timeout' => (int) env('EDUCATION_PIN_PROVIDER_TIMEOUT', 25),
        'purchase_rate_limit_per_minute' => (int) env('EDUCATION_PIN_PURCHASE_RATE_LIMIT_PER_MINUTE', 10),
        'read_rate_limit_per_minute' => (int) env('EDUCATION_PIN_READ_RATE_LIMIT_PER_MINUTE', 60),
    ],

    // 6. SMS provider — OTP and transactional alerts (provider-agnostic)
    'sms' => [
        'driver' => env('SMS_PROVIDER_DRIVER', 'null') ?: 'null',
        'base_url' => env('SMS_PROVIDER_BASE_URL'),
        'api_key' => env('SMS_PROVIDER_API_KEY'),
        'secret_key' => env('SMS_PROVIDER_SECRET_KEY'),
        'sender_id' => env('SMS_SENDER_ID', 'SWIFTPAY'),
        'timeout' => (int) env('SMS_PROVIDER_TIMEOUT', 15),
    ],

    // 7. Transactional email notification provider (provider-agnostic; backend-only credentials)
    'email_notifications' => [
        'driver' => env('EMAIL_NOTIFICATION_PROVIDER_DRIVER', 'null'),
        'base_url' => env('EMAIL_NOTIFICATION_PROVIDER_BASE_URL'),
        'api_key' => env('EMAIL_NOTIFICATION_PROVIDER_API_KEY'),
        'secret_key' => env('EMAIL_NOTIFICATION_PROVIDER_SECRET_KEY'),
        'resend_api_key' => env('RESEND_API_KEY'),
        'resend_base_url' => env('RESEND_BASE_URL', 'https://api.resend.com'),
        'brevo_api_key' => env('BREVO_API_KEY'),
        'brevo_base_url' => env('BREVO_BASE_URL', 'https://api.brevo.com/v3'),
        'timeout' => (int) env('EMAIL_NOTIFICATION_PROVIDER_TIMEOUT', 15),
        'mailer' => env('TRANSACTIONAL_MAIL_MAILER', env('MAIL_MAILER', 'log')),
        'from_address' => env('TRANSACTIONAL_MAIL_FROM_ADDRESS', env('MAIL_FROM_ADDRESS')),
        'from_name' => env('TRANSACTIONAL_MAIL_FROM_NAME', env('MAIL_FROM_NAME', 'SWIFTPAY DATA SUB')),
        'logo_url' => env('EMAIL_BRAND_LOGO_URL', 'https://swiftpaydatasub.com.ng/images/swiftpay-email-logo.png'),
        'reply_to' => env('TRANSACTIONAL_MAIL_REPLY_TO'),
        'support_whatsapp' => env('SUPPORT_WHATSAPP_NUMBER', '08146557980'),
    ],

    // 8. Expo Push Notifications (Android device notifications)
    'expo_push' => [
        'url' => env('EXPO_PUSH_API_URL', 'https://exp.host/--/api/v2/push/send'),
        'access_token' => env('EXPO_ACCESS_TOKEN'),
    ],

];
