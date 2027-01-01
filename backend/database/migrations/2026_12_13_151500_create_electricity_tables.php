<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Nigerian Electricity Distribution Companies (DisCos) catalog.
        Schema::create('electricity_providers', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code', 32)->unique();
            $table->string('name', 150);
            $table->string('short_name', 50);
            $table->string('states_covered', 255)->nullable();
            $table->string('provider_code', 100)->nullable();
            $table->boolean('supports_prepaid')->default(true);
            $table->boolean('supports_postpaid')->default(true);
            $table->unsignedBigInteger('min_amount_kobo')->default(100000);
            $table->unsignedBigInteger('max_amount_kobo')->default(25000000);
            $table->unsignedBigInteger('service_fee_kobo')->default(10000);
            $table->boolean('active')->default(true)->index();
            $table->timestamps();
        });

        // Dedicated electricity prepaid token purchases and postpaid bill payments.
        Schema::create('electricity_orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference', 64)->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUuid('electricity_provider_id')
                ->constrained('electricity_providers')
                ->restrictOnDelete();
            $table->string('disco_code', 32);
            $table->string('meter_number', 32);
            $table->string('meter_type', 16);
            $table->string('customer_name', 191)->nullable();
            $table->string('customer_address', 255)->nullable();
            $table->string('customer_phone', 20)->nullable();
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->unsignedBigInteger('total_charged_kobo');
            $table->string('status', 32)->default('Pending');
            $table->string('provider_name', 64)->nullable();
            $table->string('provider_reference', 128)->nullable()->index();
            $table->string('token', 100)->nullable();
            $table->string('units', 40)->nullable();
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
            $table->index(['meter_number', 'disco_code']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('electricity_orders');
        Schema::dropIfExists('electricity_providers');
    }
};
