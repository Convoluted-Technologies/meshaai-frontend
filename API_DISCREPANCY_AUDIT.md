# API & Codebase Discrepancy Audit

Audit against the live staging OpenAPI specs (`/api-docs/public` and `/api-docs/admin` on `https://meshaai-mainframe-1.onrender.com`), categorized by flow.

---

## 1. Customer Flow

### Faults & Endpoint Discrepancies
- **Registration calls a non-existent endpoint:** `app/profile/page.tsx` (lines 201–210) → `app/api/auth/register/route.ts` (lines 25–28) calls `POST /api/v1/auth/register` with `{ name, phone, email, password }`. That endpoint **does not exist** in `/api-docs/public`. Staging expects OTP verification first (`POST /api/v1/auth/otp/request` → `POST /api/v1/auth/otp/verify`) followed by authenticated `POST /api/v1/me/account` (`{ email, password, name }`).
- **Phone login mismatch:** `app/api/auth/customer-login/route.ts` (lines 28–35) sends `{ phone, password }` to `POST /api/v1/auth/login` when given a phone number, but `CustomerLoginRequest` requires **`{ email, password }`** only.
- **OTP verify drops `refreshToken` and error `code`:** `app/api/auth/otp/verify/route.ts` (lines 22–37) discards `data.refreshToken` and `data.code`. Without `code`, `resolveErrorMessage` in `components/CheckoutModal.tsx` (line 245) and `app/profile/page.tsx` (line 256) cannot map `INVALID_OTP`, `OTP_EXPIRED`, or `OTP_LOCKED`.
- **Profile update & address delete hit non-existent routes:**
  - `app/api/me/profile/route.ts` (lines 19–60) calls `GET /api/v1/customer/profile`, `PUT /api/v1/customer/profile`, `GET /api/v1/me/profile`, and `PUT /api/v1/me/profile` — **none of these exist** on staging.
  - `app/api/me/locations/[id]/route.ts` (lines 24–27) calls `DELETE /api/v1/customer/addresses/{id}` and `DELETE /api/v1/me/locations/{id}` — **neither exists** on staging (only `GET /api/v1/me/locations` and `POST /api/v1/me/locations` exist).
- **Quote error codes stripped & phantom fields in `adaptQuote`:**
  - `app/api/quote/route.ts` (lines 54–59) omits `raw.code` on errors when calling `POST /api/v1/orders/quote`, so `context/CartContext.tsx` (lines 335–347) never hits its `OUT_OF_ZONE`, `KITCHEN_PAUSED`, `ORDERING_PAUSED`, or `PRESET_UNAVAILABLE` branches.
  - `adaptQuote` in `lib/backend.ts` (lines 246–276) reads `deliveryDistanceKm`, `isWithinZone`, and `zoneMessage`, none of which exist in `OrderQuoteResponse` (`{ quoteId, kitchenId, kitchenName, currency, lines, subtotal, deliveryFee, total, mode, scheduledFor, expiresAt }`).
- **Order tracking DTO mismatch & broken fallback:**
  - `app/orders/track/page.tsx` (lines 10–34) reads `order.deliveryAddress`, `order.landmark`, `order.riderName`, `order.riderPhone`, `order.confirmationCode`, and `item.extras[].optionName`, whereas `adaptOrder` (`lib/backend.ts`, lines 197–241) outputs `order.location.address`, `order.location.landmark`, and `item.extras[].name` (and has no `riderName`/`confirmationCode`).
  - `app/api/orders/track/route.ts` (lines 51–83) calls `GET /api/v1/orders/{code}/status` and relies on `getServerAdminToken()` (`BACKEND_ADMIN_EMAIL` / `BACKEND_ADMIN_PASSWORD`) to enrich items/address via `GET /api/v1/admin/orders`; when unconfigured, tracked orders show empty `items: []` and blank destination.
  - `app/orders/track/page.tsx` (lines 46–48) checks `"PLACED"` instead of `"PENDING_PAYMENT"`.
- **Order cancel & create strip error `code`:** `app/api/orders/route.ts` (lines 74–79, calling `POST /api/v1/orders`) and `app/api/orders/[id]/cancel/route.ts` (lines 19–24, calling `POST /api/v1/orders/{code}/cancel`) drop `code` (`QUOTE_EXPIRED`, `ORDER_CANNOT_BE_CANCELLED`, etc.) needed by `resolveErrorMessage`.
- **Modifier image dropped:** `adaptCatalog` (`lib/backend.ts`, lines 180–187, adapting `GET /api/v1/catalog`) omits `m.imageUrl` even though `CatalogModifierResponse` returns `imageUrl` and `components/DishDetailModal.tsx` (lines 141–151) tries to render `extra.imageUrl`.

### Misaligned Flows
- **Cart keyed only by `presetId`:** `cart` in `context/CartContext.tsx` (lines 39–287) is `Record<string, CartLineItem>`, so adding the same meal twice with different extras overwrites the first line. Modifier `qty` is also locked to `1` in `components/DishDetailModal.tsx` (lines 32–38) and `app/api/quote/route.ts` (line 32).
- **Duplicate checkout & stale quote/currency:** `components/CheckoutModal.tsx` (lines 314–325) does not pass `quoteId` to `POST /api/orders`, forcing `app/api/orders/route.ts` to re-quote via `POST /api/v1/orders/quote` without `currency` or geo-IP headers. Meanwhile `context/CartContext.tsx` (lines 357–404) keeps a separate, unused `handleCreateOrderAndPay` with hardcoded `DEFAULT_LAT`/`DEFAULT_LNG`.
- **Local-store payment fallback disconnected from backend:** If `app/api/payments/initialize/route.ts` (calling `POST /api/v1/orders/{code}/pay`) falls back to `/checkout/mock`, `app/checkout/mock/page.tsx` (line 19) hits `app/api/payments/mock-process/route.ts`, which mutates local `data/orders.json` via `lib/payments/index.ts` rather than the staging backend.
- **Webhook path mismatch:** `app/api/payments/webhook/route.ts` (line 36) forwards to `POST /api/v1/webhooks/flutterwave` (not listed in `/api-docs/public`).
- **Token refresh unused:** `app/api/auth/session/refresh/route.ts` (proxying `POST /api/v1/auth/session/refresh`) is never called by `components/CheckoutModal.tsx` or `app/profile/page.tsx`.

### Pending API Integrations
- `POST /api/v1/me/account` — upgrade an OTP-verified guest/customer to an email + password account.
- `GET /api/v1/payments/{gateway}/callback` — gateway browser redirect callback handling (current flow relies on `/profile?paid=1` without verifying via callback/status).
- `POST /api/v1/auth/session/refresh` — automatic client access-token renewal on `401`.
- Rider endpoints (no `/rider` portal exists yet):
  - `POST /api/v1/rider/auth/otp/request`
  - `POST /api/v1/rider/auth/otp/verify`
  - `POST /api/v1/rider/auth/session/refresh`
  - `GET /api/v1/rider/pool`
  - `POST /api/v1/rider/orders/{id}/go`
  - `POST /api/v1/rider/orders/{id}/delivered`
  - `POST /api/v1/rider/orders/{id}/cancel`

---

## 2. Kitchen Operator Dashboard (`app/ops/page.tsx`)

### Faults & Endpoint Discrepancies
- **Not using the Kitchen Queue endpoint:** `app/ops/page.tsx` (line 125) polls `GET /api/admin/orders?kitchenId=...` (which proxies `GET /api/v1/admin/orders`) instead of the backend's dedicated **`GET /api/v1/admin/orders/queue?kitchenId=...`** (`QueueResponse` → `QueueOrderResponse[]` + `nextOpeningAt`).
- **Modifiers / extras & customer notes hidden from kitchen staff:**
  - `app/ops/page.tsx` (lines 467–478) only renders `item.presetName` and `item.quantity || item.qty`; it never displays `extras`/`modifiers` or `order.note` (`customerNote`), so operators cannot see add-ons or prep instructions.
  - Because it uses `GET /api/admin/orders` (`adaptOrder`), `viewOnly` (pre-order lock before kitchen opening), `ageMinutes`, and `scheduledFor` from `QueueOrderResponse` are missing.
- **Silent auth failures & error handling:**
  - Polling (`fetchKitchen` calling `GET /api/admin/kitchens/{id}`, `fetchOrders` calling `GET /api/admin/orders`) swallows errors silently (`.catch(() => null)`), and there is no `401` handling or token refresh when `ops_token` expires.
  - `handleUpdateStatus` (line 178, calling `PUT /api/admin/orders/{id}/status` → `PUT /api/v1/admin/orders/{id}/status`) ignores the backend's RFC 7807 `detail`/`code` and always alerts `"Failed to update order status."`.
  - Sign Out (line 261) clears `localStorage` only; it does not call `POST /api/v1/admin/auth/logout` or clear the `admin_token` cookie.

### Misaligned Flows
- **Pre-order gating:** Without `GET /api/v1/admin/orders/queue` (`viewOnly`, `scheduledFor`, `nextOpeningAt`), operators see pre-orders mixed into normal orders with action buttons enabled that the backend will reject until kitchen opening.
- **No `FAILED_DELIVERY` status action:** `ALLOWED_STATUSES` / `STATUS_NEXT` (lines 59–71) only steps `PAID → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` and has no failure/handoff view.

### Pending API Integrations
- `GET /api/v1/admin/orders/queue` (via a new `/api/admin/orders/queue` proxy route).
- `POST /api/v1/admin/auth/refresh` and `POST /api/v1/admin/auth/logout`.

---

## 3. Admin Dashboard (`app/mshsuper/page.tsx`)

### Faults & Endpoint Discrepancies
- **Kitchens `GET` / `POST` drop auth (`401 Unauthorized`):** `app/api/admin/kitchens/route.ts` imports `backendFetch` from client-only `lib/api/backendClient.ts` (which reads `localStorage` → `null` on server) instead of `lib/backend.ts` + `getAdminToken(req)`, so `GET /api/v1/admin/kitchens` and `POST /api/v1/admin/kitchens` are sent without an `Authorization` header.
- **Kitchen pause toggle mixes `active` and `paused`:** In `app/mshsuper/page.tsx` (lines 410–415 and 1500–1508), the UI passes `k.active` to `handleToggleKitchenStatus` (`PATCH /api/admin/kitchens/{id}?paused=...` → `PUT /api/v1/admin/kitchens/{id}/pause`) and renders `k.active ? "Active" : "Paused"`, even though `KitchenDto` separates `active` (routing/soft-delete flag) from `paused` (temporary intake pause).
- **Same server-auth bug in 2 sibling routes:**
  - `app/api/admin/delivery-fee-rules/route.ts` (`GET /api/v1/admin/delivery-fee-rules`, `POST /api/v1/admin/delivery-fee-rules`) uses `lib/api/backendClient.ts` (drops auth, silently returns mock rules on error) **and** mismatches `DeliveryFeeRuleCreateRequest` (`ruleType`, `amountMinor`, `startTimeUtc`, `endTimeUtc` vs `lib/types/index.ts` lines 327–340 `type`, `feeAmount`, `windowStart`, `windowEnd`).
  - `app/api/admin/customers/[id]/sessions/revoke-all/route.ts` uses `lib/api/backendClient.ts` and hits a non-existent `POST /api/v1/admin/customers/{id}/sessions/revoke-all` endpoint.
- **Orders rider assignment writes to local JSON only:** `app/api/admin/orders/[id]/assign-rider/route.ts` reads/writes `data/orders.json` via `lib/db/store.ts`. No `PATCH /api/v1/admin/orders/{id}/assign-rider` endpoint exists on staging; rider management uses `GET /api/v1/admin/riders`, `POST /api/v1/admin/riders`, `PUT /api/v1/admin/riders/{id}/deactivate`, and rider self-claim (`GET /api/v1/rider/pool`, `POST /api/v1/rider/orders/{id}/go`).
- **Payments list calls wrong path:** `app/api/admin/payments/route.ts` (line 26) calls `GET /api/v1/admin/payments` instead of **`GET /api/v1/admin/payments/transactions`**, so it always 404s and synthesizes fake `TX_<code>` rows from `GET /api/v1/admin/orders`.
- **Refunds & payment reverify write to local JSON instead of backend:**
  - `app/api/admin/payments/[id]/refund/route.ts` uses local `initiateRefundForOrder` (`data/refunds.json`) instead of **`POST /api/v1/admin/orders/{id}/refunds`** (which requires an `Idempotency-Key` header and `{ amountMinor, reason }`).
  - `app/api/admin/payments/reverify/route.ts` uses local `verifyAndProcessPayment` instead of **`POST /api/v1/admin/payments/{id}/verify`**.
- **Catalog rollback & modifier images:**
  - `app/api/admin/catalog/rollback/route.ts` uses local `data/presets_history.json` (no backend versioning endpoint exists; `GET /api/admin/catalog` returns `versions: []`).
  - `app/api/admin/catalog/route.ts` (lines 71–143, calling `GET/POST/PUT /api/v1/admin/presets` and `GET/POST/PUT /api/v1/admin/modifiers`) never forwards or returns modifier `imageUrl`, even though `ModifierCreateRequest` and `ModifierUpdateRequest` support it.
- **Dashboard & Customers tabs call non-existent backend paths:**
  - `app/api/admin/dashboard/route.ts` (line 24) calls `GET /api/v1/admin/dashboard` (not in `/api-docs/admin`; always 404s and falls back to computing metrics from the first 200 orders via `GET /api/v1/admin/orders`).
  - `app/api/admin/customers/route.ts` calls `GET /api/v1/admin/customers`, and `app/api/admin/customers/[id]/block/route.ts` calls `PUT /api/v1/admin/customers/{id}/block` and `PUT /api/v1/admin/customers/{id}/unblock`. None of these exist in `/api-docs/admin`: `GET` synthesizes customers from orders (`isBlocked` always `false`), and `PATCH` fakes success on 404 without blocking anyone.

### Misaligned Flows
- **Dead SSE live sync:** `app/mshsuper/page.tsx` (lines 201–205) subscribes to `/api/admin/events` (`app/api/admin/events/route.ts`), whose emitter (`broadcastAdminEvent` in `lib/events/sse.ts`) is only triggered by legacy local-JSON routes (`mock-process`, `assign-rider`, `refund`) and never fires for real backend events.
- **Incomplete Admin Sign Out:** `app/mshsuper/page.tsx` (lines 774–780) only clears `localStorage`, leaving the `httpOnly` `admin_token` cookie intact and never calling `POST /api/v1/admin/auth/logout`.
- **Single-attempt token handling:** No silent `POST /api/v1/admin/auth/refresh` on `401` in `/mshsuper`.

### Pending API Integrations (Present in `/api-docs/admin`, No UI/Wiring in `/mshsuper`)
- **Riders:**
  - `GET /api/v1/admin/riders`
  - `POST /api/v1/admin/riders`
  - `PUT /api/v1/admin/riders/{id}/deactivate`
- **Delivery Fee Rules (proxy routes + UI):**
  - `GET /api/v1/admin/delivery-fee-rules`
  - `POST /api/v1/admin/delivery-fee-rules`
  - `GET /api/v1/admin/delivery-fee-rules/{id}`
  - `PUT /api/v1/admin/delivery-fee-rules/{id}`
  - `DELETE /api/v1/admin/delivery-fee-rules/{id}`
  - `PUT /api/v1/admin/delivery-fee-rules/{id}/active`
- **Settings & Global Ordering Pause (UI missing):**
  - `GET /api/v1/admin/settings`
  - `GET /api/v1/admin/settings/{key}`
  - `PUT /api/v1/admin/settings/{key}`
  - `PUT /api/v1/admin/settings/ordering-pause`
- **Payments & Refunds (wiring missing in `/mshsuper`):**
  - `GET /api/v1/admin/payments/transactions`
  - `GET /api/v1/admin/payments/refunds`
  - `POST /api/v1/admin/payments/{id}/verify`
  - `POST /api/v1/admin/orders/{id}/refunds`
- **Exchange Rates & Price Book:**
  - `GET /api/v1/admin/exchange-rates`
  - `PUT /api/v1/admin/exchange-rates/{currency}`
  - `GET /api/v1/admin/price-book`
  - `PUT /api/v1/admin/price-book`
- **Feedback Inbox:**
  - `GET /api/v1/admin/feedback`
  - `GET /api/v1/admin/feedback/{id}`
- **Notifications & Auth Lifecycle:**
  - `POST /api/v1/admin/notifications/telegram/test`
  - `POST /api/v1/admin/auth/refresh`
  - `POST /api/v1/admin/auth/logout`
