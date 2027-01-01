<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// ---------------------------------------------------------------------------
// DANMUSA DATA SUB — Scheduled Background Processing & Maintenance
// ---------------------------------------------------------------------------

$notifyMinutes = max(1, min(59, (int) config('operations.notifications.schedule_every_minutes', 1)));
$notifyEvent = Schedule::command('danmusa:notifications:dispatch')
    ->name('danmusa-notifications-dispatch')
    ->withoutOverlapping(5)
    ->when(fn (): bool => (bool) config('operations.notifications.enabled', true));

if ($notifyMinutes === 1) {
    $notifyEvent->everyMinute();
} else {
    $notifyEvent->cron("*/{$notifyMinutes} * * * *");
}

$reconcileMinutes = max(1, min(59, (int) config('operations.reconciliation.schedule_every_minutes', 5)));
$reconcileEvent = Schedule::command('danmusa:reconcile')
    ->name('danmusa-financial-reconciliation')
    ->withoutOverlapping(10)
    ->when(fn (): bool => (bool) config('operations.reconciliation.enabled', true));

if ($reconcileMinutes === 1) {
    $reconcileEvent->everyMinute();
} else {
    $reconcileEvent->cron("*/{$reconcileMinutes} * * * *");
}

$maintenanceDailyAt = (string) config('operations.maintenance.schedule_daily_at', '02:30');
if (preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $maintenanceDailyAt) !== 1) {
    $maintenanceDailyAt = '02:30';
}

Schedule::command('danmusa:maintenance:run')
    ->name('danmusa-system-maintenance')
    ->dailyAt($maintenanceDailyAt)
    ->withoutOverlapping(30)
    ->when(fn (): bool => (bool) config('operations.maintenance.enabled', true));

Schedule::command('sanctum:prune-expired --hours=24')
    ->name('sanctum-prune-expired-tokens')
    ->dailyAt('03:00')
    ->withoutOverlapping(15);

Schedule::command('vtu:sync-datasnap-catalogue')
    ->name('danmusa-datasnap-catalogue-sync')
    ->everySixHours()
    ->withoutOverlapping(30)
    ->when(fn (): bool => (bool) config('services.datasnap.sync_enabled', false)
        && trim((string) config('services.datasnap.api_key', '')) !== '');
