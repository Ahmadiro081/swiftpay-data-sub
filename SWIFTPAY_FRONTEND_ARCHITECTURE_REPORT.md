# SWIFTPAY DATA SUB — Frontend Technical Architecture Report

**Project Root:** `C:\xampp\htdocs\swiftpay-data-sub\frontend`  
**Audit Type:** Read-Only Technical Architecture & Design-System Audit  
**Scope:** Actual implementation as present in the SwiftPay frontend source tree  
**Brand Identity:** SWIFTPAY DATA SUB (`https://swiftpaydatasub.com.ng` / `https://api.swiftpaydatasub.com.ng`)

---

## 1. Executive Summary

The **SWIFTPAY DATA SUB** web frontend is a single-page application (SPA) built with **React 19**, **TypeScript 7 (`typescript-go`)**, **Vite 8 (Rolldown)**, **React Router v7**, and **Tailwind CSS v4**. It serves four distinct user surfaces from one codebase:

1. **Public Marketing Website** (`/`, `/about`, `/services`, `/pricing`, `/contact`, `/privacy-policy`)
2. **Authentication Suite** (`/login`, `/register`, `/forgot-password`, `/verify-email`, `/account-verification`)
3. **Customer & Reseller Self-Service Portals** (`/dashboard/*` and `/reseller/*`)
4. **Admin & Super Admin Control Panel** (`/admin/*`, including Super Admin–only routes for Staff, Platform Settings, and Security/Performance Monitoring)

The frontend is architected to operate in **two modes** controlled by `VITE_API_BASE_URL` and `VITE_APP_ENV`:
- **Production / Live API Mode:** Communicates with the Laravel REST API (`/api/v1/*`) using Bearer Sanctum tokens stored in `sessionStorage` (`swiftpay_web_sanctum_token`), idempotency headers (`Idempotency-Key`), and optional stateful Sanctum cookies.
- **Offline Demo Mode:** Falls back to rich local state seeded from `src/data/demoData.ts` and persisted in `localStorage` (`dds_demo_state_v1`), enabling previewing Customer, Reseller, and Admin workflows without a live backend.

The styling layer currently spans **two coexisting UI component layers**—the original `src/components/ui/primitives.tsx` (used across most legacy and admin screens) and a newer flat fintech design system in `src/design-system/` (`DESIGN_SYSTEM.md`) modeled after OPay/PalmPay/Paystack. Both share Tailwind CSS v4 utilities and a scoped `.portal-dark` dark mode for authenticated portals.

All read-only validation checks pass: `npx tsc --noEmit` exits `0` with zero TypeScript errors, and `npm run build` (`vite build`) bundles 2,415 modules cleanly in `4.93s`.

---

## 2. Technology Stack

| Layer | Technology / Library | Version (from `package.json`) | Notes / Usage |
|---|---|---|---|
| **Runtime / UI Framework** | React & React DOM | `^19.0.1` | SPA mounted with `createRoot` (`react-dom/client`) |
| **Language** | TypeScript | `^7.0.2` (`typescript-go`) | Strict bundler resolution, `jsx: "react-jsx"`, `noEmit: true` |
| **Build Tool / Dev Server** | Vite (Rolldown) + `@vitejs/plugin-react` | `^8.3.0` (`v8.4.2` installed) / `^6.1.1` | Port `3000`, host `0.0.0.0`, manual vendor chunk splitting |
| **CSS Framework** | Tailwind CSS + `@tailwindcss/vite` | `^4.3.3` | CSS-first `@import "tailwindcss";` + `@theme` tokens in `src/index.css` |
| **Class Utilities** | `class-variance-authority`, `clsx`, `tailwind-merge` | `^0.7.1`, `^2.1.1`, `^3.7.1` | `cn()` helper in `src/utils/cn.ts`, CVA button variants in `primitives.tsx` |
| **Routing** | `react-router-dom` | `^7.18.7` | `BrowserRouter`, nested `<Outlet />` layouts, `PortalRouteGuard` |
| **Icons** | `lucide-react` | `^0.546.0` | Outline icons (`strokeWidth={1.85}` in new design system) |
| **Charts / Analytics** | `recharts` | `^3.11.1` | `AreaChart`, `BarChart`, `PieChart`, `ResponsiveContainer` |
| **Animation** | `motion` (Framer Motion) + CSS keyframes | `^12.23.24` | Vendor-chunked (`motion-vendor`); CSS `@keyframes danmusa-logo-pop` for loader |
| **Forms & Validation** | `react-hook-form`, `@hookform/resolvers`, `zod` | `^7.92.0`, `^7.0.9`, `^4.6.7` | Shared Zod schemas re-exported from `../../shared/validation/schemas` |
| **Notifications / Toasts** | Custom `NotificationContext` + `services/notify.ts` (`sonner` also installed) | `sonner ^2.0.8` | Custom top-center pill notification banner (`services/notify.ts`) |
| **State Management** | React Context API (`AppStateContext`, `ThemeContext`, `LoadingContext`, `NotificationContext`) | Built-in React 19 | Single large `AppStateContext.tsx` (73.9 KB) manages auth, wallet, catalog, transactions |
| **API Communication** | Native `fetch` wrapper (`src/services/apiClient.ts`) | Browser Fetch API | 30s `AbortController` timeout, in-memory GET TTL cache, Bearer token injection |
| **Google OAuth** | Google Identity Services (GIS) (`src/services/googleIdentity.ts`) | External script (`accounts.google.com/gsi/client`) | Dynamically injected once on demand for OIDC ID token login |
| **Other Installed Deps** | `@google/genai ^2.4.0`, `express ^4.21.2`, `dotenv ^17.2.3`, `tsx ^4.21.0`, `autoprefixer ^10.4.21` | Template leftovers | Not imported by the SPA production bundle (`vite.config.ts` client build) |

### TypeScript Configuration (`frontend/tsconfig.json`)
- `target: "ES2022"`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `noEmit: true`, `skipLibCheck: true`, `isolatedModules: true`, `allowImportingTsExtensions: true`.
- Path aliases: `@/*` → `./*` and `zod` → `./node_modules/zod` (ensures shared monorepo code under `../shared/` resolves the frontend's Zod v4 instance).
- Excludes: `["dist", "apps/mobile"]`.
- **Notable:** `"strict"` is not explicitly enabled in `tsconfig.json`.

### Vite Configuration (`frontend/vite.config.ts`)
- Plugins: `react()`, `tailwindcss()`, plus custom `copy-unbundled-src-assets` build hook that copies `src/assets/` into `dist/src/assets/` after bundle emit.
- Aliases: `zod` → `node_modules/zod/index.js`, `@` → frontend root.
- Manual chunking (`build.rollupOptions.output.manualChunks`):
  - `react-vendor`: `react`, `react-dom`, `react-router-dom`
  - `motion-vendor`: `motion`
  - `charts-vendor`: `recharts`
  - `icons-vendor`: `lucide-react`
- Dev server: `host: '0.0.0.0'`, `port: 3000`, `allowedHosts: true`, HMR disabled only when `DISABLE_HMR === 'true'`.

---

## 3. Complete Directory Tree

Excluding `node_modules/` and `dist/`:

```text
frontend/
├── .env.example                                   # SwiftPay environment template (VITE_* vars)
├── .gitignore                                     # Local frontend ignores (dist, node_modules, .env*)
├── DESIGN_SYSTEM.md                               # Phase 1 fintech design system specification
├── README.md                                      # Basic frontend readme
├── index.html                                     # SPA HTML entry point, SEO, JSON-LD, Google Fonts
├── metadata.json                                  # App name & description metadata
├── package.json                                   # Dependencies & npm scripts (dev, build, preview, lint, clean)
├── package-lock.json                              # Locked npm dependency tree
├── tsconfig.json                                  # TypeScript compiler configuration
├── vite.config.ts                                 # Vite + Tailwind v4 + Rollup manualChunks config
├── public/                                        # Static files served verbatim at site root
│   ├── .htaccess                                  # Apache SPA rewrite rules (Truehost/cPanel)
│   ├── _redirects                                 # SPA fallback redirect (`/* /index.html 200`)
│   ├── robots.txt                                 # Crawler rules & sitemap URL
│   ├── sitemap.xml                                # Public route sitemap (6 URLs)
│   ├── manifest.webmanifest                       # PWA web app manifest (SWIFTPAY DATA SUB)
│   ├── favicon.ico                                # Multi-size favicon (16/32/48px)
│   ├── favicon.png                                # 64×64 PNG favicon
│   ├── apple-touch-icon.png                       # 180×180 Apple touch icon
│   ├── icons/                                     # PWA icons
│   │   ├── icon-192.png                           # 192×192 PWA icon
│   │   └── icon-512.png                           # 512×512 PWA icon
│   ├── assets/aistudio/                           # Legacy static PNG assets (4 files)
│   │   ├── image_4c4a7a7a.png
│   │   ├── image_8b36e46f.png
│   │   ├── image_d4630682.png
│   │   └── image_dbab0083.png
│   └── images/                                    # Brand logos, avatars, marketing photography
│       ├── swiftpay-logo-horizontal.png           # Official horizontal SwiftPay logo (1200×381)
│       ├── swiftpay-logo-icon.png                 # Official square SwiftPay "S" emblem (512×512)
│       ├── swiftpay-logo-icon-transparent.png     # Transparent square SwiftPay emblem (512×512)
│       ├── swiftpay-email-logo.png                # Email-safe SwiftPay logo (128×128)
│       ├── swiftpay-og-image.png                  # Open Graph / Twitter social card (1200×630)
│       ├── avatar-female.png                      # Default female user avatar
│       ├── avatar-male.png                        # Default male user avatar
│       ├── hero-hausa-woman.jpg                   # Homepage hero photography
│       ├── login-hausa-woman.jpg                  # Auth page photography
│       ├── reseller-hausa-partner.jpg             # Homepage reseller section photography
│       ├── about-arewa-illustration.jpg           # About page illustration
│       └── danmusa-logo-* (8 unreferenced files)  # Legacy DANMUSA logos (unreferenced in code)
└── src/                                           # Application TypeScript/React source code
    ├── main.tsx                                   # React 19 DOM entry point
    ├── App.tsx                                    # Router, lazyWithRetry, guards, provider tree
    ├── index.css                                  # Tailwind v4 @theme, base styles, .portal-dark, print
    ├── assets/images/                             # High-res marketing images copied to dist/src/assets/
    │   ├── about_katsina_fintech_1795546040440.jpg
    │   ├── hero_digital_connectivity_1795546040610.jpg
    │   ├── hero_nigerian_lifestyle_1797134688303.jpg
    │   └── reseller_partner_network_1795546042154.jpg
    ├── components/
    │   ├── charts/
    │   │   └── AnalyticsCharts.tsx                # Recharts wrappers (Customer, Revenue, Admin charts)
    │   ├── common/
    │   │   ├── AppErrorBoundary.tsx               # Error boundary + chunk-load auto-recovery
    │   │   ├── BrandAndNetwork.tsx                # BrandLogo, DanmusaWelcomeLoader, Network badges, Receipt modal
    │   │   ├── PinAuthorizeModal.tsx              # 4-digit payment PIN authorization modal
    │   │   ├── RouteSeo.tsx                       # Dynamic per-route meta, canonical, OG, Twitter tags
    │   │   └── SavedBeneficiariesBar.tsx          # Quick-select saved phone/meter/smartcard beneficiaries
    │   ├── layout/
    │   │   ├── PublicLayout.tsx                   # Public sticky header, mobile drawer, navy footer
    │   │   └── PortalLayout.tsx                   # Authenticated sidebar, top bar, bottom nav, idle logout
    │   └── ui/
    │       └── primitives.tsx                     # Primary UI primitives (Button, Input, Modal, SurfaceCard, etc.)
    ├── contexts/
    │   ├── AppStateContext.tsx                    # Global auth, session restore, wallet, catalog, transactions
    │   ├── LoadingContext.tsx                     # Global full-screen welcome/loading overlay state
    │   ├── NotificationContext.tsx                # Global top-center pill notification renderer
    │   └── ThemeContext.tsx                       # Scoped portal light/dark mode + CompactThemeToggle
    ├── data/
    │   └── demoData.ts                            # Offline demo users, plans, transactions, FAQs, settings
    ├── design-system/
    │   ├── index.ts                               # Barrel export for tokens and components
    │   ├── tokens.ts                              # DS_COLORS, DS_RADIUS, DS_ICON_STROKE, money formatters
    │   └── components.tsx                         # Flat fintech UI kit (AppHeader, BottomNav, Card, Button, etc.)
    ├── pages/
    │   ├── public/
    │   │   ├── HomePage.tsx                       # Marketing landing page
    │   │   └── PublicSubPages.tsx                 # About, Services, Pricing, Contact, PrivacyPolicy
    │   ├── auth/
    │   │   └── AuthPages.tsx                      # Login, Register, ForgotPassword, VerifyEmail, AccountVerification
    │   ├── customer/
    │   │   ├── CustomerOverviewPage.tsx           # Customer dashboard overview
    │   │   ├── BuyDataPage.tsx                    # Mobile data bundle purchase flow
    │   │   ├── BuyAirtimePage.tsx                 # Airtime VTU purchase flow
    │   │   ├── PayBillsPage.tsx                   # Electricity, Cable TV, Education PINs (3-tab page)
    │   │   ├── WalletAndTransactionsPages.tsx     # WalletPage (funding/DVA/Paystack) + TransactionsPage
    │   │   ├── NotificationsPage.tsx              # Customer/Reseller notification inbox
    │   │   └── ReferralsSupportProfilePages.tsx   # ReferralsPage, SupportPage, ProfilePage, SettingsPage
    │   ├── reseller/
    │   │   └── ResellerPages.tsx                  # Reseller Overview, Quick Vend, Customers, Commissions, Pricing, API Docs
    │   └── admin/
    │       ├── AdminCorePages.tsx                 # Overview, Users, Transactions, Wallet Mgmt, Deposits/Withdrawals
    │       ├── AdminOperationsPages.tsx           # Data Plans/Pricing, Providers, Referrals, Tickets, Reports, Audit Logs, Staff, Platform Settings
    │       ├── AdminNotificationsPage.tsx         # Admin broadcast/email/popup notification composer
    │       └── AdminSecurityMonitoringPage.tsx    # Super Admin security events, IP blocks, sessions, performance
    ├── services/
    │   ├── apiClient.ts                           # Laravel HTTP client, Sanctum token storage, GET TTL cache
    │   ├── googleIdentity.ts                      # Google Identity Services (GIS) dynamic script loader
    │   └── notify.ts                              # Pub/sub toast notification emitter
    ├── types/
    │   └── index.ts                               # Re-exports shared contracts (`../../../shared/types/contracts`)
    └── utils/
        ├── cn.ts                                  # `clsx` + `tailwind-merge` class combiner
        ├── formatters.ts                          # Naira/kobo formatting, date formatting, HTML/PNG receipt & CSV export
        └── validation.ts                          # Re-exports shared Zod schemas (`../../../shared/validation/schemas`)
```

**Note on Missing Conventional Directories:** There is no dedicated `src/hooks/` directory (custom hooks live inside their respective `contexts/` files: `useAppState`, `useDashboardTheme`, `useGlobalLoading`) and no dedicated `src/styles/` directory (all CSS resides in `src/index.css`). Shared monorepo contracts, API route maps, notification specs, and Zod schemas live outside `frontend/` in `../shared/`.

---

## 4. HTML Entry-Point Architecture

**File:** [`frontend/index.html`](file:///c:/xampp/htdocs/swiftpay-data-sub/frontend/index.html)

- **Document & Viewport:** `<!doctype html>`, `<html lang="en">`, UTF-8 charset, `width=device-width, initial-scale=1.0`.
- **Mounting Element & Boot Sequence:**
  - `<div id="root"></div>` followed by `<script type="module" src="/src/main.tsx"></script>`.
  - `src/main.tsx` imports `./index.css` and calls `createRoot(document.getElementById('root')!).render(<App />)`.
  - `body` carries base Tailwind classes: `bg-[#F8FAFC] text-[#101D35] antialiased selection:bg-[#2474E8]/15 selection:text-[#101D35]`.
- **Favicons & PWA Manifest:**
  - `/favicon.ico` (`sizes="any"`), `/favicon.png`, `/apple-touch-icon.png`, and `/manifest.webmanifest`.
- **SEO, Open Graph & Structured Data:**
  - Default `<title>`: `SWIFTPAY DATA SUB — Fast, Secure & Reliable Digital Services`.
  - Meta `description`, `robots="index, follow"`, and `<link rel="canonical" href="https://swiftpaydatasub.com.ng/" />`.
  - Open Graph (`og:site_name`, `og:title`, `og:description`, `og:type="website"`, `og:url`, `og:image="https://swiftpaydatasub.com.ng/images/swiftpay-og-image.png"`) and Twitter Card (`summary_large_image`).
  - Inline `<script type="application/ld+json">` schema.org `@graph` defining `Organization`, `WebSite`, and `Service` entities for `https://swiftpaydatasub.com.ng/`.
  - **Runtime SEO Sync:** `src/components/common/RouteSeo.tsx` dynamically updates `document.title`, `meta[name="description"]`, `meta[name="robots"]` (`noindex, nofollow` on private portals/auth), `canonical`, OG, and Twitter tags on every client-side route transition.
- **Fonts:** Preconnects to `https://fonts.googleapis.com` and `https://fonts.gstatic.com`, loading `IBM Plex Mono` (400/500/600), `Inter` (400/500/600/700), and `Plus Jakarta Sans` (600/700/800) with `display=swap`.
- **External Scripts:** No blocking external scripts in `index.html`. Google Identity Services (`https://accounts.google.com/gsi/client`) is loaded asynchronously and lazily only when needed by `src/services/googleIdentity.ts`.

---

## 5. Complete Page & Route Inventory

All routes are defined in [`frontend/src/App.tsx`](file:///c:/xampp/htdocs/swiftpay-data-sub/frontend/src/App.tsx). Except for `PublicLayout` and `AuthPages` (eagerly loaded), all page modules are code-split via `lazyWithRetry()` (which performs a one-shot reload if a stale chunk fails to load after a deployment).

### A. Public Marketing Website (`<PublicLayout />`, No Auth Required)

| Route | Component | Source File | Purpose & Key Functionality |
|---|---|---|---|
| `/` | `HomePage` | `src/pages/public/HomePage.tsx` | Marketing hero, supported networks (MTN, Airtel, Glo, 9mobile), services grid, reseller CTA, FAQ accordion, testimonials |
| `/services` | `ServicesPage` | `src/pages/public/PublicSubPages.tsx` | Detailed breakdown of Data, Airtime, Electricity, Cable TV, and Exam PINs |
| `/pricing` | `PricingPage` | `src/pages/public/PublicSubPages.tsx` | Live/demo customer vs. reseller pricing matrix with network & category filters |
| `/about` | `AboutPage` | `src/pages/public/PublicSubPages.tsx` | Platform overview, reliability pillars, operational story |
| `/contact` | `ContactPage` | `src/pages/public/PublicSubPages.tsx` | Support channels (email, WhatsApp) and contact enquiry form (`POST /api/v1/contact`) |
| `/privacy-policy` | `PrivacyPolicyPage` | `src/pages/public/PublicSubPages.tsx` | Data handling, wallet security, third-party processors, account deletion policy |

### B. Authentication Suite (Standalone Layout, No Auth Required)

| Route | Component | Source File | Purpose & Key Functionality |
|---|---|---|---|
| `/login` | `LoginPage` | `src/pages/auth/AuthPages.tsx` | Email/phone + password login, Google Sign-In (GIS), idle-resume redirect (`?reason=idle`), demo persona quick-login when API is unconfigured |
| `/register` | `RegisterPage` | `src/pages/auth/AuthPages.tsx` | New customer registration with Zod validation, referral code capture, Google Sign-Up |
| `/forgot-password` | `ForgotPasswordPage` | `src/pages/auth/AuthPages.tsx` | Password reset request and token-based password reset form |
| `/verify-email` | `VerifyEmailPage` | `src/pages/auth/AuthPages.tsx` | Email verification link/OTP handler |
| `/account-verification` | `AccountVerificationPage` | `src/pages/auth/AuthPages.tsx` | Post-registration OTP/account verification flow |

### C. Customer Portal (`/dashboard/*`, Requires `role === 'customer'`)

| Route | Component | Source File | Purpose & Key Functionality |
|---|---|---|---|
| `/dashboard` | `CustomerOverviewPage` | `src/pages/customer/CustomerOverviewPage.tsx` | Wallet balance hero, quick actions (Data, Airtime, Bills, Fund), spending chart, recent transactions |
| `/dashboard/buy-data` | `BuyDataPage` | `src/pages/customer/BuyDataPage.tsx` | Network selector, plan categories (SME/Corporate/Gifting), saved beneficiaries, PIN authorization (`PinAuthorizeModal`), instant receipt |
| `/dashboard/buy-airtime` | `BuyAirtimePage` | `src/pages/customer/BuyAirtimePage.tsx` | Network selector, quick amounts, phone validation, PIN authorization, receipt modal |
| `/dashboard/pay-bills` | `PayBillsPage` | `src/pages/customer/PayBillsPage.tsx` | **3-in-1 utility flow:** Electricity (DisCo meter validation + prepaid/postpaid purchase), Cable TV (DStv/GOtv/Startimes smartcard validation + bouquet), and Education PINs (WAEC/NECO/JAMB/NABTEB) |
| `/dashboard/wallet` | `WalletPage` | `src/pages/customer/WalletAndTransactionsPages.tsx` | Dedicated Virtual Account (Monnify/Paystack DVA) display with copy, Paystack card/bank checkout initialization & verification |
| `/dashboard/transactions` | `TransactionsPage` (`scope="user"`) | `src/pages/customer/WalletAndTransactionsPages.tsx` | Filterable/searchable transaction history, receipt modal (print/HTML/PNG share), CSV export |
| `/dashboard/referrals` | `ReferralsPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Referral code, share link, referral earnings and invited users list |
| `/dashboard/notifications` | `NotificationsPage` | `src/pages/customer/NotificationsPage.tsx` | In-app notification inbox, read/unread state, mark-all-read |
| `/dashboard/support` | `SupportPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Create/view support tickets and inline WhatsApp support links |
| `/dashboard/profile` | `ProfilePage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | View/update user profile details and avatar |
| `/dashboard/settings` | `SettingsPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Change password, create/change 4-digit Transaction PIN, theme preference |

### D. Reseller Portal (`/reseller/*`, Requires `role === 'reseller'`)

| Route | Component | Source File | Purpose & Key Functionality |
|---|---|---|---|
| `/reseller` | `ResellerOverviewPage` | `src/pages/reseller/ResellerPages.tsx` | Wholesale wallet balance, reseller tier, volume/margin KPIs, recent activity |
| `/reseller/buy-services` | `ResellerBuyServicesPage` | `src/pages/reseller/ResellerPages.tsx` | Consolidated wholesale quick-vend interface |
| `/reseller/buy-data` | `BuyDataPage` | `src/pages/customer/BuyDataPage.tsx` | Reused purchase page applying reseller wholesale pricing |
| `/reseller/buy-airtime` | `BuyAirtimePage` | `src/pages/customer/BuyAirtimePage.tsx` | Reused airtime purchase page with reseller discounts |
| `/reseller/pay-bills` | `PayBillsPage` | `src/pages/customer/PayBillsPage.tsx` | Reused Electricity, Cable TV & Education PIN purchase flow |
| `/reseller/wallet` | `WalletPage` | `src/pages/customer/WalletAndTransactionsPages.tsx` | Reused wallet funding & DVA page |
| `/reseller/transactions` | `TransactionsPage` (`scope="reseller"`) | `src/pages/customer/WalletAndTransactionsPages.tsx` | Reseller-scoped transaction ledger & exports |
| `/reseller/customers` | `ResellerCustomersPage` | `src/pages/reseller/ResellerPages.tsx` | Reseller's downstream customer directory |
| `/reseller/referrals` | `ReferralsPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Reused referral dashboard |
| `/reseller/notifications` | `NotificationsPage` | `src/pages/customer/NotificationsPage.tsx` | Reused notification inbox |
| `/reseller/commissions` | `ResellerCommissionsPage` | `src/pages/reseller/ResellerPages.tsx` | Commission history and earnings summary |
| `/reseller/pricing` | `ResellerPricingPage` | `src/pages/reseller/ResellerPages.tsx` | Wholesale vs. retail margin table |
| `/reseller/api-docs` | `ResellerApiDocsPage` | `src/pages/reseller/ResellerPages.tsx` | Reseller API endpoint documentation |
| `/reseller/support` | `SupportPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Reused support ticket page |
| `/reseller/settings` | `SettingsPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Reused account & PIN settings page |

### E. Admin & Super Admin Control Panel (`/admin/*`, Requires `admin` or `super_admin`)

| Route | Component | Source File | Access Level | Purpose & Key Functionality |
|---|---|---|---|---|
| `/admin` | `AdminOverviewPage` | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Platform KPIs, revenue/volume charts, provider health, quick alerts |
| `/admin/customers` | `AdminUsersPage` (`roleFilter="customer"`) | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Customer directory, search, status/suspension management |
| `/admin/resellers` | `AdminUsersPage` (`roleFilter="reseller"`) | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Reseller directory, tier upgrades, account controls |
| `/admin/transactions` | `AdminTransactionsPage` | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Global transaction monitoring, filtering, manual requery/refund |
| `/admin/wallet-management` | `AdminWalletManagementPage` | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Searchable user picker, manual wallet credit/debit with audit reason |
| `/admin/deposits` | `AdminDepositsWithdrawalsPage` (`mode="deposits"`) | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Deposit queue review, verification, approval |
| `/admin/withdrawals` | `AdminDepositsWithdrawalsPage` (`mode="withdrawals"`) | `src/pages/admin/AdminCorePages.tsx` | Admin / Super Admin | Withdrawal requests queue |
| `/admin/data-plans` | `AdminDataPlansPricingPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Data plan catalog, active toggles, provider cost comparison |
| `/admin/pricing-management` | `AdminDataPlansPricingPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Customer & reseller selling-price margin management |
| `/admin/service-providers` | `AdminServiceProvidersPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Active VTU/DataSnap/Amigo/VTU.ng provider switching, live balance & catalog sync |
| `/admin/referral-management` | `AdminReferralManagementPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Referral program overview and payout monitoring |
| `/admin/support-tickets` | `AdminSupportTicketsPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Ticket queue, replies, status resolution |
| `/admin/notifications` | `AdminNotificationsPage` | `src/pages/admin/AdminNotificationsPage.tsx` | Admin / Super Admin | Broadcast notifications, branded email preview, popup notices, app update prompts |
| `/admin/reports` | `AdminReportsPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Financial summary charts, revenue breakdowns, CSV exports |
| `/admin/audit-logs` | `AdminAuditLogsPage` | `src/pages/admin/AdminOperationsPages.tsx` | Admin / Super Admin | Immutable admin action audit log viewer |
| `/admin/settings` | `SettingsPage` | `src/pages/customer/ReferralsSupportProfilePages.tsx` | Admin / Super Admin | Admin personal account & PIN settings |
| `/admin/staff-management` | `AdminStaffManagementPage` | `src/pages/admin/AdminOperationsPages.tsx` | **Super Admin only** | Role promotion/demotion (`customer` / `reseller` / `admin` / `super_admin`) |
| `/admin/platform-settings` | `AdminPlatformSettingsPage` | `src/pages/admin/AdminOperationsPages.tsx` | **Super Admin only** | Maintenance mode toggle, support email, first-deposit bonus, Android update URL |
| `/admin/security-monitoring` | `AdminSecurityMonitoringPage` | `src/pages/admin/AdminSecurityMonitoringPage.tsx` | **Super Admin only** | Security events feed, blocked IP management, active sessions revocation, performance metrics |

**Fallback Route:** `<Route path="*" element={<Navigate to="/" replace />} />` redirects any unmatched path to `/`.

---

## 6. Component Architecture

### Layout Shells
- **`PublicLayout`** (`src/components/layout/PublicLayout.tsx`): Sticky `h-16` white header (`max-w-7xl`), horizontal nav links (`lg:flex`), auth CTA buttons (or "Open Dashboard" when signed in), collapsible mobile drawer, `<Outlet />` main content, and 4-column navy (`#0B1F4A`) footer.
- **`PortalLayout`** (`src/components/layout/PortalLayout.tsx`): Persistent `w-64` desktop sidebar (`hidden lg:block sticky top-0 h-screen`), slide-over `w-72` mobile drawer, sticky `h-14` top header with breadcrumbs, `CompactThemeToggle`, notification popover, maintenance-mode banner, 15-minute inactivity auto-logout timer, optional gender-completion prompt, dismissible broadcast popup notice modal, and fixed 5-column mobile bottom navigation bar (`lg:hidden fixed bottom-0`).

### Reusable UI Libraries (Two Coexisting Layers)
1. **Primary UI Primitives (`src/components/ui/primitives.tsx`):**
   - `Button` (CVA variants: `primary`, `violet`, `navy`, `secondary`, `soft`, `ghost`, `danger`, `success`; sizes: `sm`, `md`, `lg`, `icon`; built-in `isLoading` spinner).
   - `Input`, `Select`, `Textarea`, `FieldLabel`, `FieldError` (`h-10`, `rounded-xl`).
   - `SurfaceCard`, `GradientHeroCard`, `StatCard`, `PageHeader`, `StatusLabel`, `Badge`, `Modal`, `EmptyState`, `Skeleton`, `Spinner`, `InlineLoading`, `DataTable` / table wrappers.
2. **Phase 1 Flat Fintech Design System (`src/design-system/components.tsx`):**
   - `AppHeader`, `BottomNav`, `Card` (`rounded-[16px]`), `Button` (`h-12`, `rounded-[12px]`, variants: `primary`, `secondary`, `danger`), `Input` (`h-12` with left/right adornments), `SearchInput`, `Select`, `MoneyText` (`tabular-nums`), `StatCard`, `EmptyState`, `Badge`, `ConfirmModal`, `TransactionRow`, `WalletBalanceCard` (flat `#0B1F4A`), `AccountDetailsCard` (DVA card with copy action), and `Toast` re-export.

### Shared Domain & Utility Components (`src/components/common/` & `charts/`)
- **`BrandLogo` & `DanmusaWelcomeLoader`** (`BrandAndNetwork.tsx`): Brand icon (`swiftpay-logo-icon.png`) + `SWIFTPAY DATA SUB` wordmark; full-screen/overlay pulsing loader; `NETWORK_META` badges (MTN, Airtel, Glo, 9mobile); and transaction receipt modal with print/download/share actions.
- **`PinAuthorizeModal`** (`PinAuthorizeModal.tsx`): Amount-first 4-box numeric PIN authorization dialog (`max-w-xs`) backed by a single hidden numeric input.
- **`SavedBeneficiariesBar`** (`SavedBeneficiariesBar.tsx`): One-tap saved phone numbers, meter numbers, and smartcards persisted via API or `localStorage` (`swiftpay_demo_beneficiaries_v1`).
- **`AnalyticsCharts`** (`charts/AnalyticsCharts.tsx`): Recharts `CustomerSpendingChart`, `RevenueVolumeChart`, and admin distribution charts wrapped in `ResponsiveContainer`.
- **`AppErrorBoundary`** (`AppErrorBoundary.tsx`): React error boundary with automatic chunk-reload recovery (`swiftpay_chunk_reload_path`) and branded fallback UI.
- **`RouteSeo`** (`RouteSeo.tsx`): Synchronizes `<title>`, canonical URL, robots directives, OG, and Twitter meta tags per route.

---

## 7. CSS Architecture

- **Single Entry Stylesheet:** [`frontend/src/index.css`](file:///c:/xampp/htdocs/swiftpay-data-sub/frontend/src/index.css) (182 lines) using Tailwind CSS v4 (`@import "tailwindcss";` and `@theme { ... }`). No CSS Modules, Sass/SCSS, or CSS-in-JS libraries are used.
- **Global Base Rules (`@layer base`):**
  - `html`: `font-family: var(--font-sans)`, `scroll-behavior: smooth`, `color: #101D35`, `background-color: #F8FAFC`, font smoothing (`antialiased`).
  - `body`: `font-size: 14px`, `line-height: 1.5`.
  - `h1–h6`: `font-family: var(--font-display)`, `color: #101D35`, `letter-spacing: -0.015em`.
  - `.tabular-nums`: `font-variant-numeric: tabular-nums`.
- **Global Utility Classes:**
  - `.text-balance-heading` (`text-wrap: balance`)
  - `.fintech-grid-bg` (40×40px subtle architectural grid)
  - `.fintech-card` (`#FFFFFF`, `1px solid #E2E8F0`, `border-radius: 16px`, soft dual-layer shadow)
  - `@keyframes danmusa-logo-pop` & `.danmusa-logo-pop` (`1.35s ease-in-out infinite` scale/opacity pulse for the welcome loader)
- **Scoped Portal Dark Mode (`.portal-dark`):**
  - Applied exclusively on `PortalLayout`'s root wrapper when `ThemeContext` is in `'dark'` mode (`localStorage` key `swiftpay_dashboard_theme`). Public marketing pages remain light-mode only.
  - Overrides backgrounds (`#0B1120` canvas, `#131C31` cards/navs, `rgba(15,23,42,0.94)` header), borders (`#1E2B45`), headings/text (`#F8FAFC` / `#94A3B8`), form controls, and table row hover states (`rgba(22,119,255,0.08)`).
- **Accessibility & Print Media Queries:**
  - `@media (prefers-reduced-motion: reduce)` disables animations/transitions and smooth scrolling globally.
  - `@media print` hides everything except `.printable-receipt` for clean transaction receipt printing.

---

## 8. Full Design-System Documentation

### A. Color Tokens (`src/index.css` `@theme` vs `src/design-system/tokens.ts`)

| Role | `@theme` CSS Variable (`index.css`) | `DS_COLORS` (`tokens.ts`) | Hex Value | Usage |
|---|---|---|---|---|
| **Primary Brand Blue** | `--color-royal` / `--color-bright-blue` | `primary` | `#2474E8` / `#2563EB` | Primary CTAs, active links, focus rings |
| **Primary Hover** | `--color-royal-dark` | `primaryHover` | `#1B5FD1` / `#1D4ED8` | Primary button hover |
| **Primary Soft Tint** | `--color-sky-soft` | `primarySoft` | `#EAF2FF` / `#EFF6FF` | Active nav pills, soft badges, icon backgrounds |
| **Deep Navy** | `--color-navy` / `--color-navy-light` | `navy` | `#101D35` / `#0B1F4A` | Public footer, flat wallet cards, dark sidebar, primary headings |
| **Page Canvas** | `--color-canvas` | `background` | `#F8FAFC` | Default page/portal background |
| **Card Surface** | *(utility `bg-white`)* | `card` | `#FFFFFF` | Cards, modals, inputs |
| **Primary Text** | `--color-ink` | `text` | `#101D35` / `#111827` | Headings and primary copy |
| **Muted Text** | `--color-muted` | `muted` | `#64748B` / `#6B7280` | Labels, timestamps, helper text |
| **Borders** | `--color-border-soft` | `border` / `inputBorder` | `#E2E8F0` / `#E5E7EB` / `#D1D5DB` | Card borders, dividers, form controls |
| **Success** | *(Tailwind / primitives)* | `success` / `successSoft` | `#16A34A` / `#DCFCE7` | Successful transactions, credits |
| **Warning / Pending** | `--color-gold-brand` | `warning` / `warningSoft` | `#D97706` / `#EA580C` / `#FFEDD5` | Pending status, maintenance banner |
| **Danger / Error** | `--color-danger` | `danger` / `dangerSoft` | `#EF4444` / `#DC2626` / `#FEE2E2` | Failed transactions, debits, validation errors |
| **Cyan / Teal Accent** | `--color-cyan-brand` / `--color-teal-brand` | *(deprecated in DS v1)* | `#0891B2` / `#14B8A6` | Legacy charts and status icons |
| **Portal Dark Surface** | *(`.portal-dark`)* | — | `#0B1120` / `#131C31` / `#1E2B45` | Dark mode canvas, cards, borders |

### B. Typography
- **Display Font (`--font-display`):** `"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif` (600, 700, 800; tight tracking `-0.015em`).
- **Body Font (`--font-sans`):** `"Inter", ui-sans-serif, system-ui, sans-serif` (400, 500, 600, 700; base `14px`, line-height `1.5`).
- **Monospace Font (`--font-mono`):** `"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace` (used for references/timestamps; `DESIGN_SYSTEM.md` specifies `font-sans tabular-nums` for Naira amounts).
- **Hierarchy:** Page headings `text-lg sm:text-xl` (`18px–20px`) or `text-2xl` (`24px`); header titles `16px` semibold; labels `13px`–`14px`; inputs `14px`–`15px`; badges/micro-labels `11px`–`12px`.

### C. Spacing, Radius & Elevation
- **Radii:** Cards & modals `rounded-2xl` / `rounded-[16px]`; buttons & inputs `rounded-xl` / `rounded-[12px]`; badges/nav pills `rounded-[8px]` or `rounded-full`.
- **Control Heights:** `h-10` (40px) in `primitives.tsx`; `h-12` (48px) touch-friendly height in `src/design-system/components.tsx`.
- **Elevation:** Flat `1px` borders in `src/design-system`; subtle soft shadows (`0 1px 3px rgba(16,29,53,0.04), 0 8px 24px rgba(16,29,53,0.04)`) in `primitives.tsx` / `.fintech-card`.

### D. Layout Dimensions
- **Public Header:** `h-16` (64px), container `max-w-7xl mx-auto px-4 sm:px-6 lg:px-8`.
- **Portal Desktop Sidebar:** `w-64` (256px) sticky full-height (`h-screen`).
- **Portal Mobile Drawer:** `w-72 max-w-[85vw]`.
- **Portal Top Bar:** `h-14` (56px) sticky.
- **Portal Mobile Bottom Nav:** `min-h-14` (56px) + `env(safe-area-inset-bottom)`, 5-column CSS grid.
- **Portal Main Content:** `max-w-[1440px] mx-auto p-3 sm:p-5 lg:p-6 pb-24 lg:pb-20`.

---

## 9. Responsive Design Documentation

Standard Tailwind CSS v4 mobile-first breakpoints are used (`sm: 640px`, `md: 768px`, `lg: 1024px`, `xl: 1280px`):

- **Mobile (`< 640px`):**
  - Public site collapses nav links & CTAs into a toggleable mobile menu drawer.
  - Portals hide the desktop sidebar, show a hamburger/back trigger in the `56px` top bar, pad main content with `pb-24` to clear the fixed 5-tab `BottomNav`, and stack cards/forms in single-column layouts.
- **Tablet (`640px – 1023px`):**
  - Public footer expands to 2 columns (`sm:grid-cols-2`); portal content increases padding (`sm:p-5`); breadcrumb portal label (`hidden sm:inline`) and Support shortcut appear in the top bar; mobile drawer & bottom nav remain active until `lg`.
- **Desktop (`>= 1024px`):**
  - Public header displays full horizontal navigation + Sign In / Create Account buttons; footer expands to 4 columns (`lg:grid-cols-4`).
  - Portals switch from bottom nav + drawer (`lg:hidden`) to the persistent `w-64` left sidebar (`hidden lg:block`) with `lg:p-6` content padding up to `max-w-[1440px]`.

---

## 10. Branding & Asset Inventory

### Active SwiftPay Brand & PWA Assets
| File | Location | Format / Size | Usage |
|---|---|---|---|
| `swiftpay-logo-icon.png` | `public/images/` | PNG, 512×512 | `BrandLogo`, `DanmusaWelcomeLoader`, JSON-LD logo, PNG receipt canvas |
| `swiftpay-logo-horizontal.png` | `public/images/` | PNG, 1200×381 | Official transparent horizontal logo asset |
| `swiftpay-logo-icon-transparent.png` | `public/images/` | PNG, 512×512 | Transparent square "S" emblem variant |
| `swiftpay-email-logo.png` | `public/images/` | PNG, 128×128 | Admin email preview (`AdminNotificationsPage.tsx`) & backend email header URL |
| `swiftpay-og-image.png` | `public/images/` | PNG, 1200×630 | `og:image` & `twitter:image` (`index.html`, `RouteSeo.tsx`) |
| `favicon.ico`, `favicon.png`, `apple-touch-icon.png` | `public/` | ICO / PNG (64, 180) | Browser tab & iOS home-screen icons |
| `icon-192.png`, `icon-512.png`, `manifest.webmanifest` | `public/icons/`, `public/` | PNG / JSON | PWA install metadata and icons |

### Marketing Photography & Avatars
- `public/images/`: `hero-hausa-woman.jpg`, `login-hausa-woman.jpg`, `reseller-hausa-partner.jpg`, `about-arewa-illustration.jpg`, `avatar-female.png`, `avatar-male.png`.
- `src/assets/images/` (copied to `dist/src/assets/images/` by Vite plugin): `hero_digital_connectivity_*.jpg`, `hero_nigerian_lifestyle_*.jpg`, `about_katsina_fintech_*.jpg`, `reseller_partner_network_*.jpg`.
- `public/assets/aistudio/`: 4 legacy PNG files (`image_*.png`).

### Remaining DANMUSA References (Distinguished by Category)
- **Zero public-facing DANMUSA text, URLs, or rendered logo images remain.**
- **Legitimate Internal Technical Identifiers (non-visible):**
  - `DanmusaWelcomeLoader` React component name (`BrandAndNetwork.tsx`, `App.tsx`)
  - `.danmusa-logo-pop` / `@keyframes danmusa-logo-pop` CSS animation class (`index.css`, `BrandAndNetwork.tsx`)
  - `DEMO_STORAGE_KEYS` (`dds_demo_state_v1`, `dds_demo_session_user_id_v1`) in `apiClient.ts`
- **Legacy Unreferenced Asset Files (safe for future cleanup):**
  - 8 unused files in `public/images/danmusa-logo-*` (`.png` / `.svg`) are no longer referenced anywhere in source code.

---

## 11. API Integration Architecture

**Core Client:** [`frontend/src/services/apiClient.ts`](file:///c:/xampp/htdocs/swiftpay-data-sub/frontend/src/services/apiClient.ts)  
**Canonical Route Map:** Imported from `../shared/constants/api.ts` (`LARAVEL_API_ROUTES`, `HTTP_IDEMPOTENCY_HEADER = 'Idempotency-Key'`).

- **Configuration (`import.meta.env`):**
  - `VITE_API_BASE_URL` (production default in `.env.example`: `https://api.swiftpaydatasub.com.ng`)
  - `VITE_APP_ENV` (`demo` | `production`)
  - `VITE_LARAVEL_SANCTUM_STATEFUL` (`true` sends `credentials: 'include'`; otherwise `'same-origin'`)
  - `VITE_PAYSTACK_PUBLIC_KEY`, `VITE_GOOGLE_CLIENT_ID`
- **Request Pipeline (`apiRequest<T>`):**
  - Automatically attaches `Accept: application/json`, `Content-Type: application/json` (omitted for `FormData`), `X-Requested-With: XMLHttpRequest`, `Authorization: Bearer <token>`, and optional `Idempotency-Key`.
  - **Timeout:** Default 30-second `AbortController` timeout with clean user-facing timeout message.
  - **Error Normalization:** Parses Laravel validation `errors` (extracting first field message), `message`, `reason`, `data`, and `statusCode`.
  - **In-Memory GET Cache:** Optional `cacheTtlMs` per request stored in `webGetCache` (`Map`), keyed by token suffix + endpoint, invalidated on mutations via `invalidateWebApiCache(prefix)` and cleared on logout.
- **API Domains Consumed (via `AppStateContext` & page modules):**
  - **Auth:** `/api/v1/auth/login`, `/register`, `/google`, `/logout`, `/me`, `/forgot-password`, `/reset-password`, `/verify-email`, OTP & PIN endpoints.
  - **Wallet & Payments:** `/api/v1/wallet/*`, Paystack deposit initialization/verification, Monnify/Paystack Dedicated Virtual Account lookup/creation.
  - **VTU & Bills:** `/api/v1/vtu/products`, `/vtu/orders/data`, `/vtu/orders/airtime`, `/electricity/*`, `/cable-tv/*`, `/education-pins/*`.
  - **Notifications, Referrals, Support & Beneficiaries:** `/api/v1/notifications/*`, `/referrals/*`, `/support-tickets/*`, `/contact`.
  - **Admin & Super Admin:** `/api/v1/admin/*` (users, roles, wallets, deposits, withdrawals, transactions, plans/pricing, providers, catalog sync, broadcasts, audit logs, platform settings, security/IP/session/performance monitoring).

---

## 12. Authentication & Access Control

- **Token & Session Storage:**
  - Live Laravel Sanctum Bearer token is stored in `window.sessionStorage` (`swiftpay_web_sanctum_token`), limiting exposure across tabs/restarts compared to `localStorage`.
  - On app load, `AppStateContext` checks for a stored token and restores the live session (`restoringSession = true`), displaying `DanmusaWelcomeLoader` until resolved.
- **Route Guards (`PortalRouteGuard` in `src/App.tsx`):**
  - Unauthenticated or `Suspended` users are logged out and redirected to `/login`.
  - Role enforcement:
    - `/dashboard/*` requires `customer`
    - `/reseller/*` requires `reseller`
    - `/admin/*` requires `admin` or `super_admin` (`isAdminRole()`)
    - `/admin/staff-management`, `/admin/platform-settings`, and `/admin/security-monitoring` wrap their elements in a nested `<PortalRouteGuard requiredRole="super_admin">`.
  - Mismatched roles are redirected to their respective portal root (`/admin`, `/reseller`, or `/dashboard`).
- **Inactivity Auto-Logout (`PortalLayout.tsx`):**
  - Tracks user interaction events (`mousemove`, `mousedown`, `keydown`, `scroll`, `touchstart`, `click`) and tab visibility.
  - Warns at **14 minutes** via toast and automatically logs out at **15 minutes**, storing the user's last path (`swiftpay_idle_resume_route`, `swiftpay_idle_resume_user_id`) to resume after re-authentication.
- **Google OAuth:** Handled via `googleIdentity.ts` (GIS OIDC ID token sent to Laravel `POST /api/v1/auth/google` for server-side verification).
- **Transaction Authorization:** Monetary VTU/bill purchases require 4-digit PIN entry via `PinAuthorizeModal` validated server-side.

---

## 13. Accessibility & Performance

### Accessibility
- **Strengths:** Semantic landmarks (`<header>`, `<nav aria-label="...">`, `<main>`, `<footer>`, `<aside>`), `role="status"` + `aria-live` on loaders/toasts/maintenance banners, `role="dialog" aria-modal="true"` on modals, `role="switch" aria-checked` on `CompactThemeToggle`, `role="alert"` on form errors, `aria-expanded` on mobile menu and notification popover, Escape-key dismissal on notifications, and global `prefers-reduced-motion: reduce` support.
- **Gaps:** `PinAuthorizeModal`'s PIN box wrapper uses a `<div role="button">` around an opaque `<input>`; some legacy modals in `primitives.tsx` do not trap focus internally; contrast on `.portal-dark` relies on `!important` utility overrides.

### Performance & Bundle Analysis
- **Code Splitting:** Every public subpage, portal layout, customer page, reseller page, and admin module is lazy-loaded via `lazyWithRetry()`.
- **Vendor Chunking (from `npm run build`):**
  - `charts-vendor` (`recharts`): `477.07 kB` (`134.14 kB` gzip) — loaded only when chart views render
  - `index` (main entry + `AppStateContext` + `AuthPages` + `demoData`): `391.64 kB` (`120.02 kB` gzip)
  - `react-vendor`: `206.59 kB` (`64.83 kB` gzip)
  - `AdminOperationsPages`: `82.49 kB` (`18.21 kB` gzip)
  - `AdminCorePages`: `76.37 kB` (`17.88 kB` gzip)
  - `index.css`: `71.79 kB` (`13.40 kB` gzip)
  - `icons-vendor`: `19.05 kB` (`6.48 kB` gzip)
- **Font Optimization:** Google Fonts uses `preconnect` + `display=swap`.
- **Potential Bottlenecks:**
  1. `AppStateContext.tsx` (73.9 KB) and `demoData.ts` (44.4 KB) are bundled in the eager initial chunk (`index-*.js`, 391 KB) even in production mode where demo data is unused.
  2. Monolithic page files (`AdminOperationsPages.tsx` at 148 KB, `AdminCorePages.tsx` at 137 KB, `WalletAndTransactionsPages.tsx` at 70 KB) group multiple admin/customer screens into single chunks.
  3. Several marketing images in `public/images/` and `src/assets/images/` are uncompressed JPEGs/PNGs between `500 KB` and `1.25 MB` (`avatar-female.png` is `1.25 MB`).

---

## 14. Testing & Build Results

### Available `npm` Scripts (`npm run`)
- `dev`: `vite --port=3000 --host=0.0.0.0`
- `build`: `vite build`
- `preview`: `vite preview`
- `clean`: `rm -rf dist server.js`
- `lint`: `tsc --noEmit`

### Automated Test & Linter Status
- **Unit / Integration / E2E Frontend Tests:** None configured (no Vitest, Jest, Playwright, or Cypress setup).
- **ESLint / Prettier:** Not configured (no `.eslintrc*` or `eslint.config.*`; `npm run lint` runs TypeScript type-checking only).

### Read-Only Validation Results (Executed Against Current Codebase)
1. **`npx tsc --noEmit`:** **PASS** — Exit code `0`, zero TypeScript errors.
2. **`npm run build` (`vite build`):** **PASS** — Exit code `0`, `2,415` modules transformed, `25` output assets emitted cleanly in `4.93s`.
   - *Non-fatal Vite 8 warning:* `vite.config.ts:22:40` uses `__dirname` (Vite suggests `import.meta.dirname` for future `configLoader: 'native'` compatibility).

---

## 15. Outstanding Issues

1. **Dual UI Component Systems:** Both `src/components/ui/primitives.tsx` (`#2474E8` / `h-10` / shadows) and `src/design-system/components.tsx` (`#2563EB` / `h-12` / flat borders) coexist, creating minor visual inconsistencies between newer and older screens.
2. **Legacy Unused Files & Dependencies:**
   - 8 unreferenced `public/images/danmusa-logo-*` files and 4 `public/assets/aistudio/` images remain on disk.
   - `package.json` still has `"name": "react-example"`, `"version": "0.0.0"`, and unused template dependencies (`@google/genai`, `express`, `dotenv`, `sonner`, `tsx`).
3. **Eager Bundle Weight:** `demoData.ts` is statically imported into the main bundle even when `VITE_API_BASE_URL` is configured for production.
4. **Image Optimization:** Large unoptimized raster assets (`avatar-female.png` 1.25 MB, hero/about JPEGs 550–875 KB) could be converted to WebP/AVIF and resized.
5. **Developer Credit & Contact Numbers in Public Footer/JSON-LD:** `PublicLayout.tsx` still displays `"Developed by Ahmad Ibrahim · 08146557980"`, and `index.html` / `shared/constants/vtu.ts` retain inherited phone/WhatsApp numbers (`08111335568`, `+2348146557980`) and `Katsina State, Nigeria` — confirm whether these should remain for SwiftPay.
6. **No Frontend Automated Test Suite or ESLint:** Quality checks rely on TypeScript (`tsc --noEmit`) and Vite bundling; `tsconfig.json` does not enable `"strict": true`.
7. **Missing `ROUTE_TITLES` Entries:** `/privacy-policy`, `/dashboard/notifications`, `/reseller/notifications`, `/admin/notifications`, and `/admin/security-monitoring` are absent from `ROUTE_TITLES` in `App.tsx` (though `RouteSeo.tsx` handles SEO titles on public/portal routes).

---

## 16. Final Architectural Assessment

The SWIFTPAY DATA SUB frontend is a **well-structured, production-capable React 19 + Vite 8 + Tailwind v4 SPA** with clean separation between marketing pages, authentication, customer/reseller self-service portals, and a comprehensive Admin/Super Admin operations console. Its Laravel API boundary (`apiClient.ts` + `../shared/` contracts/schemas), role-based routing guards, 15-minute idle session timeout, PIN authorization flow, chunk-reload recovery, and dynamic SEO layer are solid foundations.

The primary opportunities for future engineering maturity—without redesigning the application—are: (1) consolidating the two UI primitive sets onto `src/design-system`, (2) dynamically importing `demoData.ts` only in demo mode, (3) compressing large static images and removing unused template packages/legacy logo files, and (4) adding ESLint + Vitest smoke tests for critical auth, wallet, and VTU purchase flows.
