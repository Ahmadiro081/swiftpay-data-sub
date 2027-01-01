<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Education examination bodies catalog (WAEC, NECO, JAMB).
        Schema::create('education_pin_providers', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code', 32)->unique();
            $table->string('name', 150);
            $table->string('short_name', 50);
            $table->string('description', 255)->nullable();
            $table->string('provider_code', 100)->nullable();
            $table->unsignedBigInteger('service_fee_kobo')->default(0);
            $table->boolean('active')->default(true)->index();
            $table->timestamps();
        });

        // Education PIN products with server-authoritative integer-kobo pricing.
        Schema::create('education_pin_products', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('education_pin_provider_id')
                ->constrained('education_pin_providers')
                ->restrictOnDelete();
            $table->string('code', 64)->unique();
            $table->string('name', 150);
            $table->string('description', 255)->nullable();
            $table->string('exam_type', 64)->nullable();
            $table->string('exam_session', 64)->nullable();
            $table->string('provider_product_code', 100)->nullable();
            $table->boolean('requires_profile_code')->default(false);
            $table->unsignedSmallInteger('min_quantity')->default(1);
            $table->unsignedSmallInteger('max_quantity')->default(10);
            $table->unsignedBigInteger('price_kobo');
            $table->unsignedBigInteger('fee_kobo')->nullable();
            $table->boolean('active')->default(true)->index();
            $table->timestamps();

            $table->index(['education_pin_provider_id', 'active']);
        });

        // Dedicated Education PIN orders with encrypted delivered_pins and ledger FKs.
        Schema::create('education_pin_orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference', 64)->unique();
            $table->string('idempotency_key', 128)->nullable();
            $table->foreignUuid('user_id')->constrained('users')->restrictOnDelete();
            $table->foreignUuid('education_pin_provider_id')
                ->constrained('education_pin_providers')
                ->restrictOnDelete();
            $table->foreignUuid('education_pin_product_id')
                ->constrained('education_pin_products')
                ->restrictOnDelete();
            $table->string('provider_code', 32);
            $table->string('product_code', 64);
            $table->string('product_name', 150);
            $table->string('exam_type', 64)->nullable();
            $table->string('exam_session', 64)->nullable();
            $table->unsignedSmallInteger('quantity')->default(1);
            $table->string('profile_code', 32)->nullable();
            $table->string('customer_phone', 20)->nullable();
            $table->unsignedBigInteger('unit_price_kobo');
            $table->unsignedBigInteger('amount_kobo');
            $table->unsignedBigInteger('fee_kobo')->default(0);
            $table->unsignedBigInteger('total_charged_kobo');
            $table->string('status', 32)->default('Pending');
            $table->string('provider_name', 64)->nullable();
            $table->string('provider_reference', 128)->nullable()->index();
            $table->text('delivered_pins')->nullable();
            $table->unsignedSmallInteger('pin_count')->default(0);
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
            $table->index(['provider_code', 'product_code']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('education_pin_orders');
        Schema::dropIfExists('education_pin_products');
        Schema::dropIfExists('education_pin_providers');
    }
};
