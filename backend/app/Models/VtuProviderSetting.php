<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class VtuProviderSetting extends Model
{
    protected $table = 'vtu_provider_settings';

    protected $primaryKey = 'key';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = [
        'key',
        'value',
        'updated_by_user_id',
    ];
}
