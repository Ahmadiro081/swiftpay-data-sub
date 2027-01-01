<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ip_blocks', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('ip_address', 45);
            $table->string('ip_masked', 64);
            $table->string('block_type', 20);
            $table->string('reason', 255);
            $table->foreignUuid('blocked_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('expires_at')->nullable()->index();
            $table->timestamp('unblocked_at')->nullable();
            $table->foreignUuid('unblocked_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->index(['ip_address', 'unblocked_at', 'expires_at'], 'ip_blocks_active_lookup_idx');
            $table->index(['unblocked_at', 'expires_at'], 'ip_blocks_expiration_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ip_blocks');
    }
};
