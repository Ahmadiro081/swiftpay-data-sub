<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Cable TV providers catalog (DStv, GOtv, StarTimes).
        Schema::create('cable_tv_providers', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code', 32)->unique();
            $table->string('name', 120);
            $table->string('short_name', 50);
            $table->string('provider_code', 100)->nullable();
            $table->boolean('supports_renewal')->default(true);
            $table->boolean('supports_bouquet_change')->default(true);
            $table->unsignedBigInteger('service_fee_kobo')->default(10000);
            $table->boolean('active')->default(true)->index();
            $table->timestamps();
        });

        // Cable TV subscription packages / bouquets with server-authoritative kobo pricing.
        Schema::create('cable_tv_packages', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('cable_tv_provider_id')
                ->constrained('cable_tv_providers')
                ->restrictOnDelete();
            $table->string('code', 64)->unique();
            $table->string('name', 150);
            $table->string('provider_package_code', 100)->nullable();
            $table->unsignedSmallInteger('duration_months')->default(1);
            $table->unsignedSmallInteger('validity_days')->default(30);
            $table->unsignedBigInteger('price_kobo');
            $table->unsignedBigInteger('fee_kobo')->nullable();
            $table->string('description', 255)->nullable();
            $table->boolean('active')->default(true)->index();
            $table->timestamps();

            $table->index(['cable_tv_provider_id', 'active']);
        });

        // Dedicated Cable TV subscription orders linked cleanly to immutable wallet_transactions.
        Schema::create('cable_tv_orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference', 64)->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUuid('cable_tv_provider_id')
                ->constrained('cable_tv_providers')
                ->restrictOnDelete();
            $table->foreignUuid('cable_tv_package_id')
                ->constrained('cable_tv_packages')
                ->restrictOnDelete();
            $table->string('provider_code', 32);
            $table->string('package_code', 64);
            $table->string('package_name', 150);
            $table->string('subscription_type', 24)->default('change');
            $table->unsignedSmallInteger('duration_months')->default(1);
            $table->string('smartcard_number', 32);
            $table->string('customer_name', 191)->nullable();
            $table->string('customer_status', 64)->nullable();
            $table->string('current_bouquet', 150)->nullable();
            $table->string('customer_phone', 20)->nullable();
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->unsignedBigInteger('total_charged_kobo');
            $table->string('status', 32)->default('Pending');
            $table->string('provider_name', 64)->nullable();
            $table->string('provider_reference', 128)->nullable()->index();
            $table->foreignUuid('debit_transaction_id')
                ->nullable()
                ->constrained('wallet_transactions')
                ->restrictOnDelete();
            $table->foreignUuid('reversal_transaction_id')
                ->nullable()
                ->constrained('wallet_transactions')
                ->restrictOnDelete();
            $table->boolean('reconciliation_required')->default(false);
            $table->json('metadata')->nullable();
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'created_at']);
            $table->index(['status', 'created_at']);
            $table->index(['reconciliation_required', 'status']);
            $table->index(['smartcard_number', 'provider_code']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cable_tv_orders');
        Schema::dropIfExists('cable_tv_packages');
        Schema::dropIfExists('cable_tv_providers');
    }
};
