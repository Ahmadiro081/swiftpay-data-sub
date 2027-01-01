<?php

namespace App\Services\Payments;

use App\Exceptions\WalletSettlementException;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\VirtualAccount;
use App\Models\Wallet;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

class PaystackVirtualAccountService
{
    private const REQUIRED_CURRENCY = 'NGN';

    /**
     * @var list<string>
     */
    private const ELIGIBLE_USER_STATUSES = [
        'active',
        'pending verification',
    ];

    public function __construct(
        private readonly PaystackService $paystackService,
    ) {}

    /**
     * @return array{
     *     configured: bool,
     *     environment: string,
     *     preferred_bank: string,
     *     requires_identity: bool,
     *     assignment_status: string,
     *     assignment_note: ?string,
     *     paystack_customer_code: ?string,
     *     virtual_account: VirtualAccount|null
     * }
     */
    public function getDepositAccountStatus(User $user): array
    {
        $account = VirtualAccount::query()
            ->where('user_id', $user->id)
            ->where('provider', VirtualAccount::PROVIDER_PAYSTACK)
            ->where('status', VirtualAccount::STATUS_ACTIVE)
            ->first();

        $currentStatus = strtolower(trim((string) ($user->paystack_dva_status ?? '')));
        if (
            $account === null
            && $currentStatus === VirtualAccount::STATUS_PENDING
            && trim((string) ($user->paystack_customer_code ?? '')) !== ''
            && $this->paystackService->isConfigured()
        ) {
            $recovered = $this->recoverPendingAccountFromPaystack($user);
            if ($recovered !== null) {
                $account = $recovered;
                $user->refresh();
            }
        }

        $assignmentStatus = $account !== null
            ? VirtualAccount::STATUS_ACTIVE
            : (trim((string) ($user->paystack_dva_status ?? '')) ?: 'not_requested');

        return [
            'configured' => $this->paystackService->isConfigured(),
            'environment' => $this->paystackService->dvaEnvironment(),
            'preferred_bank' => $this->paystackService->dvaPreferredBank(),
            'requires_identity' => $this->paystackService->requiresDvaIdentity(),
            'assignment_status' => $assignmentStatus,
            'assignment_note' => $user->paystack_dva_note,
            'paystack_customer_code' => $user->paystack_customer_code,
            'virtual_account' => $account,
        ];
    }

    /**
     * Read-only recovery check for pending Paystack DVA assignments when a webhook
     * was delayed or could not reach the local environment.
     */
    private function recoverPendingAccountFromPaystack(User $user): ?VirtualAccount
    {
        $customerCode = trim((string) ($user->paystack_customer_code ?? ''));
        if ($customerCode === '') {
            return null;
        }

        try {
            $customer = $this->paystackService->fetchCustomer($customerCode);
        } catch (\Throwable) {
            // Preserve pending status cleanly if Paystack is temporarily unavailable.
            return null;
        }

        $rawData = is_array($customer['raw']['data'] ?? null) ? $customer['raw']['data'] : [];
        $fetchedCode = trim((string) ($rawData['customer_code'] ?? $customer['customer_code'] ?? ''));
        $fetchedEmail = strtolower(trim((string) ($rawData['email'] ?? $customer['email'] ?? '')));

        if ($fetchedCode === '' || $fetchedCode !== $customerCode) {
            return null;
        }

        if ($fetchedEmail !== '' && strtolower(trim((string) $user->email)) !== $fetchedEmail) {
            return null;
        }

        $dedicated = is_array($rawData['dedicated_account'] ?? null)
            ? $rawData['dedicated_account']
            : null;

        if ($dedicated === null && is_array($rawData['dedicated_accounts'] ?? null)) {
            foreach ($rawData['dedicated_accounts'] as $candidate) {
                if (is_array($candidate) && ($candidate['active'] ?? false) === true) {
                    $dedicated = $candidate;
                    break;
                }
            }
        }

        if (! is_array($dedicated)) {
            return null;
        }

        if (($dedicated['active'] ?? null) !== true) {
            return null;
        }

        if (array_key_exists('assigned', $dedicated) && $dedicated['assigned'] !== true) {
            return null;
        }

        $currency = strtoupper(trim((string) ($dedicated['currency'] ?? 'NGN')));
        if ($currency !== self::REQUIRED_CURRENCY) {
            return null;
        }

        $accountNumber = trim((string) ($dedicated['account_number'] ?? ''));
        $bank = is_array($dedicated['bank'] ?? null) ? $dedicated['bank'] : [];
        $bankName = trim((string) ($bank['name'] ?? ($dedicated['bank_name'] ?? '')));
        if ($accountNumber === '' || $bankName === '') {
            return null;
        }

        try {
            $result = $this->handleAssignmentSuccess([
                'customer' => [
                    'customer_code' => $fetchedCode,
                    'email' => $fetchedEmail !== '' ? $fetchedEmail : (string) $user->email,
                ],
                'dedicated_account' => $dedicated,
            ]);

            return $result['virtual_account'];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Request asynchronous Paystack Dedicated Virtual Account assignment.
     * Never marks an account as active until Paystack confirms via webhook.
     *
     * @param  array<string, mixed>  $identityData
     * @return array{
     *     already_assigned: bool,
     *     assignment_status: string,
     *     message: string,
     *     virtual_account: VirtualAccount|null
     * }
     */
    public function requestDedicatedAccount(User $user, array $identityData = []): array
    {
        $this->assertUserEligible($user);
        $this->findActiveNgnWallet($user);

        $existing = VirtualAccount::query()
            ->where('user_id', $user->id)
            ->where('provider', VirtualAccount::PROVIDER_PAYSTACK)
            ->where('status', VirtualAccount::STATUS_ACTIVE)
            ->first();

        if ($existing !== null) {
            return [
                'already_assigned' => true,
                'assignment_status' => VirtualAccount::STATUS_ACTIVE,
                'message' => 'Dedicated virtual bank account ready.',
                'virtual_account' => $existing,
            ];
        }

        if (! $this->paystackService->isConfigured()) {
            throw new WalletSettlementException(
                'Paystack dedicated virtual account assignment is awaiting Paystack credentials.',
                'paystack_not_configured',
                503,
            );
        }

        [$firstName, $lastName] = $this->splitFullName((string) ($user->full_name ?? ''));
        $email = trim((string) ($user->email ?? ''));
        $phone = trim((string) ($user->phone ?? ''));

        if ($email === '' || $phone === '') {
            throw new WalletSettlementException(
                'Email and phone number are required before requesting a dedicated virtual account.',
                'missing_customer_profile',
                422,
            );
        }

        $bvn = trim((string) ($identityData['bvn'] ?? ''));
        $bankCode = trim((string) ($identityData['bank_code'] ?? ''));
        $accountNumber = trim((string) ($identityData['account_number'] ?? ''));
        $hasIdentityFields = $bvn !== '' || $bankCode !== '' || $accountNumber !== '';

        if ($this->paystackService->requiresDvaIdentity() || $hasIdentityFields) {
            if (preg_match('/^\d{11}$/', $bvn) !== 1) {
                throw new WalletSettlementException(
                    'A valid 11-digit BVN is required for Paystack virtual account verification.',
                    'identity_validation_required',
                    422,
                );
            }
            if ($bankCode === '' || preg_match('/^\d{10}$/', $accountNumber) !== 1) {
                throw new WalletSettlementException(
                    'A valid bank code and 10-digit bank account number are required for Paystack identity verification.',
                    'identity_validation_required',
                    422,
                );
            }
        }

        // Ensure Paystack customer exists so customer_code is tracked before/during assignment.
        $customerCode = trim((string) ($user->paystack_customer_code ?? ''));
        if ($customerCode === '') {
            $customer = $this->paystackService->createOrFetchCustomer(
                email: $email,
                firstName: $firstName,
                lastName: $lastName,
                phone: $phone,
            );
            $customerCode = $customer['customer_code'];
        }

        $assignPayload = [
            'email' => $email,
            'first_name' => $firstName,
            'last_name' => $lastName,
            'phone' => $phone,
            'preferred_bank' => $this->paystackService->dvaPreferredBank(),
            'country' => $this->paystackService->dvaCountry(),
        ];

        if ($hasIdentityFields) {
            $assignPayload['bvn'] = $bvn;
            $assignPayload['bank_code'] = $bankCode;
            $assignPayload['account_number'] = $accountNumber;
        }

        // External HTTP call outside DB transaction.
        $ack = $this->paystackService->assignDedicatedAccount($assignPayload);

        DB::transaction(function () use ($user, $customerCode): void {
            $lockedUser = User::query()->where('id', $user->id)->lockForUpdate()->first();
            if ($lockedUser === null) {
                return;
            }

            $lockedUser->paystack_customer_code = $customerCode;
            $lockedUser->paystack_dva_status = VirtualAccount::STATUS_PENDING;
            $lockedUser->paystack_dva_note = 'Dedicated virtual account assignment is in progress.';
            $lockedUser->save();

            AuditLog::create([
                'actor_id' => $lockedUser->id,
                'action' => 'wallet.paystack_dva.requested',
                'entity_type' => User::class,
                'entity_id' => $lockedUser->id,
                'new_values' => [
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'customer_code' => $customerCode,
                    'preferred_bank' => $this->paystackService->dvaPreferredBank(),
                    'status' => VirtualAccount::STATUS_PENDING,
                ],
            ]);
        });

        return [
            'already_assigned' => false,
            'assignment_status' => VirtualAccount::STATUS_PENDING,
            'message' => $ack['message'],
            'virtual_account' => null,
        ];
    }

    /**
     * Handle Paystack `dedicatedaccount.assign.success` webhook.
     *
     * @param  array<string, mixed>  $data
     * @return array{virtual_account: VirtualAccount, user: User}
     */
    public function handleAssignmentSuccess(array $data): array
    {
        $customer = is_array($data['customer'] ?? null) ? $data['customer'] : [];
        $dedicated = is_array($data['dedicated_account'] ?? null) ? $data['dedicated_account'] : $data;
        $bank = is_array($dedicated['bank'] ?? null) ? $dedicated['bank'] : [];

        $customerCode = trim((string) ($customer['customer_code'] ?? ''));
        $customerEmail = strtolower(trim((string) ($customer['email'] ?? '')));
        $accountNumber = trim((string) ($dedicated['account_number'] ?? ''));
        $accountName = trim((string) ($dedicated['account_name'] ?? ''));
        $bankName = trim((string) ($bank['name'] ?? ($dedicated['bank_name'] ?? '')));
        $bankCode = trim((string) ($bank['slug'] ?? ($bank['id'] ?? '')));
        $dedicatedAccountId = trim((string) ($dedicated['id'] ?? ''));

        if ($accountNumber === '' || $bankName === '') {
            throw new WalletSettlementException(
                'Paystack dedicated account webhook is missing account number or bank name.',
                'invalid_dva_payload',
                422,
            );
        }

        $user = $this->resolveUserFromPaystackCustomer($customerCode, $customerEmail);
        if ($user === null) {
            throw new WalletSettlementException(
                'Customer not found for Paystack dedicated account assignment.',
                'customer_not_found',
                404,
            );
        }

        return DB::transaction(function () use (
            $user,
            $customerCode,
            $accountNumber,
            $accountName,
            $bankName,
            $bankCode,
            $dedicatedAccountId,
        ): array {
            $lockedUser = User::query()->where('id', $user->id)->lockForUpdate()->firstOrFail();
            $wallet = $this->findActiveNgnWallet($lockedUser);

            $accountReference = $dedicatedAccountId !== ''
                ? 'PSK-DVA-' . $dedicatedAccountId
                : 'PSK-DVA-' . strtoupper(substr(str_replace('-', '', (string) $lockedUser->id), 0, 12));

            $account = VirtualAccount::query()
                ->where('user_id', $lockedUser->id)
                ->where('provider', VirtualAccount::PROVIDER_PAYSTACK)
                ->lockForUpdate()
                ->first();

            $resolvedName = $accountName !== '' ? $accountName : (trim((string) $lockedUser->full_name) ?: 'SwiftPay Customer');

            if ($account === null) {
                $account = VirtualAccount::create([
                    'user_id' => $lockedUser->id,
                    'wallet_id' => $wallet->id,
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'environment' => $this->paystackService->dvaEnvironment(),
                    'account_reference' => $accountReference,
                    'account_name' => $resolvedName,
                    'account_number' => $accountNumber,
                    'bank_name' => $bankName,
                    'bank_code' => $bankCode !== '' ? $bankCode : null,
                    'currency' => self::REQUIRED_CURRENCY,
                    'status' => VirtualAccount::STATUS_ACTIVE,
                    'provider_metadata' => [
                        'customer_code' => $customerCode !== '' ? $customerCode : null,
                        'dedicated_account_id' => $dedicatedAccountId !== '' ? $dedicatedAccountId : null,
                    ],
                    'assigned_at' => CarbonImmutable::now(),
                ]);
            } else {
                $account->account_reference = $accountReference;
                $account->account_name = $resolvedName;
                $account->account_number = $accountNumber;
                $account->bank_name = $bankName;
                $account->bank_code = $bankCode !== '' ? $bankCode : $account->bank_code;
                $account->status = VirtualAccount::STATUS_ACTIVE;
                $account->assigned_at = $account->assigned_at ?? CarbonImmutable::now();
                $account->save();
            }

            if ($customerCode !== '') {
                $lockedUser->paystack_customer_code = $customerCode;
            }
            $lockedUser->paystack_dva_status = VirtualAccount::STATUS_ACTIVE;
            $lockedUser->paystack_dva_note = null;
            $lockedUser->save();

            AuditLog::create([
                'actor_id' => $lockedUser->id,
                'action' => 'wallet.virtual_account.assigned',
                'entity_type' => VirtualAccount::class,
                'entity_id' => $account->id,
                'new_values' => [
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'environment' => $account->environment,
                    'bank_name' => $account->bank_name,
                    'account_number_last4' => substr($account->account_number, -4),
                ],
            ]);

            return [
                'virtual_account' => $account,
                'user' => $lockedUser,
            ];
        });
    }

    /**
     * Handle Paystack `dedicatedaccount.assign.failed` webhook.
     *
     * @param  array<string, mixed>  $data
     */
    public function handleAssignmentFailed(array $data): User
    {
        $customer = is_array($data['customer'] ?? null) ? $data['customer'] : [];
        $customerCode = trim((string) ($customer['customer_code'] ?? ($data['customer_code'] ?? '')));
        $customerEmail = strtolower(trim((string) ($customer['email'] ?? ($data['email'] ?? ''))));
        $reason = substr(trim((string) ($data['reason'] ?? ($data['message'] ?? 'Dedicated virtual account assignment failed.'))), 0, 240);

        $user = $this->resolveUserFromPaystackCustomer($customerCode, $customerEmail);
        if ($user === null) {
            throw new WalletSettlementException(
                'Customer not found for Paystack DVA failure event.',
                'customer_not_found',
                404,
            );
        }

        return DB::transaction(function () use ($user, $customerCode, $reason): User {
            $lockedUser = User::query()->where('id', $user->id)->lockForUpdate()->firstOrFail();
            if ($customerCode !== '' && ($lockedUser->paystack_customer_code === null || $lockedUser->paystack_customer_code === '')) {
                $lockedUser->paystack_customer_code = $customerCode;
            }
            $lockedUser->paystack_dva_status = VirtualAccount::STATUS_FAILED;
            $lockedUser->paystack_dva_note = $reason !== '' ? $reason : 'Dedicated virtual account assignment failed.';
            $lockedUser->save();

            AuditLog::create([
                'actor_id' => $lockedUser->id,
                'action' => 'wallet.virtual_account.assignment_failed',
                'entity_type' => User::class,
                'entity_id' => $lockedUser->id,
                'new_values' => [
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'status' => VirtualAccount::STATUS_FAILED,
                    'reason' => $lockedUser->paystack_dva_note,
                ],
            ]);

            return $lockedUser;
        });
    }

    /**
     * Handle `customeridentification.success` and `customeridentification.failed` webhooks.
     *
     * @param  array<string, mixed>  $data
     */
    public function handleCustomerIdentification(array $data, bool $success): User
    {
        $customerCode = trim((string) ($data['customer_code'] ?? ''));
        $customerEmail = strtolower(trim((string) ($data['email'] ?? '')));
        $reason = substr(trim((string) ($data['reason'] ?? 'Customer identity validation failed.')), 0, 240);

        $user = $this->resolveUserFromPaystackCustomer($customerCode, $customerEmail);
        if ($user === null) {
            throw new WalletSettlementException(
                'Customer not found for Paystack identification webhook.',
                'customer_not_found',
                404,
            );
        }

        return DB::transaction(function () use ($user, $customerCode, $success, $reason): User {
            $lockedUser = User::query()->where('id', $user->id)->lockForUpdate()->firstOrFail();

            if ($customerCode !== '' && ($lockedUser->paystack_customer_code === null || $lockedUser->paystack_customer_code === '')) {
                $lockedUser->paystack_customer_code = $customerCode;
            }

            if ($success) {
                $lockedUser->kyc_verified_at = $lockedUser->kyc_verified_at ?? CarbonImmutable::now();
                if ($lockedUser->paystack_dva_status === 'identification_failed') {
                    $lockedUser->paystack_dva_status = VirtualAccount::STATUS_PENDING;
                    $lockedUser->paystack_dva_note = null;
                }
            } else {
                $lockedUser->paystack_dva_status = 'identification_failed';
                $lockedUser->paystack_dva_note = $reason !== '' ? $reason : 'Customer identity validation failed.';
            }

            $lockedUser->save();

            AuditLog::create([
                'actor_id' => $lockedUser->id,
                'action' => $success ? 'wallet.paystack_kyc.verified' : 'wallet.paystack_kyc.failed',
                'entity_type' => User::class,
                'entity_id' => $lockedUser->id,
                'new_values' => [
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'customer_code' => $lockedUser->paystack_customer_code,
                    'identified' => $success,
                ],
            ]);

            return $lockedUser;
        });
    }

    private function resolveUserFromPaystackCustomer(string $customerCode, string $email): ?User
    {
        if ($customerCode !== '') {
            $byCode = User::query()->where('paystack_customer_code', $customerCode)->first();
            if ($byCode !== null) {
                return $byCode;
            }
        }

        if ($email !== '') {
            return User::query()->whereRaw('LOWER(email) = ?', [$email])->first();
        }

        return null;
    }

    /**
     * @return array{0: string, 1: string}
     */
    private function splitFullName(string $fullName): array
    {
        $parts = preg_split('/\s+/', trim($fullName)) ?: [];
        $parts = array_values(array_filter($parts, static fn (string $p): bool => $p !== ''));

        if ($parts === []) {
            return ['SwiftPay', 'Customer'];
        }

        if (count($parts) === 1) {
            return [$parts[0], $parts[0]];
        }

        $first = array_shift($parts);
        $last = implode(' ', $parts);

        return [$first, $last];
    }

    private function assertUserEligible(User $user): void
    {
        if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
            throw new WalletSettlementException(
                'Your account is not eligible for a dedicated virtual account.',
                'user_not_eligible',
                403,
            );
        }
    }

    private function findActiveNgnWallet(User $user): Wallet
    {
        $wallet = Wallet::query()->where('user_id', $user->id)->first();
        if ($wallet === null) {
            throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
        }

        if (strtolower(trim((string) $wallet->status)) !== 'active') {
            throw new WalletSettlementException(
                'Wallet is not active and cannot accept deposits.',
                'wallet_not_active',
                403,
            );
        }

        if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
            throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
        }

        return $wallet;
    }
}
