# SWIFTPAY DATA SUB — Design System

Version: 1.0 (Phase 1 Foundation)  
Target: Nigerian Fintech Web App (Customer, Reseller, Admin) — modeled after OPay, PalmPay, Paystack, and Stripe.

---

## 1. Core Principles

- **Clarity over decoration:** No gradients, no glassmorphism, no neon glow, no background grids/patterns, no emojis, no stock illustrations.
- **Mobile-first discipline:** Customer & Reseller views use a `max-width: 480px` single-column layout on `#F8FAFC`; Admin uses a clean responsive layout with a `480px` mobile-first focus on action flows.
- **One source of truth:** All pages import tokens and components from `src/design-system`. No page invents its own card, button, input, or status colors.
- **Zero business-logic changes:** UI/UX refactor only; APIs, routes, wallet math, auth, and validation rules remain untouched.

---

## 2. Color Tokens

| Token | Hex | Usage |
|---|---|---|
| `navy` | `#0B1F4A` | Flat wallet balance card, platform float card, primary headings/logo |
| `primary` | `#2563EB` | Primary buttons, active navigation states, links, focus rings |
| `primaryHover` | `#1D4ED8` | Primary button hover state |
| `primarySoft` | `#EFF6FF` | Active bottom-nav pill, selected search row |
| `background` | `#F8FAFC` | Page canvas background |
| `card` | `#FFFFFF` | Card and input surface |
| `border` | `#E5E7EB` | Card borders, dividers, table lines (`1px solid`) |
| `inputBorder` | `#D1D5DB` | Input & textarea borders (`1px solid`) |
| `text` | `#111827` | Primary body & heading text |
| `muted` | `#6B7280` | Secondary labels, helper text, timestamps |
| `success` | `#16A34A` | Successful transactions, Credit indicator, live dot |
| `successSoft` | `#DCFCE7` | Success badge background |
| `danger` | `#DC2626` | Failed transactions, Debit actions, validation errors |
| `dangerSoft` | `#FEE2E2` | Danger badge / alert background |
| `warning` | `#EA580C` | Pending transactions / deposits |
| `warningSoft` | `#FFEDD5` | Pending badge background |

**Forbidden colors:** Purple (`#7027D9`), Teal (`#14B8A6` / `#0F766E`), Cyan glow, and multi-stop blue gradients (`bg-gradient-*`).

---

## 3. Typography & Money Formatting

- **Font stack:** `Inter` / `Plus Jakarta Sans` (`font-sans`).
- **Headings:** `24px` (`text-2xl`) semibold (`font-semibold`) for page headings; `15px–16px` bold/semibold for section headings.
- **Labels:** `13px` (`text-[13px]`) medium (`font-medium`) above every input.
- **Inputs:** `15px` (`text-[15px]`) regular (`font-sans`).
- **Money:** Always use `font-sans tabular-nums` + `formatNaira()` / `formatKobo()` from `src/utils/formatters.ts`. Never use `font-mono` on `₦` amounts (prevents wide `₦10 , 827 . 66` character spacing).

---

## 4. Border Radius, Borders & Elevation

- **Cards & Modals:** `16px` (`rounded-[16px]`) + `1px solid #E5E7EB`.
- **Inputs & Buttons:** `12px` (`rounded-[12px]`).
- **Small elements (badges, inner pills, icon buttons):** `8px` (`rounded-[8px]`).
- **Shadows:** Flat by default; rely on `1px` borders instead of drop shadows.

---

## 5. Spacing & Layout

- **Page padding:** `16px` (`p-4`) on mobile, `20px` (`p-5`) on auth screens.
- **Card gap:** `16px` (`space-y-4` / `gap-4`).
- **Form field gap:** `16px` (`space-y-4`).
- **Inputs & Buttons height:** `48px` (`h-12`).
- **Icons:** Lucide outline icons only, consistent `strokeWidth={1.85}`.

---

## 6. Anti-Patterns to Remove in Phases 2–4

1. Duplicate page headings (top bar title + identical `<h1>` below).
2. Gradient headers, curved overlapping auth cards, `fintech-grid-bg`, and `backdrop-blur`.
3. Purple eyebrow labels (`"Treasury & Float"`), `"Developed by Ahmad Ibrahim"`, and personal phone numbers inside app UI.
4. Gender/Avatar face selectors and State of Origin on signup.
5. Filler badges (`Active`, `Live`, `(Audited)`, `(Live)`, `"Secured & Encrypted"`, `"Protected by 4-Digit PIN"`).
6. Zero-value stats (`0 Approved`, `0 Pending`) when count is `0`.
7. Floating WhatsApp FAB covering content (use inline `"Need help? Chat on WhatsApp"` link).
8. Long `<select>` dropdowns for money actions (use searchable user picker with full name, phone/email, role, and balance).
9. Example placeholders like `"e.g. Halima Yusuf"`.

---

## 7. Shared Components (`src/design-system`)

- `AppHeader` — Single top bar (back arrow or menu, title, notification bell).
- `BottomNav` — 5-item mobile nav with outline Lucide icons (`strokeWidth={1.85}`) and `#EFF6FF` active pill.
- `Card` — `16px` white card with `1px solid #E5E7EB`.
- `Button` — `48px` (`h-12`) flat primary (`#2563EB`), secondary, or danger (`#DC2626`).
- `Input` — `48px` (`h-12`) `12px` radius, label above, clean placeholder, red error text below.
- `SearchInput` / `Select` — Searchable input with `Search` icon + clean `Select`.
- `MoneyText` — `tabular-nums` Naira formatter (`formatNaira` / `formatKobo`).
- `StatCard` — Minimal KPI card (`16px` radius).
- `EmptyState` — Clean icon, title, description, optional action.
- `ConfirmModal` — `16px` modal with summary rows and Cancel/Confirm buttons.
- `Toast` — Re-exported notification helper (`toast.success`, `toast.error`, `toast.info`).
- `Badge` — Semantic status badge (`Successful`, `Pending`, `Failed`, `Reversed`, `Active`, `Suspended`).
- `TransactionRow` — Clean transaction list item with service, recipient/ref, date, `MoneyText`, and `Badge`.
- `WalletBalanceCard` — Flat `#0B1F4A` balance card with refresh button and optional non-zero stats.
- `AccountDetailsCard` — Dedicated virtual account card with hero account number, `Copy` button, left-aligned bank/account name, and check-icon notes.
