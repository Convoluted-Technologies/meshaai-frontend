# PR: Fallback When Google Maps Is Unavailable — GPS + Typed Address (TICKET-26)

## Overview
Adds a graceful fallback mode so customers can still place orders when Google Maps is unavailable (missing API key, script load failure, auth error, or Places/Geocoding failure). The app keeps the browser's accurate GPS `(lat, lng)` (`<= 100 m`), lets the customer type their street address (`>= 10` characters), and confirms it as `{ lat, lng, address, verified: true, source: "manual" }`. When Google is available, TICKET-25 behavior is completely unchanged.

## What Was Built
- **Fallback Detection & Error Hygiene (`lib/googleMaps.ts`):**
  - Added `ConfirmedLocationSource = 'google' | 'manual'`, `source` on `ConfirmedLocation`, and `MANUAL_ADDRESS_MIN_LENGTH = 10`.
  - Added `isGoogleMapsUnavailableError(err)` matching `MISSING_API_KEY`, `SCRIPT_LOAD_FAILED`, `AUTH_FAILURE`, `GEOCODE_FAILED`, `PLACES_FAILED`, and `PLACE_DETAILS_FAILED` — intentionally excluding `GEOCODE_NO_RESULTS` and `INVALID_COORDINATES`.
  - Removed all `"Google Maps is not configured"` customer-facing messages and logged underlying errors via `console.warn`.
- **Fallback Input Component (`components/ManualAddressFallback.tsx`):**
  - With accurate GPS captured: shows `"Type your delivery address below. We'll use your current location for delivery."`, an editable input requiring at least 10 characters, and a **Use this address** button emitting `{ lat, lng, address, verified: true, source: 'manual' }`.
  - Without GPS: blocks ordering and shows `"Allow location access so we can find you, then type your address."` with an **Allow location access** retry button (zero default/hardcoded coordinates).
- **Context & Customer Flows (`context/CartContext.tsx`, `components/AddressSearch.tsx`, `components/CartDrawer.tsx`, `components/CheckoutModal.tsx`, `app/profile/page.tsx`):**
  - Added `googleMapsUnavailable`, `pendingGpsCoords`, and `markGoogleMapsUnavailable` in `CartContext`.
  - Preserved `pendingGpsCoords` when reverse geocoding fails with an unavailable error (keeping the `100 m` accuracy rule), while preserving TICKET-25 **Search address** behavior on `GEOCODE_NO_RESULTS` and `INVALID_COORDINATES`.
  - Persisted `source: 'google' | 'manual'` to `localStorage` so stored `source: 'manual'` addresses remain valid after Google recovers on a subsequent page load.
  - Hid `<AddressSearch />` and **Use a different address** in fallback mode, adding an **Edit address** action under confirmed addresses so customers can fix typos for the same coordinates without a search box.
  - Kept Checkout saved addresses (**Deliver here**) working and restricted new `/profile` addresses in fallback mode strictly to fresh `pendingGpsCoords` plus a typed address.
  - Updated `AddressSearch` to notify parents via `onGoogleUnavailable` on runtime Places/details failures so fallback activates automatically without showing setup errors.

## Verification
- Verified zero `"Google Maps is not configured"` strings remain in customer code.
- `npm run lint -- --max-warnings=222` — **0 errors**, 0 new warnings.
- `npx next typegen && npx tsc --noEmit` — **0 errors**.
- `docker build` — **exit code `0`**.
