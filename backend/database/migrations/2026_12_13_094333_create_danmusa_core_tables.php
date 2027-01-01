<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Reseller profiles
        Schema::create('reseller_profiles', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('reseller_level')->default('Standard');
            $table->string('business_name')->nullable();
            $table->boolean('api_access_enabled')->default(false);
            $table->string('webhook_url')->nullable();
            $table->timestamps();
        });

        // Wallets: all monetary values are stored in kobo.
        Schema::create('wallets', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->char('currency', 3)->default('NGN');
            $table->unsignedBigInteger('available_balance_kobo')->default(0);
            $table->unsignedBigInteger('ledger_balance_kobo')->default(0);
            $table->unsignedBigInteger('locked_balance_kobo')->default(0);
            $table->string('status')->default('active');
            $table->timestamps();
        });

        // Idempotency protection for financial/API operations.
        Schema::create('idempotency_keys', function (Blueprint $table) {
            $table->id();
            $table->foreignUuid('user_id')->constrained()->cascadeOnDelete();
            $table->string('idempotency_key', 128);
            $table->string('endpoint');
            $table->string('request_hash', 64);
            $table->unsignedSmallInteger('response_status')->nullable();
            $table->json('response_body')->nullable();
            $table->timestamps();

            $table->unique(['user_id', 'idempotency_key']);
        });

        // VTU products
        Schema::create('vtu_products', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code')->unique();
            $table->string('service');
            $table->string('network')->nullable();
            $table->string('provider_code')->nullable();
            $table->string('name');
            $table->string('category')->nullable();
            $table->string('allowance_label')->nullable();
            $table->unsignedInteger('validity_days')->nullable();
            $table->unsignedBigInteger('customer_price_kobo');
            $table->unsignedBigInteger('reseller_price_kobo')->nullable();
            $table->unsignedBigInteger('agent_price_kobo')->nullable();
            $table->unsignedBigInteger('premium_price_kobo')->nullable();
            $table->unsignedBigInteger('enterprise_price_kobo')->nullable();
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->boolean('active')->default(true);
            $table->timestamps();

            $table->index(['service', 'network', 'active']);
        });

        // VTU orders
        Schema::create('vtu_orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference')->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('product_id')->nullable()
                ->constrained('vtu_products')->nullOnDelete();
            $table->string('service');
            $table->string('network')->nullable();
            $table->string('recipient');
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->unsignedBigInteger('total_charged_kobo');
            $table->unsignedBigInteger('reseller_margin_kobo')->default(0);
            $table->string('status')->default('Pending');
            $table->string('provider_reference')->nullable();
            $table->json('metadata')->nullable();
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
            $table->index(['status', 'created_at']);
        });

        // Deposits
        Schema::create('deposits', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference')->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('wallet_id')->constrained()->restrictOnDelete();
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->unsignedBigInteger('net_amount_kobo');
            $table->string('channel');
            $table->string('status')->default('pending');
            $table->string('gateway_reference')->nullable()->unique();
            $table->text('note')->nullable();
            $table->timestamp('verified_at')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
        });

        // Paystack payment records
        Schema::create('payments', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference')->unique();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('deposit_id')->nullable()
                ->constrained('deposits')->nullOnDelete();
            $table->string('gateway')->default('paystack');
            $table->string('access_code')->nullable();
            $table->text('authorization_url')->nullable();
            $table->unsignedBigInteger('amount_kobo');
            $table->char('currency', 3)->default('NGN');
            $table->string('channel')->nullable();
            $table->string('status')->default('initialized');
            $table->json('gateway_payload')->nullable();
            $table->timestamp('paid_at')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
        });

        // Customer withdrawals: records only; processing will remain disabled.
        Schema::create('withdrawals', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference')->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('wallet_id')->constrained()->restrictOnDelete();
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->string('bank_name')->nullable();
            $table->string('account_number')->nullable();
            $table->string('account_name')->nullable();
            $table->string('status')->default('pending');
            $table->foreignUuid('reviewed_by')->nullable()
                ->constrained('users')->nullOnDelete();
            $table->text('review_reason')->nullable();
            $table->timestamp('processed_at')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
        });

        // Immutable financial transaction ledger.
        Schema::create('wallet_transactions', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('wallet_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->string('reference')->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->string('direction');
            $table->string('source');
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('balance_before_kobo');
            $table->unsignedBigInteger('balance_after_kobo');
            $table->string('status')->default('Pending');
            $table->text('description')->nullable();
            $table->foreignUuid('related_order_id')->nullable()
                ->constrained('vtu_orders')->nullOnDelete();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
            $table->index(['wallet_id', 'created_at']);
        });

        // Support tickets
        Schema::create('support_tickets', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->string('subject');
            $table->string('category')->nullable();
            $table->string('priority')->default('normal');
            $table->string('status')->default('open');
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
        });

        // Support ticket messages
        Schema::create('ticket_messages', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('ticket_id')
                ->constrained('support_tickets')->cascadeOnDelete();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->text('message');
            $table->timestamps();
        });

        // Audit logs
        Schema::create('audit_logs', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('actor_id')->nullable()
                ->constrained('users')->nullOnDelete();
            $table->string('action');
            $table->string('entity_type')->nullable();
            $table->uuid('entity_id')->nullable();
            $table->json('old_values')->nullable();
            $table->json('new_values')->nullable();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->timestamps();

            $table->index(['entity_type', 'entity_id']);
            $table->index(['actor_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('audit_logs');
        Schema::dropIfExists('ticket_messages');
        Schema::dropIfExists('support_tickets');
        Schema::dropIfExists('wallet_transactions');
        Schema::dropIfExists('withdrawals');
        Schema::dropIfExists('payments');
        Schema::dropIfExists('deposits');
        Schema::dropIfExists('vtu_orders');
        Schema::dropIfExists('vtu_products');
        Schema::dropIfExists('idempotency_keys');
        Schema::dropIfExists('wallets');
        Schema::dropIfExists('reseller_profiles');
    }
};