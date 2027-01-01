<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('vtu_provider_settings', function (Blueprint $table) {
            $table->string('key', 64)->primary();
            $table->string('value', 128);
            $table->uuid('updated_by_user_id')->nullable();
            $table->timestamps();
        });

        DB::table('vtu_provider_settings')->insert([
            'key' => 'active_data_provider',
            'value' => 'datasnap',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('vtu_provider_settings');
    }
};
