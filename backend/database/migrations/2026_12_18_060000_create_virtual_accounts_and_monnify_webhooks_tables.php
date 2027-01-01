<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('virtual_accounts', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->constrained()->restrictOnDelete();
            $table->foreignUuid('wallet_id')->constrained()->restrictOnDelete();
            $table->string('provider', 32)->default('monnify');
            $table->string('environment', 16)->default('sandbox');
            $table->string('account_reference', 128)->unique();
            $table->string('account_name', 160);
            $table->string('account_number', 32);
            $table->string('bank_name', 120);
            $table->string('bank_code', 24)->nullable();
            $table->char('currency', 3)->default('NGN');
            $table->string('status', 32)->default('active');
            $table->json('provider_metadata')->nullable();
            $table->timestamp('assigned_at')->nullable();
            $table->timestamps();

            $table->unique(['user_id', 'provider']);
            $table->unique(['provider', 'account_number']);
            $table->index(['wallet_id', 'status']);
        });

        Schema::create('monnify_webhook_events', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('event_hash', 64)->unique();
            $table->string('transaction_reference', 128)->nullable()->unique();
            $table->string('payment_reference', 128)->nullable()->index();
            $table->string('event_type', 64);
            $table->string('account_reference', 128)->nullable()->index();
            $table->foreignUuid('deposit_id')->nullable()->constrained('deposits')->nullOnDelete();
            $table->string('status', 32)->default('received');
            $table->string('note', 255)->nullable();
            $table->timestamp('processed_at')->nullable();
            $table->timestamps();

            $table->index(['event_type', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('monnify_webhook_events');
        Schema::dropIfExists('virtual_accounts');
    }
};
