<?php

namespace App\Support;

class NigerianPhone
{
    public static function normalize(mixed $raw): ?string
    {
        if (! is_string($raw) && ! is_int($raw)) {
            return null;
        }

        $digits = preg_replace('/\D+/', '', (string) $raw);
        if (! is_string($digits) || $digits === '') {
            return null;
        }

        if (str_starts_with($digits, '234') && strlen($digits) === 13) {
            $digits = '0' . substr($digits, 3);
        }

        if (preg_match('/^0[789][01]\d{8}$/', $digits) !== 1) {
            return null;
        }

        return $digits;
    }
}
