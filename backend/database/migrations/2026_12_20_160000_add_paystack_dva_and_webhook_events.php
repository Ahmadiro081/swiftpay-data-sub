<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('paystack_customer_code', 64)->nullable()->unique()->after('kyc_verified_at');
            $table->string('paystack_dva_status', 32)->nullable()->after('paystack_customer_code');
            $table->string('paystack_dva_note', 255)->nullable()->after('paystack_dva_status');
        });

        Schema::create('paystack_webhook_events', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('event_hash', 64)->unique();
            $table->string('event_type', 64);
            $table->string('reference', 128)->nullable()->index();
            $table->string('customer_code', 64)->nullable()->index();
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
        Schema::dropIfExists('paystack_webhook_events');

        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['paystack_customer_code']);
            $table->dropColumn([
                'paystack_customer_code',
                'paystack_dva_status',
                'paystack_dva_note',
            ]);
        });
    }
};
