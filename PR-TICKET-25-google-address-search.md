# PR: Google Reverse Geocoding, Read-Only Verified Address & Address Search (TICKET-25)

## Overview
Replaces the Leaflet tap-to-pin map and free-text delivery address inputs across customer flows with a Google-backed **confirmed location** workflow (`{ lat, lng, address, verified: true }`). Every delivery address now comes exclusively from browser GPS reverse geocoding or Google Places (New) autocomplete selection, with zero fallback coordinates and zero coordinates displayed in the customer UI.

## What Was Built
- **Google Maps Platform Helper (`lib/googleMaps.ts`):**
  - Lazily loads Maps JavaScript API (`v=weekly`, `loading=async`) via a singleton script loader with timeout and `gm_authFailure` handling.
  - Reverse geocodes GPS coordinates via `google.maps.importLibrary('geocoding')` without `location_type`/`result_type` filters, requiring a street (`route`) component on `ROOFTOP` or `street_address`/`route` results (rejecting vague area-only results), formatted most-specific-first (`street_number`, `route`, `neighborhood`/`sublocality`, `locality`, LGA, state).
  - Queries Google Places API (New) (`AutocompleteSuggestion.fetchAutocompleteSuggestions` + `place.fetchFields`) with one `AutocompleteSessionToken` per search session and country restriction from `NEXT_PUBLIC_PLACES_REGION_CODES` (default `ng`).
  - Exports exact zero-tolerance pair validation (`isConfirmedLocationMatch`, `isValidCoordinatePair`).
- **Address Search Component (`components/AddressSearch.tsx`):**
  - Debounced Places (New) search input with stale-response filtering, keyboard navigation, high `z-index` mobile-safe suggestion list, and clear error states on missing key or script/API failure.
  - Typing without selecting a suggestion never confirms a location.
- **Confirmed Location State (`context/CartContext.tsx`):**
  - Atomically writes and verifies `{ lat, lng, address, verified: true }` pairs via `setManualLocation` and GPS reverse geocoding in `requestLocation` (with stale-request protection and a `100m` GPS accuracy ceiling so imprecise fixes prompt **Search address** instead of auto-confirming).
  - Treats legacy `localStorage` entries lacking `verified: true` as unconfirmed so returning customers confirm once.
  - Never invents an address on reverse-geocode failure and points out-of-zone messages to **Search address**.
- **Customer Flows (`components/CartDrawer.tsx`, `components/CheckoutModal.tsx`, `app/profile/page.tsx`):**
  - Read-only verified **Delivery address** with **Use a different address** switching to **Search address**; **Landmark** and **Optional note** remain editable.
  - Removed hardcoded Abuja (`9.0765, 7.3986`) fallbacks from Checkout and Profile.
  - Added Step 1 → Step 2 and pre-order/payment integrity guards blocking unconfirmed or mismatched pairs.
  - Made `latitude` and `longitude` required on `SavedLocationItem`, required **Deliver here** confirmation before each saved-address delivery, rejected legacy saved addresses at `9.0765, 7.3986` (prompting `"Please search this address again"` and routing to **Search address**), and restricted new saved addresses on `/profile` to confirmed Google locations.
  - Removed all customer-facing coordinate readouts.
- **Leaflet Removal & Build/CI Plumbing:**
  - Deleted `components/LeafletMapPicker.tsx` and `types/declarations.d.ts`, and uninstalled `leaflet` and `react-leaflet` cleanly from `package.json` and `package-lock.json`.
  - Passed `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` and `NEXT_PUBLIC_PLACES_REGION_CODES` in `Dockerfile` (`builder` stage) and `.github/workflows/ci.yml` (`verify` and `deploy` build steps).

## Why It Was Built This Way
- **Prevent mismatched rider coordinates:** Riders navigate by `(lat, lng)`; free-text address editing and silent `9.0765, 7.3986` fallbacks allowed orders to carry mismatched or default coordinates.
- **Places API (New) + session tokens:** Legacy `google.maps.places.Autocomplete` cannot be enabled on new Google Cloud projects; using `AutocompleteSuggestion` + one `AutocompleteSessionToken` per search is current and cost-efficient.
- **No interactive map:** Searching and selecting a verified place is faster and more accurate on mobile than tapping pins, and removing Leaflet reduces client bundle size.

## Expectations & Deployment Prerequisites
- **Google Cloud Console:** Ensure Maps JavaScript API, Places API (New), and Geocoding API are enabled on the HTTP-referrer-restricted browser key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`).
- **GitHub Actions / Cloudflare:** Set `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (and optionally `NEXT_PUBLIC_PLACES_REGION_CODES`, defaults to `ng`) as repository variables so both `verify` and `deploy` jobs inline them at build time.
- **Local / Docker:** Add `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` to `.env.local` (or pass `--build-arg NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=...` to `docker build`).
- **Verification:** Passed containerized `docker build`, `npm run lint -- --max-warnings=222` (0 errors), and `npx next typegen && npx tsc --noEmit` (0 errors). Admin (`/mshsuper`), Ops (`/ops`), and Rider (`/rider`) flows are untouched.
