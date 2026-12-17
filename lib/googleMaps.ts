/**
 * Browser-side Google Maps Platform helpers (Maps JavaScript API, Places API (New),
 * and Geocoding API) for Meeshaai's confirmed delivery location flow.
 *
 * Strictly avoids the legacy `google.maps.places.Autocomplete` widget and never
 * renders an interactive map or invents fallback coordinates/addresses.
 */

export type ConfirmedLocationSource = 'google' | 'manual';

export interface ConfirmedLocation {
  lat: number;
  lng: number;
  address: string;
  verified: true;
  source: ConfirmedLocationSource;
}

export const MANUAL_ADDRESS_MIN_LENGTH = 10;

export interface PlaceSuggestionItem {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  /** Internal opaque prediction handle returned by Google Places API (New). */
  prediction: GooglePlacePrediction;
}

export type GoogleMapsErrorCode =
  | 'SSR_UNSUPPORTED'
  | 'MISSING_API_KEY'
  | 'SCRIPT_LOAD_FAILED'
  | 'AUTH_FAILURE'
  | 'INVALID_COORDINATES'
  | 'GEOCODE_NO_RESULTS'
  | 'GEOCODE_FAILED'
  | 'PLACES_FAILED'
  | 'PLACE_DETAILS_FAILED';

export class GoogleMapsError extends Error {
  readonly code: GoogleMapsErrorCode;

  constructor(code: GoogleMapsErrorCode, message: string) {
    super(message);
    this.name = 'GoogleMapsError';
    this.code = code;
  }
}

const FALLBACK_TRIGGER_ERROR_CODES: ReadonlySet<GoogleMapsErrorCode> = new Set([
  'MISSING_API_KEY',
  'SCRIPT_LOAD_FAILED',
  'AUTH_FAILURE',
  'GEOCODE_FAILED',
  'PLACES_FAILED',
  'PLACE_DETAILS_FAILED',
]);

/**
 * Returns true when an error indicates Google Maps is unavailable and the
 * storefront should enter GPS + typed-address fallback mode.
 * Intentionally excludes `GEOCODE_NO_RESULTS` and `INVALID_COORDINATES`.
 */
export function isGoogleMapsUnavailableError(err: unknown): boolean {
  return (
    err instanceof GoogleMapsError &&
    FALLBACK_TRIGGER_ERROR_CODES.has(err.code)
  );
}

// ── Minimal strict typings for Google Maps JS API (v=weekly, importLibrary) ──

interface GoogleLatLngLike {
  lat: number | (() => number);
  lng: number | (() => number);
}

interface GoogleAddressComponentLegacy {
  long_name?: string;
  short_name?: string;
  types?: string[];
}

interface GoogleAddressComponentNew {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface GoogleGeocoderResult {
  formatted_address?: string;
  address_components?: GoogleAddressComponentLegacy[];
  types?: string[];
  geometry?: {
    location_type?: string;
    location?: GoogleLatLngLike;
  };
}

interface GoogleGeocoderResponse {
  results?: GoogleGeocoderResult[];
}

interface GoogleGeocoderInstance {
  geocode(request: {
    location: { lat: number; lng: number };
  }): Promise<GoogleGeocoderResponse>;
}

interface GoogleGeocodingLibrary {
  Geocoder: new () => GoogleGeocoderInstance;
}

export interface GoogleAutocompleteSessionToken {
  readonly __brand?: 'GoogleAutocompleteSessionToken';
}

interface GoogleFormattableText {
  text?: string;
  toString?: () => string;
}

interface GooglePlaceInstance {
  formattedAddress?: string | null;
  location?: GoogleLatLngLike | null;
  addressComponents?: GoogleAddressComponentNew[] | null;
  fetchFields(options: { fields: string[] }): Promise<{ place?: GooglePlaceInstance }>;
}

interface GooglePlacePrediction {
  placeId?: string;
  text?: GoogleFormattableText;
  mainText?: GoogleFormattableText;
  secondaryText?: GoogleFormattableText;
  toPlace(): GooglePlaceInstance;
}

interface GoogleAutocompleteSuggestionEntry {
  placePrediction?: GooglePlacePrediction;
}

interface GooglePlacesLibrary {
  AutocompleteSessionToken: new () => GoogleAutocompleteSessionToken;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions(request: {
      input: string;
      sessionToken?: GoogleAutocompleteSessionToken;
      includedRegionCodes?: string[];
    }): Promise<{ suggestions?: GoogleAutocompleteSuggestionEntry[] }>;
  };
}

interface GoogleMapsNamespace {
  importLibrary(name: 'places'): Promise<GooglePlacesLibrary>;
  importLibrary(name: 'geocoding'): Promise<GoogleGeocodingLibrary>;
}

interface GoogleGlobal {
  maps?: GoogleMapsNamespace;
}

declare global {
  interface Window {
    google?: GoogleGlobal;
    gm_authFailure?: () => void;
    __meeshaaiGoogleMapsInit?: () => void;
  }
}

// ── Coordinate & Confirmed Location Integrity Helpers ────────────────────────

const LEGACY_DEFAULT_ABUJA_LAT = 9.0765;
const LEGACY_DEFAULT_ABUJA_LNG = 7.3986;

/**
 * Validates that both latitude and longitude are finite, non-zero numbers
 * within valid WGS84 bounds.
 */
export function isValidCoordinatePair(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat !== 0 &&
    lng !== 0 &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Detects the legacy hardcoded Abuja fallback coordinates (`9.0765, 7.3986`)
 * that saved addresses created before TICKET-25 may still hold.
 */
export function isLegacyDefaultCoordinatePair(
  lat: number,
  lng: number
): boolean {
  return lat === LEGACY_DEFAULT_ABUJA_LAT && lng === LEGACY_DEFAULT_ABUJA_LNG;
}

/**
 * Verifies exact (zero-tolerance) integrity between the active `(lat, lng, address)`
 * and the atomically stored `confirmedLocation` pair.
 */
export function isConfirmedLocationMatch(
  confirmed: ConfirmedLocation | null,
  lat: number,
  lng: number,
  address: string
): boolean {
  if (!confirmed || confirmed.verified !== true) return false;
  if (!isValidCoordinatePair(lat, lng)) return false;
  if (!address.trim() || !confirmed.address.trim()) return false;
  return (
    confirmed.lat === lat &&
    confirmed.lng === lng &&
    confirmed.address === address
  );
}

/**
 * Parses `NEXT_PUBLIC_PLACES_REGION_CODES` (comma-separated ISO 3166-1 alpha-2 codes).
 * Defaults to `['ng']` when unset or empty.
 */
export function getPlacesRegionCodes(): string[] {
  const raw = process.env.NEXT_PUBLIC_PLACES_REGION_CODES || '';
  const parsed = raw
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter((code) => /^[a-z]{2}$/.test(code));

  return parsed.length > 0 ? parsed : ['ng'];
}

function getGoogleMapsApiKey(): string {
  return (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();
}

export function isGoogleMapsKeyConfigured(): boolean {
  return getGoogleMapsApiKey().length > 0;
}

// ── Singleton Maps JavaScript API Loader ─────────────────────────────────────

const SCRIPT_ELEMENT_ID = 'meeshaai-google-maps-js';
const SCRIPT_LOAD_TIMEOUT_MS = 15_000;

let mapsLoaderPromise: Promise<GoogleMapsNamespace> | null = null;
let authFailureDetected = false;

/**
 * Lazily loads the Google Maps JavaScript API (`v=weekly`, `loading=async`) once per page
 * session and resolves to `window.google.maps`. Resets on failure so callers can retry.
 */
export function loadGoogleMapsApi(): Promise<GoogleMapsNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(
      new GoogleMapsError(
        'SSR_UNSUPPORTED',
        'Address lookup is only available in the browser.'
      )
    );
  }

  if (authFailureDetected) {
    console.warn('[GoogleMaps] AUTH_FAILURE: Maps JS API authentication failed.');
    return Promise.reject(
      new GoogleMapsError(
        'AUTH_FAILURE',
        "Type your delivery address below. We'll use your current location for delivery."
      )
    );
  }

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    console.warn('[GoogleMaps] MISSING_API_KEY: NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is empty.');
    return Promise.reject(
      new GoogleMapsError(
        'MISSING_API_KEY',
        "Type your delivery address below. We'll use your current location for delivery."
      )
    );
  }

  if (window.google?.maps?.importLibrary) {
    return Promise.resolve(window.google.maps);
  }

  if (mapsLoaderPromise) {
    return mapsLoaderPromise;
  }

  mapsLoaderPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    let settled = false;

    const cleanup = (removeBrokenScript: boolean) => {
      delete window.__meeshaaiGoogleMapsInit;
      if (removeBrokenScript) {
        const el = document.getElementById(SCRIPT_ELEMENT_ID);
        if (el) el.remove();
      }
    };

    const fail = (err: GoogleMapsError, removeBrokenScript = true) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      mapsLoaderPromise = null;
      cleanup(removeBrokenScript);
      reject(err);
    };

    const succeed = (maps: GoogleMapsNamespace) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      cleanup(false);
      resolve(maps);
    };

    const prevAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      authFailureDetected = true;
      prevAuthFailure?.();
      console.warn('[GoogleMaps] AUTH_FAILURE: gm_authFailure triggered.');
      fail(
        new GoogleMapsError(
          'AUTH_FAILURE',
          "Type your delivery address below. We'll use your current location for delivery."
        ),
        false
      );
    };

    const timeoutId = window.setTimeout(() => {
      console.warn('[GoogleMaps] SCRIPT_LOAD_FAILED: Timed out loading Maps JS API.');
      fail(
        new GoogleMapsError(
          'SCRIPT_LOAD_FAILED',
          "Type your delivery address below. We'll use your current location for delivery."
        )
      );
    }, SCRIPT_LOAD_TIMEOUT_MS);

    window.__meeshaaiGoogleMapsInit = () => {
      if (window.google?.maps?.importLibrary) {
        succeed(window.google.maps);
      } else {
        console.warn('[GoogleMaps] SCRIPT_LOAD_FAILED: importLibrary missing after script load.');
        fail(
          new GoogleMapsError(
            'SCRIPT_LOAD_FAILED',
            "Type your delivery address below. We'll use your current location for delivery."
          )
        );
      }
    };

    const existing = document.getElementById(SCRIPT_ELEMENT_ID);
    if (existing) {
      existing.remove();
    }

    const script = document.createElement('script');
    script.id = SCRIPT_ELEMENT_ID;
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&v=weekly&loading=async&callback=__meeshaaiGoogleMapsInit`;
    script.onerror = () => {
      console.warn('[GoogleMaps] SCRIPT_LOAD_FAILED: Failed to load Maps JS API script.');
      fail(
        new GoogleMapsError(
          'SCRIPT_LOAD_FAILED',
          "Type your delivery address below. We'll use your current location for delivery."
        )
      );
    };

    document.head.appendChild(script);
  });

  return mapsLoaderPromise;
}

async function loadPlacesLibrary(): Promise<GooglePlacesLibrary> {
  const maps = await loadGoogleMapsApi();
  return maps.importLibrary('places');
}

async function loadGeocodingLibrary(): Promise<GoogleGeocodingLibrary> {
  const maps = await loadGoogleMapsApi();
  return maps.importLibrary('geocoding');
}

// ── Address Formatting Helpers ───────────────────────────────────────────────

function readComponentValue(
  components: Array<{ long_name?: string; longText?: string; types?: string[] }>,
  acceptedTypes: string[]
): string {
  for (const type of acceptedTypes) {
    const match = components.find((c) => Array.isArray(c.types) && c.types.includes(type));
    const value = (match?.long_name || match?.longText || '').trim();
    if (value) return value;
  }
  return '';
}

/**
 * Formats Google address components in most-specific-first order:
 * `street_number`, `route`, `neighborhood`/`sublocality`, `locality`,
 * `administrative_area_level_2` (LGA), `administrative_area_level_1` (state).
 * Skips missing parts and deduplicates repeated names case-insensitively.
 */
export function formatAddressFromComponents(
  components: Array<{ long_name?: string; longText?: string; types?: string[] }> | undefined | null
): string {
  if (!Array.isArray(components) || components.length === 0) return '';

  const rawParts = [
    readComponentValue(components, ['street_number']),
    readComponentValue(components, ['route']),
    readComponentValue(components, [
      'neighborhood',
      'sublocality_level_1',
      'sublocality',
    ]),
    readComponentValue(components, ['locality']),
    readComponentValue(components, ['administrative_area_level_2']),
    readComponentValue(components, ['administrative_area_level_1']),
  ];

  const seen = new Set<string>();
  const parts: string[] = [];

  for (const part of rawParts) {
    if (!part) continue;
    const normalized = part.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    parts.push(part);
  }

  return parts.join(', ');
}

function readLatLng(loc: GoogleLatLngLike | null | undefined): { lat: number; lng: number } | null {
  if (!loc) return null;
  const lat = typeof loc.lat === 'function' ? loc.lat() : loc.lat;
  const lng = typeof loc.lng === 'function' ? loc.lng() : loc.lng;
  if (!isValidCoordinatePair(lat, lng)) return null;
  return { lat, lng };
}

function readFormattableText(field: GoogleFormattableText | undefined): string {
  if (!field) return '';
  if (typeof field.text === 'string') return field.text.trim();
  if (typeof field.toString === 'function') {
    const str = field.toString();
    return str === '[object Object]' ? '' : str.trim();
  }
  return '';
}

// ── Reverse Geocoding (GPS Allowed Flow) ─────────────────────────────────────

function hasStreetComponent(
  components: GoogleAddressComponentLegacy[] | undefined
): boolean {
  if (!Array.isArray(components) || components.length === 0) return false;
  return readComponentValue(components, ['route']).length > 0;
}

/**
 * Reverse geocodes `(lat, lng)` using Google Geocoding API without `location_type`
 * or `result_type` filters. Selects the first `ROOFTOP` result with a street when
 * available, otherwise the first `street_address` or `route` result with a street,
 * and formats the address most-specific-first from Google's address components.
 *
 * Rejects vague area-only results (no street) and throws `GoogleMapsError` on
 * failure — never invents an address.
 */
export async function reverseGeocodeCoords(lat: number, lng: number): Promise<string> {
  if (!isValidCoordinatePair(lat, lng)) {
    throw new GoogleMapsError(
      'INVALID_COORDINATES',
      'Could not verify your GPS coordinates. Please use Search address.'
    );
  }

  const geocodingLib = await loadGeocodingLibrary();
  const geocoder = new geocodingLib.Geocoder();

  let results: GoogleGeocoderResult[] = [];
  try {
    const response = await geocoder.geocode({ location: { lat, lng } });
    results = Array.isArray(response?.results) ? response.results : [];
  } catch (err: unknown) {
    if (err instanceof GoogleMapsError) throw err;
    console.warn('[GoogleMaps] GEOCODE_FAILED:', err);
    throw new GoogleMapsError(
      'GEOCODE_FAILED',
      "Type your delivery address below. We'll use your current location for delivery."
    );
  }

  if (results.length === 0) {
    throw new GoogleMapsError(
      'GEOCODE_NO_RESULTS',
      'We could not find a street address for your GPS location. Please use Search address.'
    );
  }

  // Priority 1: Exact building (ROOFTOP) with an actual street, excluding plus_code-only results
  const rooftop = results.find(
    (r) =>
      r.geometry?.location_type === 'ROOFTOP' &&
      (!Array.isArray(r.types) || !r.types.includes('plus_code')) &&
      hasStreetComponent(r.address_components)
  );

  // Priority 2: street_address or route with an actual street component
  const streetOrRoute = results.find(
    (r) =>
      Array.isArray(r.types) &&
      (r.types.includes('street_address') || r.types.includes('route')) &&
      hasStreetComponent(r.address_components)
  );

  const chosen = rooftop || streetOrRoute;
  if (!chosen) {
    throw new GoogleMapsError(
      'GEOCODE_NO_RESULTS',
      'We could only detect a general area without a street name. Please use Search address.'
    );
  }

  const fromComponents = formatAddressFromComponents(chosen.address_components);
  if (fromComponents) {
    return fromComponents;
  }

  const formattedFallback = (chosen.formatted_address || '').trim();
  if (formattedFallback) {
    return formattedFallback;
  }

  throw new GoogleMapsError(
    'GEOCODE_NO_RESULTS',
    'We could not pinpoint a street address for your location. Please use Search address.'
  );
}

// ── Places API (New) Autocomplete & Details ──────────────────────────────────

/**
 * Creates a fresh Places API (New) `AutocompleteSessionToken`.
 * Callers should reuse one token across all keystrokes of a single search and
 * discard it once `resolvePlaceSuggestion` completes.
 */
export async function createPlacesSessionToken(): Promise<GoogleAutocompleteSessionToken> {
  const placesLib = await loadPlacesLibrary();
  return new placesLib.AutocompleteSessionToken();
}

/**
 * Fetches address suggestions using Google Places API (New)
 * `AutocompleteSuggestion.fetchAutocompleteSuggestions`, restricted to
 * `NEXT_PUBLIC_PLACES_REGION_CODES` (default `['ng']`).
 */
export async function fetchAddressSuggestions(
  input: string,
  sessionToken?: GoogleAutocompleteSessionToken
): Promise<PlaceSuggestionItem[]> {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const placesLib = await loadPlacesLibrary();

  try {
    const response = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: trimmed,
      ...(sessionToken ? { sessionToken } : {}),
      includedRegionCodes: getPlacesRegionCodes(),
    });

    const rawSuggestions = Array.isArray(response?.suggestions)
      ? response.suggestions
      : [];

    const items: PlaceSuggestionItem[] = [];
    for (const entry of rawSuggestions) {
      const prediction = entry.placePrediction;
      if (!prediction || typeof prediction.toPlace !== 'function') continue;

      const fullText = readFormattableText(prediction.text);
      const mainText = readFormattableText(prediction.mainText) || fullText;
      const secondaryText = readFormattableText(prediction.secondaryText);
      const placeId = prediction.placeId || `${mainText}-${secondaryText}`;

      if (!mainText && !fullText) continue;

      items.push({
        placeId,
        mainText,
        secondaryText,
        fullText: fullText || [mainText, secondaryText].filter(Boolean).join(', '),
        prediction,
      });
    }

    return items;
  } catch (err: unknown) {
    if (err instanceof GoogleMapsError) throw err;
    console.warn('[GoogleMaps] PLACES_FAILED:', err);
    throw new GoogleMapsError(
      'PLACES_FAILED',
      "Type your delivery address below. We'll use your current location for delivery."
    );
  }
}

/**
 * Resolves a selected Places API (New) suggestion to a verified `{ lat, lng, address, verified: true, source: 'google' }`
 * pair using `place.fetchFields`.
 */
export async function resolvePlaceSuggestion(
  item: PlaceSuggestionItem
): Promise<ConfirmedLocation> {
  try {
    const place = item.prediction.toPlace();
    await place.fetchFields({
      fields: ['formattedAddress', 'location', 'addressComponents'],
    });

    const coords = readLatLng(place.location);
    if (!coords) {
      console.warn('[GoogleMaps] PLACE_DETAILS_FAILED: Place missing location coordinates.');
      throw new GoogleMapsError(
        'PLACE_DETAILS_FAILED',
        "Type your delivery address below. We'll use your current location for delivery."
      );
    }

    const formattedAddress =
      (place.formattedAddress || '').trim() ||
      formatAddressFromComponents(place.addressComponents) ||
      item.fullText.trim();

    if (!formattedAddress) {
      console.warn('[GoogleMaps] PLACE_DETAILS_FAILED: Place missing formattedAddress.');
      throw new GoogleMapsError(
        'PLACE_DETAILS_FAILED',
        "Type your delivery address below. We'll use your current location for delivery."
      );
    }

    return {
      lat: coords.lat,
      lng: coords.lng,
      address: formattedAddress,
      verified: true,
      source: 'google',
    };
  } catch (err: unknown) {
    if (err instanceof GoogleMapsError) throw err;
    console.warn('[GoogleMaps] PLACE_DETAILS_FAILED:', err);
    throw new GoogleMapsError(
      'PLACE_DETAILS_FAILED',
      "Type your delivery address below. We'll use your current location for delivery."
    );
  }
}
