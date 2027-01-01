<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\VtuProduct;
use App\Services\Vtu\AmigoCatalogueSyncService;
use App\Services\Vtu\DataSnapCatalogueSyncService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminProductController extends Controller
{
    private const DEFAULT_PER_PAGE = 50;
    private const MAX_PER_PAGE = 100;
    private const MIN_DATA_PLAN_PRICE_KOBO = 5000;
    private const MAX_DATA_PLAN_PRICE_KOBO = 100000000;

    /**
     * GET /api/v1/admin/products
     *
     * Paginated data-plan catalog for authenticated administrators, including
     * active and inactive plans across environments.
     */
    public function index(Request $request): JsonResponse
    {
        $perPage = min(
            max((int) $request->query('per_page', self::DEFAULT_PER_PAGE), 1),
            self::MAX_PER_PAGE
        );

        $rawNetwork = trim((string) $request->query('network', ''));
        $networkFilter = null;
        if ($rawNetwork !== '' && strcasecmp($rawNetwork, 'all') !== 0) {
            $networkFilter = $this->normalizeNetwork($rawNetwork);
            if ($networkFilter === null) {
                return response()->json([
                    'success' => false,
                    'message' => 'Unsupported network filter.',
                ], 422);
            }
        }

        $rawStatus = strtolower(trim((string) $request->query('status', '')));
        $statusFilter = null;
        if ($rawStatus !== '' && $rawStatus !== 'all') {
            if ($rawStatus === 'active') {
                $statusFilter = true;
            } elseif (in_array($rawStatus, ['inactive', 'disabled', 'suspended'], true)) {
                $statusFilter = false;
            } else {
                return response()->json([
                    'success' => false,
                    'message' => 'Unsupported status filter. Use active, inactive, or all.',
                ], 422);
            }
        }

        $rawEnvironment = strtolower(trim((string) $request->query('environment', '')));
        if (
            $rawEnvironment !== ''
            && ! in_array($rawEnvironment, ['all', VtuProduct::ENV_SANDBOX, VtuProduct::ENV_PRODUCTION, 'legacy'], true)
        ) {
            return response()->json([
                'success' => false,
                'message' => 'Unsupported environment filter.',
            ], 422);
        }

        $rawProvider = strtolower(trim((string) $request->query('provider', '')));
        $rawService = strtolower(trim((string) $request->query('service', VtuProduct::SERVICE_DATA)));
        $categoryFilter = trim((string) $request->query('category', ''));
        $search = trim((string) $request->query('search', ''));

        $baseQuery = VtuProduct::query();
        if ($rawService !== '' && $rawService !== 'all') {
            $baseQuery->where('service', $rawService);
        }
        if ($rawProvider !== '' && $rawProvider !== 'all') {
            $baseQuery->where('provider', $rawProvider);
        }
        $summary = $this->buildSummary(clone $baseQuery);

        $query = clone $baseQuery;

        if ($networkFilter !== null) {
            $query->where('network', $networkFilter);
        }

        if ($statusFilter !== null) {
            $query->where('active', $statusFilter);
        }

        if ($rawEnvironment === 'legacy') {
            $query->whereNull('environment');
        } elseif ($rawEnvironment !== '' && $rawEnvironment !== 'all') {
            $query->where('environment', $rawEnvironment);
        }

        if ($categoryFilter !== '' && strcasecmp($categoryFilter, 'all') !== 0) {
            $query->whereRaw("LOWER(COALESCE(category, '')) = ?", [strtolower($categoryFilter)]);
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike(strtolower($search)) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(code) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(name) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(category, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(allowance_label, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(provider_code, '')) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $paginator = $query
            ->orderBy('network')
            ->orderBy('customer_price_kobo')
            ->orderBy('name')
            ->paginate($perPage);

        $items = array_map(
            fn (VtuProduct $product): array => $this->serializeProduct($product),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Data plans retrieved successfully.',
            'data' => [
                'items' => $items,
                'summary' => $summary,
                'pagination' => [
                    'current_page' => $paginator->currentPage(),
                    'per_page' => $paginator->perPage(),
                    'total' => $paginator->total(),
                    'last_page' => $paginator->lastPage(),
                    'from' => $paginator->firstItem(),
                    'to' => $paginator->lastItem(),
                ],
            ],
        ]);
    }

    /**
     * POST /api/v1/admin/products
     *
     * Create a new data plan in vtu_products with tariff validation and audit logging.
     */
    public function store(Request $request): JsonResponse
    {
        if (! $this->isAuthorizedAdmin($request)) {
            return $this->forbiddenAdminResponse();
        }

        $input = $this->normalizeProductPayload($request->all());

        $validator = Validator::make($input, [
            'code' => ['required', 'string', 'max:64', 'regex:/^[A-Za-z0-9._-]+$/'],
            'network' => ['required', 'string', Rule::in(VtuProduct::SUPPORTED_NETWORKS)],
            'name' => ['required', 'string', 'min:3', 'max:150'],
            'category' => ['nullable', 'string', 'max:64'],
            'allowance_label' => ['nullable', 'string', 'max:64'],
            'validity_days' => ['nullable', 'integer', 'min:1', 'max:3650'],
            'provider' => ['nullable', 'string', Rule::in([VtuProduct::PROVIDER_VTU_NG, VtuProduct::PROVIDER_DATASNAP, VtuProduct::PROVIDER_AMIGO])],
            'environment' => ['nullable', 'string', Rule::in([VtuProduct::ENV_SANDBOX, VtuProduct::ENV_PRODUCTION])],
            'provider_code' => ['nullable', 'string', 'max:100'],
            'provider_cost_kobo' => ['nullable', 'integer', 'min:0', 'max:' . self::MAX_DATA_PLAN_PRICE_KOBO],
            'customer_price_kobo' => [
                'required',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'reseller_price_kobo' => [
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'agent_price_kobo' => [
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'premium_price_kobo' => [
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'enterprise_price_kobo' => [
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'fee_kobo' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'active' => ['nullable', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        if ($validator->fails()) {
            return $this->validationFailedResponse($validator->errors()->first(), $validator->errors()->toArray());
        }

        $validated = $validator->validated();
        $code = trim((string) $validated['code']);
        if (VtuProduct::query()->whereRaw('LOWER(code) = ?', [strtolower($code)])->exists()) {
            return $this->validationFailedResponse('A product with this plan code already exists.', [
                'code' => ['A product with this plan code already exists.'],
            ]);
        }

        $environment = $validated['environment'] ?? null;
        if (app()->isProduction() && $environment === VtuProduct::ENV_SANDBOX) {
            return $this->validationFailedResponse('Sandbox data plans cannot be created in production.', [
                'environment' => ['Sandbox data plans cannot be created in production.'],
            ]);
        }

        $provider = $validated['provider'] ?? null;
        $providerCode = isset($validated['provider_code']) && trim((string) $validated['provider_code']) !== ''
            ? trim((string) $validated['provider_code'])
            : null;

        if ($this->hasConflictingProviderCode($provider, $environment, $providerCode)) {
            return $this->validationFailedResponse(
                'A product with this provider, environment, and provider code already exists.',
                ['provider_code' => ['A product with this provider code already exists for this provider/environment.']]
            );
        }

        $customerPrice = (int) $validated['customer_price_kobo'];
        $agentPrice = isset($validated['agent_price_kobo']) ? (int) $validated['agent_price_kobo'] : null;
        $resellerPrice = isset($validated['reseller_price_kobo'])
            ? (int) $validated['reseller_price_kobo']
            : $agentPrice;
        $premiumPrice = isset($validated['premium_price_kobo']) ? (int) $validated['premium_price_kobo'] : null;
        $enterprisePrice = isset($validated['enterprise_price_kobo']) ? (int) $validated['enterprise_price_kobo'] : null;

        $pricingError = $this->validateTierHierarchy(
            customerPrice: $customerPrice,
            resellerPrice: $resellerPrice,
            agentPrice: $agentPrice,
            premiumPrice: $premiumPrice,
            enterprisePrice: $enterprisePrice,
        );
        if ($pricingError !== null) {
            return $this->validationFailedResponse($pricingError, ['customer_price_kobo' => [$pricingError]]);
        }

        $actor = $request->user();
        $cleanReason = $this->normalizeOptionalString($validated['reason'] ?? null);

        $product = DB::transaction(function () use (
            $validated,
            $code,
            $provider,
            $environment,
            $providerCode,
            $customerPrice,
            $resellerPrice,
            $agentPrice,
            $premiumPrice,
            $enterprisePrice,
            $actor,
            $cleanReason,
            $request
        ): VtuProduct {
            $created = VtuProduct::create([
                'code' => $code,
                'service' => VtuProduct::SERVICE_DATA,
                'network' => $validated['network'],
                'provider' => $provider,
                'environment' => $environment,
                'provider_code' => $providerCode,
                'name' => trim((string) $validated['name']),
                'category' => $this->normalizeOptionalString($validated['category'] ?? null) ?? 'SME',
                'allowance_label' => $this->normalizeOptionalString($validated['allowance_label'] ?? null),
                'validity_days' => isset($validated['validity_days']) ? (int) $validated['validity_days'] : null,
                'provider_cost_kobo' => isset($validated['provider_cost_kobo'])
                    ? (int) $validated['provider_cost_kobo']
                    : null,
                'customer_price_kobo' => $customerPrice,
                'reseller_price_kobo' => $resellerPrice,
                'agent_price_kobo' => $agentPrice,
                'premium_price_kobo' => $premiumPrice,
                'enterprise_price_kobo' => $enterprisePrice,
                'fee_kobo' => isset($validated['fee_kobo']) ? (int) $validated['fee_kobo'] : 0,
                'active' => array_key_exists('active', $validated) && $validated['active'] !== null
                    ? (bool) $validated['active']
                    : true,
            ]);

            $newValues = $this->auditSnapshot($created);
            if ($cleanReason !== null) {
                $newValues['reason'] = $cleanReason;
            }

            AuditLog::create([
                'actor_id' => $actor?->id,
                'action' => 'admin.vtu_product.created',
                'entity_type' => 'vtu_product',
                'entity_id' => $created->id,
                'old_values' => null,
                'new_values' => $newValues,
                'ip_address' => $request->ip(),
                'user_agent' => $this->truncateUserAgent($request->userAgent()),
            ]);

            return $created;
        });

        return response()->json([
            'success' => true,
            'message' => 'Data plan created successfully.',
            'data' => [
                'product' => $this->serializeProduct($product),
                'audit_logged' => true,
            ],
        ], 201);
    }

    /**
     * PATCH /api/v1/admin/products/{id}
     *
     * Update data-plan attributes and tariffs atomically with audit logging.
     */
    public function update(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid data plan identifier format.',
            ], 422);
        }

        if (! $this->isAuthorizedAdmin($request)) {
            return $this->forbiddenAdminResponse();
        }

        $input = $this->normalizeProductPayload($request->all());

        $validator = Validator::make($input, [
            'code' => ['sometimes', 'required', 'string', 'max:64', 'regex:/^[A-Za-z0-9._-]+$/'],
            'network' => ['sometimes', 'required', 'string', Rule::in(VtuProduct::SUPPORTED_NETWORKS)],
            'name' => ['sometimes', 'required', 'string', 'min:3', 'max:150'],
            'category' => ['sometimes', 'nullable', 'string', 'max:64'],
            'allowance_label' => ['sometimes', 'nullable', 'string', 'max:64'],
            'validity_days' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:3650'],
            'provider' => ['sometimes', 'nullable', 'string', Rule::in([VtuProduct::PROVIDER_VTU_NG, VtuProduct::PROVIDER_DATASNAP, VtuProduct::PROVIDER_AMIGO])],
            'environment' => ['sometimes', 'nullable', 'string', Rule::in([VtuProduct::ENV_SANDBOX, VtuProduct::ENV_PRODUCTION])],
            'provider_code' => ['sometimes', 'nullable', 'string', 'max:100'],
            'provider_cost_kobo' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:' . self::MAX_DATA_PLAN_PRICE_KOBO],
            'customer_price_kobo' => [
                'sometimes',
                'required',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'reseller_price_kobo' => [
                'sometimes',
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'agent_price_kobo' => [
                'sometimes',
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'premium_price_kobo' => [
                'sometimes',
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'enterprise_price_kobo' => [
                'sometimes',
                'nullable',
                'integer',
                'min:' . self::MIN_DATA_PLAN_PRICE_KOBO,
                'max:' . self::MAX_DATA_PLAN_PRICE_KOBO,
            ],
            'fee_kobo' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:10000000'],
            'active' => ['sometimes', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        if ($validator->fails()) {
            return $this->validationFailedResponse($validator->errors()->first(), $validator->errors()->toArray());
        }

        $validated = $validator->validated();
        $actor = $request->user();
        $cleanReason = $this->normalizeOptionalString($validated['reason'] ?? null);

        $outcome = DB::transaction(function () use ($id, $validated, $actor, $cleanReason, $request): array {
            /** @var VtuProduct|null $product */
            $product = VtuProduct::query()
                ->whereKey($id)
                ->where('service', VtuProduct::SERVICE_DATA)
                ->lockForUpdate()
                ->first();

            if ($product === null) {
                return ['status' => 404, 'message' => 'Data plan not found.'];
            }

            if (array_key_exists('code', $validated)) {
                $nextCode = trim((string) $validated['code']);
                $duplicateCode = VtuProduct::query()
                    ->where('id', '!=', $product->id)
                    ->whereRaw('LOWER(code) = ?', [strtolower($nextCode)])
                    ->exists();
                if ($duplicateCode) {
                    return [
                        'status' => 422,
                        'message' => 'Another product already uses this plan code.',
                        'errors' => ['code' => ['Another product already uses this plan code.']],
                    ];
                }
            }

            $nextProvider = array_key_exists('provider', $validated)
                ? $validated['provider']
                : $product->provider;
            $nextEnvironment = array_key_exists('environment', $validated)
                ? $validated['environment']
                : $product->environment;
            $nextProviderCode = array_key_exists('provider_code', $validated)
                ? $this->normalizeOptionalString($validated['provider_code'])
                : $product->provider_code;

            $nextActive = array_key_exists('active', $validated)
                ? (bool) $validated['active']
                : (bool) $product->active;

            if (app()->isProduction() && $nextEnvironment === VtuProduct::ENV_SANDBOX && $nextActive) {
                return [
                    'status' => 422,
                    'message' => 'Sandbox data plans cannot be enabled in production.',
                    'errors' => ['environment' => ['Sandbox data plans cannot be enabled in production.']],
                ];
            }

            if ($this->hasConflictingProviderCode($nextProvider, $nextEnvironment, $nextProviderCode, $product->id)) {
                return [
                    'status' => 422,
                    'message' => 'A product with this provider, environment, and provider code already exists.',
                    'errors' => ['provider_code' => ['A product with this provider code already exists for this provider/environment.']],
                ];
            }

            $nextCustomerPrice = array_key_exists('customer_price_kobo', $validated)
                ? (int) $validated['customer_price_kobo']
                : (int) $product->customer_price_kobo;
            $nextAgentPrice = array_key_exists('agent_price_kobo', $validated)
                ? ($validated['agent_price_kobo'] !== null ? (int) $validated['agent_price_kobo'] : null)
                : ($product->agent_price_kobo !== null ? (int) $product->agent_price_kobo : null);
            $nextResellerPrice = array_key_exists('reseller_price_kobo', $validated)
                ? ($validated['reseller_price_kobo'] !== null ? (int) $validated['reseller_price_kobo'] : null)
                : ($product->reseller_price_kobo !== null ? (int) $product->reseller_price_kobo : null);
            $nextPremiumPrice = array_key_exists('premium_price_kobo', $validated)
                ? ($validated['premium_price_kobo'] !== null ? (int) $validated['premium_price_kobo'] : null)
                : ($product->premium_price_kobo !== null ? (int) $product->premium_price_kobo : null);
            $nextEnterprisePrice = array_key_exists('enterprise_price_kobo', $validated)
                ? ($validated['enterprise_price_kobo'] !== null ? (int) $validated['enterprise_price_kobo'] : null)
                : ($product->enterprise_price_kobo !== null ? (int) $product->enterprise_price_kobo : null);

            if ($nextActive && $product->service === VtuProduct::SERVICE_DATA && $nextCustomerPrice < self::MIN_DATA_PLAN_PRICE_KOBO) {
                return [
                    'status' => 422,
                    'message' => 'Data plans require a customer selling price of at least ₦50 (5000 kobo) before activation.',
                    'errors' => ['customer_price_kobo' => ['Data plans require a customer selling price of at least ₦50 (5000 kobo) before activation.']],
                ];
            }

            $pricingError = $this->validateTierHierarchy(
                customerPrice: $nextCustomerPrice,
                resellerPrice: $nextResellerPrice,
                agentPrice: $nextAgentPrice,
                premiumPrice: $nextPremiumPrice,
                enterprisePrice: $nextEnterprisePrice,
            );
            if ($pricingError !== null) {
                return [
                    'status' => 422,
                    'message' => $pricingError,
                    'errors' => ['customer_price_kobo' => [$pricingError]],
                ];
            }

            $oldSnapshot = $this->auditSnapshot($product);

            if (array_key_exists('code', $validated)) {
                $product->code = trim((string) $validated['code']);
            }
            if (array_key_exists('network', $validated)) {
                $product->network = $validated['network'];
            }
            if (array_key_exists('name', $validated)) {
                $product->name = trim((string) $validated['name']);
            }
            if (array_key_exists('category', $validated)) {
                $product->category = $this->normalizeOptionalString($validated['category']);
            }
            if (array_key_exists('allowance_label', $validated)) {
                $product->allowance_label = $this->normalizeOptionalString($validated['allowance_label']);
            }
            if (array_key_exists('validity_days', $validated)) {
                $product->validity_days = $validated['validity_days'] !== null
                    ? (int) $validated['validity_days']
                    : null;
            }
            if (array_key_exists('provider', $validated)) {
                $product->provider = $nextProvider;
            }
            if (array_key_exists('environment', $validated)) {
                $product->environment = $nextEnvironment;
            }
            if (array_key_exists('provider_code', $validated)) {
                $product->provider_code = $nextProviderCode;
            }
            if (array_key_exists('provider_cost_kobo', $validated)) {
                $product->provider_cost_kobo = $validated['provider_cost_kobo'] !== null
                    ? (int) $validated['provider_cost_kobo']
                    : null;
            }
            $product->customer_price_kobo = $nextCustomerPrice;
            $product->reseller_price_kobo = $nextResellerPrice;
            $product->agent_price_kobo = $nextAgentPrice;
            $product->premium_price_kobo = $nextPremiumPrice;
            $product->enterprise_price_kobo = $nextEnterprisePrice;
            if (array_key_exists('fee_kobo', $validated)) {
                $product->fee_kobo = $validated['fee_kobo'] !== null ? (int) $validated['fee_kobo'] : 0;
            }
            $product->active = $nextActive;

            $dirty = $product->getDirty();
            $changed = count($dirty) > 0;

            if ($changed) {
                $product->save();

                $changedKeys = array_keys($dirty);
                $oldValues = array_intersect_key($oldSnapshot, array_flip($changedKeys));
                $newSnapshot = $this->auditSnapshot($product);
                $newValues = array_intersect_key($newSnapshot, array_flip($changedKeys));
                if ($cleanReason !== null) {
                    $newValues['reason'] = $cleanReason;
                }

                AuditLog::create([
                    'actor_id' => $actor?->id,
                    'action' => 'admin.vtu_product.updated',
                    'entity_type' => 'vtu_product',
                    'entity_id' => $product->id,
                    'old_values' => $oldValues,
                    'new_values' => $newValues,
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'product' => $this->serializeProduct($product),
                'changed' => $changed,
            ];
        });

        if ($outcome['status'] !== 200) {
            $body = [
                'success' => false,
                'message' => $outcome['message'],
            ];
            if (isset($outcome['errors'])) {
                $body['errors'] = $outcome['errors'];
            }

            return response()->json($body, $outcome['status']);
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed']
                ? 'Data plan updated successfully.'
                : 'No data plan changes were needed.',
            'data' => [
                'product' => $outcome['product'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/products/{id}/status
     *
     * Activate or deactivate an existing data plan with audit logging.
     */
    public function updateStatus(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid data plan identifier format.',
            ], 422);
        }

        if (! $this->isAuthorizedAdmin($request)) {
            return $this->forbiddenAdminResponse();
        }

        $validator = Validator::make($request->all(), [
            'active' => ['required', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        if ($validator->fails()) {
            return $this->validationFailedResponse($validator->errors()->first(), $validator->errors()->toArray());
        }

        $validated = $validator->validated();
        $targetActive = (bool) $validated['active'];
        $cleanReason = $this->normalizeOptionalString($validated['reason'] ?? null);
        $actor = $request->user();

        $outcome = DB::transaction(function () use ($id, $targetActive, $cleanReason, $actor, $request): array {
            /** @var VtuProduct|null $product */
            $product = VtuProduct::query()
                ->whereKey($id)
                ->where('service', VtuProduct::SERVICE_DATA)
                ->lockForUpdate()
                ->first();

            if ($product === null) {
                return ['status' => 404, 'message' => 'Data plan not found.'];
            }

            if (app()->isProduction() && $targetActive && $product->environment === VtuProduct::ENV_SANDBOX) {
                return [
                    'status' => 422,
                    'message' => 'Sandbox data plans cannot be activated in production.',
                    'errors' => ['active' => ['Sandbox data plans cannot be activated in production.']],
                ];
            }

            if ($targetActive && $product->service === VtuProduct::SERVICE_DATA && (int) $product->customer_price_kobo < self::MIN_DATA_PLAN_PRICE_KOBO) {
                return [
                    'status' => 422,
                    'message' => 'Data plans require a customer selling price of at least ₦50 (5000 kobo) before activation.',
                    'errors' => ['customer_price_kobo' => ['Data plans require a customer selling price of at least ₦50 (5000 kobo) before activation.']],
                ];
            }

            $previousActive = (bool) $product->active;
            $changed = $previousActive !== $targetActive;

            if ($changed) {
                $product->active = $targetActive;
                $product->save();

                AuditLog::create([
                    'actor_id' => $actor?->id,
                    'action' => 'admin.vtu_product.status_updated',
                    'entity_type' => 'vtu_product',
                    'entity_id' => $product->id,
                    'old_values' => ['active' => $previousActive],
                    'new_values' => array_filter([
                        'active' => $targetActive,
                        'code' => $product->code,
                        'reason' => $cleanReason,
                    ], static fn (mixed $v): bool => $v !== null),
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'product' => $this->serializeProduct($product),
                'changed' => $changed,
                'active' => $targetActive,
            ];
        });

        if ($outcome['status'] !== 200) {
            $body = [
                'success' => false,
                'message' => $outcome['message'],
            ];
            if (isset($outcome['errors'])) {
                $body['errors'] = $outcome['errors'];
            }

            return response()->json($body, $outcome['status']);
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed']
                ? ($outcome['active'] ? 'Data plan activated.' : 'Data plan deactivated.')
                : ($outcome['active'] ? 'Data plan is already active.' : 'Data plan is already inactive.'),
            'data' => [
                'product' => $outcome['product'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    private function isAuthorizedAdmin(Request $request): bool
    {
        $actor = $request->user();
        if ($actor === null) {
            return false;
        }

        return in_array(strtolower(trim((string) $actor->role)), ['admin', 'super_admin'], true);
    }

    private function forbiddenAdminResponse(): JsonResponse
    {
        return response()->json([
            'success' => false,
            'message' => 'Administrator privileges are required to manage data plans.',
            'reason' => 'admin_role_required',
        ], 403);
    }

    /**
     * @param  array<string, list<string>>  $errors
     */
    private function validationFailedResponse(string $message, array $errors = []): JsonResponse
    {
        return response()->json([
            'success' => false,
            'message' => $message,
            'errors' => $errors,
        ], 422);
    }

    /**
     * @param  array<string, mixed>  $raw
     * @return array<string, mixed>
     */
    private function normalizeProductPayload(array $raw): array
    {
        if (array_key_exists('network', $raw) && is_string($raw['network'])) {
            $normalizedNetwork = $this->normalizeNetwork($raw['network']);
            if ($normalizedNetwork !== null) {
                $raw['network'] = $normalizedNetwork;
            }
        }

        foreach (['provider', 'environment'] as $nullableKey) {
            if (array_key_exists($nullableKey, $raw)) {
                if (! is_string($raw[$nullableKey])) {
                    continue;
                }
                $trimmed = strtolower(trim($raw[$nullableKey]));
                $raw[$nullableKey] = ($trimmed === '' || $trimmed === 'null' || $trimmed === 'legacy')
                    ? null
                    : $trimmed;
            }
        }

        foreach ([
            'category',
            'allowance_label',
            'provider_code',
            'reason',
        ] as $optionalText) {
            if (array_key_exists($optionalText, $raw) && is_string($raw[$optionalText])) {
                $trimmed = trim($raw[$optionalText]);
                $raw[$optionalText] = $trimmed === '' ? null : $trimmed;
            }
        }

        return $raw;
    }

    private function normalizeNetwork(string $value): ?string
    {
        return match (strtoupper(trim($value))) {
            'MTN' => 'MTN',
            'AIRTEL' => 'Airtel',
            'GLO' => 'Glo',
            '9MOBILE' => '9mobile',
            default => null,
        };
    }

    private function normalizeOptionalString(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $trimmed = trim($value);

        return $trimmed === '' ? null : $trimmed;
    }

    private function hasConflictingProviderCode(
        ?string $provider,
        ?string $environment,
        ?string $providerCode,
        ?string $ignoreId = null
    ): bool {
        if ($providerCode === null) {
            return false;
        }

        $query = VtuProduct::query()->where('provider_code', $providerCode);
        if ($ignoreId !== null) {
            $query->where('id', '!=', $ignoreId);
        }

        if ($provider === null) {
            $query->whereNull('provider');
        } else {
            $query->where('provider', $provider);
        }

        if ($environment === null) {
            $query->whereNull('environment');
        } else {
            $query->where('environment', $environment);
        }

        return $query->exists();
    }

    private function validateTierHierarchy(
        int $customerPrice,
        ?int $resellerPrice,
        ?int $agentPrice,
        ?int $premiumPrice,
        ?int $enterprisePrice
    ): ?string {
        if ($resellerPrice !== null && $resellerPrice > $customerPrice) {
            return 'Reseller price cannot exceed the customer price.';
        }

        if ($agentPrice !== null && $agentPrice > $customerPrice) {
            return 'Agent price cannot exceed the customer price.';
        }

        $premiumCeiling = $agentPrice ?? $customerPrice;
        if ($premiumPrice !== null && $premiumPrice > $premiumCeiling) {
            return 'Tariffs must follow: Enterprise <= Premium Agent <= Agent <= Customer price.';
        }

        $enterpriseCeiling = $premiumPrice ?? $agentPrice ?? $customerPrice;
        if ($enterprisePrice !== null && $enterprisePrice > $enterpriseCeiling) {
            return 'Tariffs must follow: Enterprise <= Premium Agent <= Agent <= Customer price.';
        }

        return null;
    }

    /**
     * @param  Builder<VtuProduct>  $query
     * @return array{
     *     total: int,
     *     active: int,
     *     inactive: int,
     *     by_network: array<string, int>
     * }
     */
    private function buildSummary(Builder $query): array
    {
        $total = (clone $query)->count();
        $active = (clone $query)->where('active', true)->count();

        $networkCounts = (clone $query)
            ->selectRaw('network, COUNT(*) as aggregate_count')
            ->groupBy('network')
            ->pluck('aggregate_count', 'network');

        $byNetwork = [];
        foreach (VtuProduct::SUPPORTED_NETWORKS as $network) {
            $byNetwork[$network] = (int) ($networkCounts[$network] ?? 0);
        }

        return [
            'total' => $total,
            'active' => $active,
            'inactive' => max(0, $total - $active),
            'by_network' => $byNetwork,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeProduct(VtuProduct $product): array
    {
        $validityDays = $product->validity_days !== null ? (int) $product->validity_days : null;

        return [
            'id' => (string) $product->id,
            'code' => (string) $product->code,
            'service' => (string) $product->service,
            'network' => $product->network !== null ? (string) $product->network : null,
            'provider' => $product->provider !== null ? (string) $product->provider : null,
            'environment' => $product->environment !== null ? (string) $product->environment : null,
            'provider_code' => $product->provider_code !== null ? (string) $product->provider_code : null,
            'name' => (string) $product->name,
            'category' => $product->category !== null ? (string) $product->category : null,
            'allowance_label' => $product->allowance_label !== null ? (string) $product->allowance_label : null,
            'validity_days' => $validityDays,
            'validity_label' => $validityDays !== null
                ? ($validityDays === 1 ? '1 Day' : "{$validityDays} Days")
                : null,
            'provider_cost_kobo' => $product->provider_cost_kobo !== null ? (int) $product->provider_cost_kobo : null,
            'customer_price_kobo' => (int) $product->customer_price_kobo,
            'reseller_price_kobo' => $product->reseller_price_kobo !== null ? (int) $product->reseller_price_kobo : null,
            'agent_price_kobo' => $product->agent_price_kobo !== null ? (int) $product->agent_price_kobo : null,
            'premium_price_kobo' => $product->premium_price_kobo !== null ? (int) $product->premium_price_kobo : null,
            'enterprise_price_kobo' => $product->enterprise_price_kobo !== null ? (int) $product->enterprise_price_kobo : null,
            'fee_kobo' => (int) $product->fee_kobo,
            'active' => (bool) $product->active,
            'created_at' => $product->created_at?->toIso8601String(),
            'updated_at' => $product->updated_at?->toIso8601String(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function auditSnapshot(VtuProduct $product): array
    {
        return [
            'code' => $product->code,
            'network' => $product->network,
            'provider' => $product->provider,
            'environment' => $product->environment,
            'provider_code' => $product->provider_code,
            'name' => $product->name,
            'category' => $product->category,
            'allowance_label' => $product->allowance_label,
            'validity_days' => $product->validity_days,
            'provider_cost_kobo' => $product->provider_cost_kobo,
            'customer_price_kobo' => $product->customer_price_kobo,
            'reseller_price_kobo' => $product->reseller_price_kobo,
            'agent_price_kobo' => $product->agent_price_kobo,
            'premium_price_kobo' => $product->premium_price_kobo,
            'enterprise_price_kobo' => $product->enterprise_price_kobo,
            'fee_kobo' => $product->fee_kobo,
            'active' => (bool) $product->active,
        ];
    }

    private function escapeLike(string $value): string
    {
        return str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $value);
    }

    private function truncateUserAgent(?string $userAgent): ?string
    {
        if ($userAgent === null) {
            return null;
        }
        $trimmed = trim($userAgent);

        return $trimmed === '' ? null : substr($trimmed, 0, 500);
    }

    /**
     * POST /api/v1/admin/products/sync-datasnap
     *
     * Manually trigger DataSnap catalogue synchronisation from the Admin Console.
     * Preserves all existing selling prices and activation statuses.
     */
    public function syncDataSnap(Request $request, DataSnapCatalogueSyncService $syncService): JsonResponse
    {
        if (trim((string) config('services.datasnap.api_key')) === '') {
            return response()->json([
                'success' => false,
                'message' => 'DATASNAP_API_KEY is not configured on the server.',
            ], 422);
        }

        try {
            $summary = $syncService->syncAllNetworks();
        } catch (\Throwable $e) {
            return response()->json([
                'success' => false,
                'message' => 'DataSnap catalogue sync failed: ' . $e->getMessage(),
            ], 502);
        }

        $actor = $request->user();
        if ($actor !== null) {
            AuditLog::create([
                'actor_id' => $actor->id,
                'action' => 'admin.products.datasnap_synced',
                'entity_type' => 'vtu_product',
                'entity_id' => null,
                'old_values' => null,
                'new_values' => $summary['totals'] ?? [],
                'ip_address' => $request->ip(),
                'user_agent' => $this->truncateUserAgent($request->userAgent()),
            ]);
        }

        $totals = $summary['totals'];

        return response()->json([
            'success' => true,
            'message' => sprintf(
                'DataSnap sync complete: %d retrieved (%d created, %d updated).',
                $totals['retrieved'],
                $totals['created'],
                $totals['updated'],
            ),
            'data' => $summary,
        ]);
    }

    /**
     * POST /api/v1/admin/products/sync-amigo
     *
     * Manually trigger Amigo catalogue synchronisation from the Admin Console.
     * Preserves all existing selling prices and activation statuses.
     */
    public function syncAmigo(Request $request, AmigoCatalogueSyncService $syncService): JsonResponse
    {
        try {
            $summary = $syncService->syncAllNetworks();
        } catch (\Throwable $e) {
            return response()->json([
                'success' => false,
                'message' => 'Amigo catalogue sync failed: ' . $e->getMessage(),
            ], 502);
        }

        $actor = $request->user();
        if ($actor !== null) {
            AuditLog::create([
                'actor_id' => $actor->id,
                'action' => 'admin.products.amigo_synced',
                'entity_type' => 'vtu_product',
                'entity_id' => null,
                'old_values' => null,
                'new_values' => $summary['totals'] ?? [],
                'ip_address' => $request->ip(),
                'user_agent' => $this->truncateUserAgent($request->userAgent()),
            ]);
        }

        $totals = $summary['totals'];

        return response()->json([
            'success' => true,
            'message' => sprintf(
                'Amigo sync complete (%s): %d retrieved (%d created, %d updated).',
                $summary['environment'],
                $totals['retrieved'],
                $totals['created'],
                $totals['updated'],
            ),
            'data' => $summary,
        ]);
    }
}
