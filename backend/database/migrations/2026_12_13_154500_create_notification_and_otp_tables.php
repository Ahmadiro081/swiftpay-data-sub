<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Hashed, single-use, expiring OTP challenges (never stores plaintext OTPs).
        Schema::create('otp_challenges', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->nullable()->constrained('users')->cascadeOnDelete();
            $table->string('purpose', 64);
            $table->string('channel', 20);
            $table->string('destination_hash', 64);
            $table->string('destination_masked', 120);
            $table->string('otp_hash', 255);
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->unsignedTinyInteger('max_attempts')->default(5);
            $table->timestamp('expires_at');
            $table->timestamp('resend_available_at');
            $table->timestamp('consumed_at')->nullable();
            $table->timestamp('invalidated_at')->nullable();
            $table->string('ip_address', 45)->nullable();
            $table->string('user_agent', 255)->nullable();
            $table->json('metadata')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'purpose', 'channel', 'created_at'], 'otp_user_purpose_channel_idx');
            $table->index(['destination_hash', 'purpose', 'channel', 'created_at'], 'otp_dest_purpose_channel_idx');
            $table->index('expires_at', 'otp_expires_at_idx');
        });

        // Provider-independent transactional notification outbox.
        // Decouples SMS/email dispatch from database & financial transactions.
        Schema::create('notification_outbox', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('reference', 64)->unique();
            $table->string('idempotency_key', 128)->unique();
            $table->foreignUuid('user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('channel', 20);
            $table->string('event_type', 64);
            $table->text('recipient');
            $table->string('recipient_masked', 120);
            $table->string('subject', 255)->nullable();
            $table->text('payload')->nullable();
            $table->boolean('is_sensitive')->default(false);
            $table->string('status', 24)->default('pending');
            $table->string('provider_name', 64)->nullable();
            $table->string('provider_message_id', 128)->nullable();
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->unsignedTinyInteger('max_attempts')->default(3);
            $table->timestamp('next_attempt_at')->nullable();
            $table->timestamp('dispatched_at')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamp('failed_at')->nullable();
            $table->string('last_error_code', 64)->nullable();
            $table->string('last_error_message', 255)->nullable();
            $table->string('related_entity_type', 64)->nullable();
            $table->string('related_entity_id', 64)->nullable();
            $table->json('metadata')->nullable();
            $table->timestamps();

            $table->index(['status', 'next_attempt_at'], 'outbox_status_next_attempt_idx');
            $table->index(['user_id', 'created_at'], 'outbox_user_created_idx');
            $table->index(['channel', 'status'], 'outbox_channel_status_idx');
            $table->index(['related_entity_type', 'related_entity_id'], 'outbox_related_entity_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('notification_outbox');
        Schema::dropIfExists('otp_challenges');
    }
};
