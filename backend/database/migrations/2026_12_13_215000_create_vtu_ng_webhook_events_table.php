<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('vtu_ng_webhook_events', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('event_hash', 64)->unique();
            $table->string('delivery_id', 128)->nullable()->unique();
            $table->string('event', 64);
            $table->string('provider_idempotency_key', 128)->nullable()->index();
            $table->string('provider_reference', 128)->nullable();
            $table->foreignUuid('vtu_order_id')->nullable()->constrained('vtu_orders')->nullOnDelete();
            $table->string('status', 32)->default('received');
            $table->string('outcome', 32)->nullable();
            $table->string('note', 255)->nullable();
            $table->timestamp('processed_at')->nullable();
            $table->timestamps();

            $table->index(['event', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('vtu_ng_webhook_events');
    }
};
