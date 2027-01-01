<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Services\Notifications\NotificationOutboxService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminStaffController extends Controller
{
    private const DEFAULT_PER_PAGE = 20;
    private const MAX_PER_PAGE = 100;

    public function index(Request $request): JsonResponse
    {
        $perPage = min(
            max((int) $request->query('per_page', self::DEFAULT_PER_PAGE), 1),
            self::MAX_PER_PAGE
        );

        $paginator = User::query()
            ->whereIn('role', ['admin', 'super_admin'])
            ->select(['id', 'full_name', 'email', 'role', 'status', 'created_at'])
            ->orderBy('created_at')
            ->paginate($perPage);

        return response()->json([
            'success' => true,
            'message' => 'Administrator directory retrieved successfully.',
            'data' => [
                'items' => $paginator->items(),
                'pagination' => [
                    'current_page' => $paginator->currentPage(),
                    'per_page' => $paginator->perPage(),
                    'total' => $paginator->total(),
                    'last_page' => $paginator->lastPage(),
                ],
            ],
        ]);
    }

    public function updateRole(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid staff account identifier format.',
            ], 422);
        }

        $validator = Validator::make($request->all(), [
            'role' => ['required', 'string', Rule::in(['admin', 'super_admin'])],
            'reason' => ['required', 'string', 'min:8', 'max:500'],
        ]);
        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => $validator->errors()->first(),
                'errors' => $validator->errors()->toArray(),
            ], 422);
        }

        $validated = $validator->validated();
        $cleanReason = trim($validated['reason']);
        if (Str::length($cleanReason) < 8) {
            return response()->json([
                'success' => false,
                'message' => 'The audit reason must contain at least 8 non-whitespace characters.',
                'errors' => [
                    'reason' => ['The audit reason must contain at least 8 non-whitespace characters.'],
                ],
            ], 422);
        }

        $actor = $request->user();
        if ($actor === null || strtolower(trim((string) $actor->role)) !== 'super_admin') {
            return response()->json([
                'success' => false,
                'message' => 'Super Admin privileges are required to update staff roles.',
                'reason' => 'super_admin_role_required',
            ], 403);
        }

        if ((string) $actor->id === $id) {
            return response()->json([
                'success' => false,
                'message' => 'Super Admins cannot modify their own role.',
                'reason' => 'self_role_change_forbidden',
            ], 403);
        }

        $outcome = DB::transaction(function () use ($id, $validated, $cleanReason, $actor, $request): array {
            $target = User::query()->whereKey($id)->lockForUpdate()->first();
            if ($target === null) {
                return ['status' => 404, 'message' => 'Staff account not found.'];
            }

            $oldRole = strtolower(trim((string) $target->role));
            if (! \in_array($oldRole, ['admin', 'super_admin'], true)) {
                return [
                    'status' => 403,
                    'message' => 'Only existing administrator accounts can have their role changed.',
                    'reason' => 'staff_role_change_forbidden',
                ];
            }

            $newRole = $validated['role'];
            $changed = $oldRole !== $newRole;
            if ($changed) {
                $target->role = $newRole;
                $target->save();

                AuditLog::create([
                    'actor_id' => $actor->id,
                    'action' => 'admin.staff.role_updated',
                    'entity_type' => 'user',
                    'entity_id' => $target->id,
                    'old_values' => ['role' => $oldRole],
                    'new_values' => [
                        'role' => $newRole,
                        'reason' => $cleanReason,
                    ],
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'user' => [
                    'id' => $target->id,
                    'full_name' => $target->full_name,
                    'email' => $target->email,
                    'role' => $target->role,
                    'status' => $target->status,
                ],
                'changed' => $changed,
            ];
        });

        if ($outcome['status'] !== 200) {
            $body = [
                'success' => false,
                'message' => $outcome['message'],
            ];
            if (isset($outcome['reason'])) {
                $body['reason'] = $outcome['reason'];
            }

            return response()->json($body, $outcome['status']);
        }

        if ($outcome['changed']) {
            $notifiedUser = User::query()->find($id);
            if ($notifiedUser !== null) {
                $roleLabel = ucfirst(str_replace('_', ' ', (string) $outcome['user']['role']));
                app(NotificationOutboxService::class)->sendAccountUpdateNotification(
                    user: $notifiedUser,
                    subject: 'Staff role updated',
                    summary: "Your administrator role has been updated to {$roleLabel}.",
                    eventType: 'staff_role_updated',
                );
            }
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed'] ? 'Staff role updated successfully.' : 'Staff role is unchanged.',
            'data' => [
                'user' => $outcome['user'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    private function truncateUserAgent(?string $userAgent): ?string
    {
        if ($userAgent === null || trim($userAgent) === '') {
            return null;
        }

        return substr(trim($userAgent), 0, 500);
    }
}
