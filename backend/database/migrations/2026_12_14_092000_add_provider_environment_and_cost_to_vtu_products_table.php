<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('vtu_products', function (Blueprint $table) {
            $table->string('provider', 32)->nullable()->after('network');
            $table->string('environment', 16)->nullable()->after('provider');
            $table->unsignedBigInteger('provider_cost_kobo')->nullable()->after('validity_days');

            $table->index(
                ['provider', 'environment', 'service', 'network', 'active'],
                'vtu_products_provider_env_lookup_idx',
            );
            $table->unique(
                ['provider', 'environment', 'provider_code'],
                'vtu_products_provider_env_code_unique',
            );
        });
    }

    public function down(): void
    {
        Schema::table('vtu_products', function (Blueprint $table) {
            $table->dropUnique('vtu_products_provider_env_code_unique');
            $table->dropIndex('vtu_products_provider_env_lookup_idx');
            $table->dropColumn(['provider', 'environment', 'provider_cost_kobo']);
        });
    }
};
