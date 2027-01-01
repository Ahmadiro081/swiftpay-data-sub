<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\SecurityEvent;
use App\Services\Security\IpBlockService;
use App\Services\Security\SecurityEventService;
use Illuminate\Console\Command;
use InvalidArgumentException;

class UnblockIpCommand extends Command
{
    protected $signature = 'danmusa:ip-unblock {ip : Exact IPv4 or IPv6 address to unblock}';

    protected $description = 'Emergency CLI command to unblock an active IP address block and invalidate cache.';

    public function handle(IpBlockService $ipBlockService, SecurityEventService $securityEventService): int
    {
        $rawIp = (string) $this->argument('ip');

        try {
            $normalizedIp = $ipBlockService->normalizeIp($rawIp);
        } catch (InvalidArgumentException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        $maskedIp = $securityEventService->maskIp($normalizedIp) ?? 'unknown';
        $affected = $ipBlockService->unblockIp($normalizedIp, null);

        if ($affected === 0) {
            $this->warn("No active IP block found for [{$maskedIp}].");

            return self::FAILURE;
        }

        AuditLog::create([
            'actor_id' => null,
            'action' => SecurityEvent::EVENT_IP_UNBLOCKED,
            'entity_type' => 'ip_block',
            'entity_id' => null,
            'old_values' => ['ip_masked' => $maskedIp, 'status' => 'active'],
            'new_values' => ['ip_masked' => $maskedIp, 'status' => 'unblocked', 'source' => 'cli'],
        ]);

        $securityEventService->record(
            eventType: SecurityEvent::EVENT_IP_UNBLOCKED,
            severity: SecurityEvent::SEVERITY_INFO,
            metadata: [
                'ip_masked' => $maskedIp,
                'affected_count' => $affected,
                'source' => 'cli',
            ],
        );

        $this->info("Unblocked {$affected} active block(s) for [{$maskedIp}] and cleared cache.");

        return self::SUCCESS;
    }
}
