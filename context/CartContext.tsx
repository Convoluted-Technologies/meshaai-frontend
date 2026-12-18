'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { PresetMeal, QuoteResponse, SelectedExtra, SelectedPrepOption } from '@/lib/types';
import { resolveErrorMessage } from '@/lib/errorCodes';
import {
  buildCartLineKey,
  getDefaultPrepOptions,
  toQuoteOptionPayload,
} from '@/lib/prepOptions';
import {
  ConfirmedLocation,
  ConfirmedLocationSource,
  GoogleMapsError,
  MANUAL_ADDRESS_MIN_LENGTH,
  isConfirmedLocationMatch,
  isGoogleMapsKeyConfigured,
  isGoogleMapsUnavailableError,
  isValidCoordinatePair,
  reverseGeocodeCoords,
} from '@/lib/googleMaps';

export interface CartLineItem {
  presetId: string;
  qty: number;
  extras: SelectedExtra[];
  options: SelectedPrepOption[];
}

export type SupportedCurrency = 'NGN' | 'USD' | 'GBP' | 'EUR' | 'CAD' | 'GHS' | 'KES';

// Currency symbols for fallback formatting only
const CURRENCY_SYMBOLS: Record<SupportedCurrency, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  CAD: 'CA$',
  GHS: 'GH₵',
  KES: 'KSh ',
};

export type LocationStatus =
  | 'idle'        // not yet requested
  | 'requesting'  // browser permission prompt showing
  | 'granted'     // have coords
  | 'denied'      // user denied
  | 'unavailable' // browser doesn't support / error
  | 'out_of_zone';// coords obtained but backend says out of zone

export type FulfillmentMode = 'NOW' | 'PRE_ORDER';

interface CartContextType {
  presets: PresetMeal[];
  loadingCatalog: boolean;
  backendWakingUp: boolean;
  cart: Record<string, CartLineItem>;
  totalCartCount: number;
  getPresetCartQty: (presetId: string) => number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  addToCart: (
    presetId: string,
    qty: number,
    extras: SelectedExtra[],
    options?: SelectedPrepOption[]
  ) => void;
  updateQuantity: (lineKey: string, delta: number) => void;
  removeFromCart: (lineKey: string) => void;
  clearCart: () => void;
  quote: QuoteResponse | null;
  quoteError: string;
  quoteErrorCode: string;
  refreshQuote: () => void;
  lat: number;
  lng: number;
  address: string;
  confirmedLocation: ConfirmedLocation | null;
  locationVerified: boolean;
  resolvingAddress: boolean;
  locationError: string;
  needsLegacyLocationConfirmation: boolean;
  googleMapsUnavailable: boolean;
  pendingGpsCoords: { lat: number; lng: number } | null;
  markGoogleMapsUnavailable: (reason?: string) => void;
  clearLocationError: () => void;
  landmark: string;
  phone: string;
  note: string;
  setAddress: (val: string) => void;
  setLandmark: (val: string) => void;
  setPhone: (val: string) => void;
  setNote: (val: string) => void;
  setLat: (val: number) => void;
  setLng: (val: number) => void;
  setManualLocation: (
    lat: number,
    lng: number,
    address: string,
    source?: ConfirmedLocationSource
  ) => void;
  locationStatus: LocationStatus;
  requestLocation: () => void;
  fetchCatalog: (currencyOverride?: string) => void;
  formatNGN: (kobo: number) => string;
  /** Returns the backend-formatted price string (e.g. "£3.50") for a preset by id,
   *  or falls back to kobo-based formatting if preset not found. */
  formatPrice: (kobo: number, presetId?: string) => string;
  currency: SupportedCurrency;
  setCurrency: (c: SupportedCurrency) => void;
  fulfillmentMode: FulfillmentMode;
  scheduledTime?: string;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const STORAGE_CART_KEY = 'meeshaai_cart_v3';
const LEGACY_STORAGE_CART_KEY_V2 = 'meeshaai_cart_v2';
const STORAGE_LOC_KEY = 'meeshaai_loc_v2';
const STORAGE_CURRENCY_KEY = 'meeshaai_currency_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely normalizes stored v3 cart JSON into a canonical line-keyed map.
 */
function normalizeV3Cart(raw: unknown): Record<string, CartLineItem> {
  if (!isRecord(raw)) return {};
  const normalized: Record<string, CartLineItem> = {};

  for (const value of Object.values(raw)) {
    if (!isRecord(value)) continue;
    const presetId = typeof value.presetId === 'string' ? value.presetId.trim() : '';
    const qty = typeof value.qty === 'number' && Number.isFinite(value.qty) ? Math.floor(value.qty) : 0;
    if (!presetId || qty <= 0) continue;

    const extras: SelectedExtra[] = Array.isArray(value.extras) ? (value.extras as SelectedExtra[]) : [];
    const options: SelectedPrepOption[] = Array.isArray(value.options)
      ? (value.options as SelectedPrepOption[]).filter(
          (o) => o && typeof o.groupId === 'string' && typeof o.optionId === 'string'
        )
      : [];

    const lineKey = buildCartLineKey(presetId, extras, options);
    const existing = normalized[lineKey];
    if (existing) {
      normalized[lineKey] = { ...existing, qty: existing.qty + qty };
    } else {
      normalized[lineKey] = { presetId, qty, extras, options };
    }
  }

  return normalized;
}

/**
 * Converts a legacy `meeshaai_cart_v2` map (`{ [presetId]: { qty, extras } }`)
 * into `meeshaai_cart_v3` format with `options: []`. Once the catalog loads,
 * default options for presets with `optionGroups` are backfilled and re-keyed.
 */
function migrateV2CartToV3(raw: unknown): Record<string, CartLineItem> {
  if (!isRecord(raw)) return {};
  const migrated: Record<string, CartLineItem> = {};

  for (const [presetId, value] of Object.entries(raw)) {
    if (!presetId || !isRecord(value)) continue;
    const qty = typeof value.qty === 'number' && Number.isFinite(value.qty) ? Math.floor(value.qty) : 0;
    if (qty <= 0) continue;

    const extras: SelectedExtra[] = Array.isArray(value.extras) ? (value.extras as SelectedExtra[]) : [];
    const options: SelectedPrepOption[] = [];
    const lineKey = buildCartLineKey(presetId, extras, options);
    const existing = migrated[lineKey];
    if (existing) {
      migrated[lineKey] = { ...existing, qty: existing.qty + qty };
    } else {
      migrated[lineKey] = { presetId, qty, extras, options };
    }
  }

  return migrated;
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [presets, setPresets] = useState<PresetMeal[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  // Persistent line-keyed cart in localStorage (v3)
  const [cart, setCart] = useState<Record<string, CartLineItem>>({});
  const cartLoadedRef = useRef<boolean>(false);
  const [isCartOpen, setIsCartOpenState] = useState<boolean>(false);

  // Persistent confirmed location (lat, lng, address are written atomically as a verified pair)
  const [lat, setLatState] = useState<number>(0);
  const [lng, setLngState] = useState<number>(0);
  const [address, setAddressState] = useState<string>('');
  const [confirmedLocation, setConfirmedLocation] = useState<ConfirmedLocation | null>(null);
  const [resolvingAddress, setResolvingAddress] = useState<boolean>(false);
  const [locationError, setLocationError] = useState<string>('');
  const [needsLegacyLocationConfirmation, setNeedsLegacyLocationConfirmation] =
    useState<boolean>(false);
  const [googleMapsUnavailable, setGoogleMapsUnavailable] = useState<boolean>(
    () => !isGoogleMapsKeyConfigured()
  );
  const [pendingGpsCoords, setPendingGpsCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [landmark, setLandmark] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [note, setNote] = useState<string>('');

  const [locationStatus, setLocationStatus] = useState<LocationStatus>('idle');
  // Sequence counter preventing stale GPS/reverse-geocode responses from overwriting newer selections
  const locationRequestSeqRef = useRef<number>(0);
  const landmarkRef = useRef<string>('');
  const googleMapsUnavailableRef = useRef<boolean>(googleMapsUnavailable);
  useEffect(() => {
    landmarkRef.current = landmark;
  }, [landmark]);
  useEffect(() => {
    googleMapsUnavailableRef.current = googleMapsUnavailable;
  }, [googleMapsUnavailable]);

  const markGoogleMapsUnavailable = useCallback((reason?: string) => {
    if (reason) {
      console.warn('[CartContext] Switching to GPS + typed-address fallback:', reason);
    }
    googleMapsUnavailableRef.current = true;
    setGoogleMapsUnavailable(true);
    setLocationError('');
  }, []);

  // Direct single-field setters always invalidate the confirmed pair so address and coords can never drift
  const setLat = useCallback((val: number) => {
    setLatState(val);
    setConfirmedLocation(null);
  }, []);

  const setLng = useCallback((val: number) => {
    setLngState(val);
    setConfirmedLocation(null);
  }, []);

  const setAddress = useCallback((val: string) => {
    setAddressState(val);
    setConfirmedLocation(null);
  }, []);

  const clearLocationError = useCallback(() => {
    setLocationError('');
  }, []);

  const locationVerified = isConfirmedLocationMatch(
    confirmedLocation,
    lat,
    lng,
    address
  );

  // Fulfillment mode (NOW vs PRE_ORDER)
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>('NOW');
  const [scheduledTime, setScheduledTime] = useState<string | undefined>(undefined);

  // Currency selection
  const [currency, setCurrencyState] = useState<SupportedCurrency>('NGN');

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string>('');
  const [quoteErrorCode, setQuoteErrorCode] = useState<string>('');
  const [quoteRevision, setQuoteRevision] = useState<number>(0);
  const [backendWakingUp, setBackendWakingUp] = useState<boolean>(false);

  const refreshQuote = useCallback(() => {
    setQuoteRevision((prev) => prev + 1);
  }, []);

  // ── Load cached cart (with v2 → v3 migration), location, and currency on mount ──
  useEffect(() => {
    try {
      const savedV3 = localStorage.getItem(STORAGE_CART_KEY);
      if (savedV3) {
        const parsedV3: unknown = JSON.parse(savedV3);
        setCart(normalizeV3Cart(parsedV3));
      } else {
        const savedV2 = localStorage.getItem(LEGACY_STORAGE_CART_KEY_V2);
        if (savedV2) {
          const parsedV2: unknown = JSON.parse(savedV2);
          const migrated = migrateV2CartToV3(parsedV2);
          setCart(migrated);
          try {
            localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(migrated));
            localStorage.removeItem(LEGACY_STORAGE_CART_KEY_V2);
          } catch { }
        }
      }
      cartLoadedRef.current = true;

      const savedLoc = localStorage.getItem(STORAGE_LOC_KEY);
      if (savedLoc) {
        const parsed: unknown = JSON.parse(savedLoc);
        if (isRecord(parsed)) {
          if (typeof parsed.landmark === 'string' && parsed.landmark) {
            setLandmark(parsed.landmark);
          }

          const storedLat = parsed.lat;
          const storedLng = parsed.lng;
          const storedAddress =
            typeof parsed.address === 'string' ? parsed.address.trim() : '';

          // Only restore as confirmed when explicitly verified and structurally valid;
          // legacy records without `verified: true` stay unconfirmed until verified once.
          if (
            parsed.verified === true &&
            isValidCoordinatePair(storedLat, storedLng) &&
            storedAddress.length > 0
          ) {
            const storedSource: ConfirmedLocationSource =
              parsed.source === 'manual' ? 'manual' : 'google';
            const verifiedPair: ConfirmedLocation = {
              lat: storedLat as number,
              lng: storedLng as number,
              address: storedAddress,
              verified: true,
              source: storedSource,
            };
            setLatState(verifiedPair.lat);
            setLngState(verifiedPair.lng);
            setAddressState(verifiedPair.address);
            setConfirmedLocation(verifiedPair);
            setLocationStatus('granted');
          } else if (storedLat || storedLng || storedAddress) {
            setNeedsLegacyLocationConfirmation(true);
          }
        }
      }
      // Load saved currency preference and fetch catalog with it
      const savedCurr = localStorage.getItem(STORAGE_CURRENCY_KEY) as SupportedCurrency;
      if (savedCurr && CURRENCY_SYMBOLS[savedCurr]) {
        setCurrencyState(savedCurr);
        fetchCatalog(savedCurr);
      } else {
        // No saved preference — let backend resolve via geo-IP
        fetchCatalog();
      }
    } catch {
      cartLoadedRef.current = true;
      fetchCatalog();
    }
  }, []);

  // ── Backfill default prep options onto migrated/empty-options lines once presets load ──
  // Re-computes each line's canonical key and merges quantities if a matching default
  // line already exists, preventing duplicate lines that both display Fried · Toasted.
  useEffect(() => {
    if (presets.length === 0) return;

    const presetById = new Map<string, PresetMeal>();
    for (const p of presets) {
      presetById.set(p.id, p);
    }

    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setCart((prev) => {
        const entries = Object.entries(prev);
        if (entries.length === 0) return prev;

        let changed = false;
        const nextCart: Record<string, CartLineItem> = {};

        for (const [existingKey, line] of entries) {
          if (line.options.length === 0) {
            const preset = presetById.get(line.presetId);
            const defaults = preset ? getDefaultPrepOptions(preset.optionGroups) : [];
            if (defaults.length > 0) {
              changed = true;
              const nextKey = buildCartLineKey(line.presetId, line.extras, defaults);
              const already = nextCart[nextKey];
              if (already) {
                nextCart[nextKey] = {
                  ...already,
                  qty: already.qty + line.qty,
                };
              } else {
                nextCart[nextKey] = {
                  ...line,
                  options: defaults,
                };
              }
              continue;
            }
          }

          const already = nextCart[existingKey];
          if (already) {
            changed = true;
            nextCart[existingKey] = {
              ...already,
              qty: already.qty + line.qty,
            };
          } else {
            nextCart[existingKey] = line;
          }
        }

        return changed ? nextCart : prev;
      });
    });

    return () => {
      active = false;
    };
  }, [presets]);

  // ── Save cart changes to localStorage (only after initial load/migration) ──
  useEffect(() => {
    if (!cartLoadedRef.current) return;
    try { localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(cart)); } catch { }
  }, [cart]);

  // ── Persist only confirmed (verified) location pairs to localStorage ────────
  useEffect(() => {
    if (
      confirmedLocation &&
      isConfirmedLocationMatch(confirmedLocation, lat, lng, address)
    ) {
      try {
        localStorage.setItem(
          STORAGE_LOC_KEY,
          JSON.stringify({
            lat,
            lng,
            address,
            landmark,
            verified: true,
            source: confirmedLocation.source,
          })
        );
      } catch { }
    }
  }, [confirmedLocation, lat, lng, address, landmark]);

  function setCurrency(c: SupportedCurrency) {
    setCurrencyState(c);
    try { localStorage.setItem(STORAGE_CURRENCY_KEY, c); } catch { }
    // Re-fetch catalog with the chosen currency so backend sends correct formatted prices
    fetchCatalog(c);
  }

  async function fetchCatalog(currencyOverride?: string) {
    setLoadingCatalog(true);
    setBackendWakingUp(false);
    const MAX_RETRIES = 3;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 30_000);
        const url = currencyOverride ? `/api/catalog?currency=${currencyOverride}` : '/api/catalog';
        const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(tid));
        const data = await res.json();
        if (data.presets && data.presets.length > 0) {
          setPresets(data.presets);
          // Auto-set currency from what the backend resolved (geo-IP or override)
          if (data.currency && CURRENCY_SYMBOLS[data.currency as SupportedCurrency]) {
            setCurrencyState(data.currency as SupportedCurrency);
            try { localStorage.setItem(STORAGE_CURRENCY_KEY, data.currency); } catch { }
          }
          setBackendWakingUp(false);
          setLoadingCatalog(false);
          return;
        }
        if (res.status === 504 || !data.presets) {
          setBackendWakingUp(true);
          if (attempt < MAX_RETRIES) {
            await new Promise((r) => setTimeout(r, 3000 * attempt));
            continue;
          }
        }
      } catch {
        if (attempt < MAX_RETRIES) {
          setBackendWakingUp(true);
          await new Promise((r) => setTimeout(r, 3000 * attempt));
          continue;
        }
      }
    }
    setLoadingCatalog(false);
  }

  /**
   * Atomically commits a verified `(lat, lng, address)` pair (`source: "google"` or
   * fallback `"manual"`) as the active confirmed location, invalidating any in-flight GPS lookup.
   */
  const setManualLocation = useCallback(
    (
      newLat: number,
      newLng: number,
      newAddress: string,
      source: ConfirmedLocationSource = 'google'
    ) => {
      const cleanAddress = newAddress.trim();
      if (!isValidCoordinatePair(newLat, newLng) || !cleanAddress) {
        return;
      }
      if (source === 'manual' && cleanAddress.length < MANUAL_ADDRESS_MIN_LENGTH) {
        return;
      }

      // Cancel any older GPS / reverse-geocode lookup still in flight
      locationRequestSeqRef.current += 1;

      const verifiedPair: ConfirmedLocation = {
        lat: newLat,
        lng: newLng,
        address: cleanAddress,
        verified: true,
        source,
      };

      setLatState(newLat);
      setLngState(newLng);
      setAddressState(cleanAddress);
      setConfirmedLocation(verifiedPair);
      setPendingGpsCoords(null);
      setResolvingAddress(false);
      setLocationError('');
      setNeedsLegacyLocationConfirmation(false);
      setLocationStatus('granted');
      setQuote(null);
      setQuoteError('');
      setQuoteErrorCode('');

      try {
        localStorage.setItem(
          STORAGE_LOC_KEY,
          JSON.stringify({
            lat: newLat,
            lng: newLng,
            address: cleanAddress,
            landmark: landmarkRef.current,
            verified: true,
            source,
          })
        );
      } catch { }
    },
    []
  );

  // ── Location permission, GPS & Google reverse geocoding ───────────────────
  const MAX_GPS_ACCURACY_METERS = 100;

  const requestLocation = useCallback(() => {
    const reqSeq = ++locationRequestSeqRef.current;
    setLocationError('');

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPendingGpsCoords(null);
      setResolvingAddress(false);
      setLocationStatus('unavailable');
      setLocationError(
        googleMapsUnavailableRef.current
          ? 'Allow location access so we can find you, then type your address.'
          : 'This device cannot share its location automatically. Use Search address instead.'
      );
      return;
    }

    setLocationStatus('requesting');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (reqSeq !== locationRequestSeqRef.current) return;

        const { latitude, longitude, accuracy } = pos.coords;
        if (!isValidCoordinatePair(latitude, longitude)) {
          setLatState(0);
          setLngState(0);
          setAddressState('');
          setConfirmedLocation(null);
          setPendingGpsCoords(null);
          setResolvingAddress(false);
          setLocationStatus('unavailable');
          setLocationError(
            googleMapsUnavailableRef.current
              ? 'Could not read your GPS coordinates. Please try again.'
              : 'Could not read a valid GPS position. Use Search address to set your delivery location.'
          );
          return;
        }

        // Reject imprecise GPS/IP/Wi-Fi fixes (>100m accuracy) in both normal and fallback modes
        if (
          typeof accuracy === 'number' &&
          Number.isFinite(accuracy) &&
          accuracy > MAX_GPS_ACCURACY_METERS
        ) {
          setLatState(0);
          setLngState(0);
          setAddressState('');
          setConfirmedLocation(null);
          setPendingGpsCoords(null);
          setResolvingAddress(false);
          setLocationStatus('unavailable');
          setLocationError(
            googleMapsUnavailableRef.current
              ? 'Your GPS signal is not accurate enough yet. Move to a clearer spot and try again.'
              : 'Your detected location is not accurate enough for delivery. Please use Search address.'
          );
          return;
        }

        // If Google Maps is already known unavailable this session, skip reverse geocode and
        // keep the accurate GPS coordinates so the customer can type their address directly.
        if (googleMapsUnavailableRef.current) {
          console.warn(
            '[CartContext] Google Maps unavailable; keeping GPS coordinates for typed-address fallback.'
          );
          setLatState(latitude);
          setLngState(longitude);
          setAddressState('');
          setConfirmedLocation(null);
          setPendingGpsCoords({ lat: latitude, lng: longitude });
          setResolvingAddress(false);
          setLocationError('');
          setLocationStatus('granted');
          return;
        }

        setResolvingAddress(true);

        let resolvedAddress = '';
        try {
          resolvedAddress = await reverseGeocodeCoords(latitude, longitude);
        } catch (err: unknown) {
          if (reqSeq !== locationRequestSeqRef.current) return;

          // Google service unavailable -> keep GPS (lat, lng) and enter typed-address fallback
          if (isGoogleMapsUnavailableError(err)) {
            console.warn(
              '[CartContext] Reverse geocoding unavailable; entering GPS + typed-address fallback:',
              err
            );
            googleMapsUnavailableRef.current = true;
            setGoogleMapsUnavailable(true);
            setLatState(latitude);
            setLngState(longitude);
            setAddressState('');
            setConfirmedLocation(null);
            setPendingGpsCoords({ lat: latitude, lng: longitude });
            setResolvingAddress(false);
            setLocationError('');
            setLocationStatus('granted');
            return;
          }

          // GEOCODE_NO_RESULTS or INVALID_COORDINATES -> keep TICKET-25 behavior (Search address)
          setLatState(0);
          setLngState(0);
          setAddressState('');
          setConfirmedLocation(null);
          setPendingGpsCoords(null);
          setResolvingAddress(false);
          setLocationStatus('unavailable');
          setLocationError(
            err instanceof GoogleMapsError || err instanceof Error
              ? err.message
              : 'Could not determine your street address automatically. Please use Search address.'
          );
          return;
        }

        if (reqSeq !== locationRequestSeqRef.current) return;

        // Atomically commit the verified GPS + Google reverse-geocoded address pair
        const verifiedPair: ConfirmedLocation = {
          lat: latitude,
          lng: longitude,
          address: resolvedAddress,
          verified: true,
          source: 'google',
        };
        setLatState(latitude);
        setLngState(longitude);
        setAddressState(resolvedAddress);
        setConfirmedLocation(verifiedPair);
        setPendingGpsCoords(null);
        setResolvingAddress(false);
        setLocationError('');
        setNeedsLegacyLocationConfirmation(false);
        setLocationStatus('granted');

        try {
          localStorage.setItem(
            STORAGE_LOC_KEY,
            JSON.stringify({
              lat: latitude,
              lng: longitude,
              address: resolvedAddress,
              landmark: landmarkRef.current,
              verified: true,
              source: 'google',
            })
          );
        } catch { }

        try {
          const res = await fetch('/api/delivery/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ latitude, longitude }),
          });
          if (reqSeq !== locationRequestSeqRef.current) return;

          const data = await res.json();
          if (res.ok) {
            if (data.mode) setFulfillmentMode(data.mode);
            if (data.scheduledFor?.local) setScheduledTime(data.scheduledFor.local);

            if (data.serviceable === false) {
              const reason = data.reason || 'OUT_OF_ZONE';
              setQuoteErrorCode(reason);
              if (reason === 'OUT_OF_ZONE') {
                setLocationStatus('out_of_zone');
                setQuoteError(
                  "We don't deliver to this location yet. Use Search address to pick a delivery address in our service area."
                );
              } else if (reason === 'KITCHEN_PAUSED') {
                setQuoteError(
                  'The kitchen near you is temporarily paused. Please check back shortly.'
                );
              } else if (reason === 'ORDERING_PAUSED') {
                setQuoteError('Ordering is temporarily closed. Please check back soon.');
              }
            } else {
              setQuoteErrorCode('');
            }
          }
        } catch { }
      },
      (error) => {
        if (reqSeq !== locationRequestSeqRef.current) return;
        console.warn('Location error:', error);
        setPendingGpsCoords(null);
        setResolvingAddress(false);
        setLocationStatus('denied');
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, []);

  const setIsCartOpen = useCallback((open: boolean) => {
    setIsCartOpenState(open);
    if (open && locationStatus === 'idle' && !locationVerified) {
      requestLocation();
    }
  }, [locationStatus, locationVerified, requestLocation]);

  const totalCartCount = Object.values(cart).reduce((sum, item) => sum + item.qty, 0);

  const getPresetCartQty = useCallback(
    (presetId: string) =>
      Object.values(cart).reduce(
        (sum, line) => (line.presetId === presetId ? sum + line.qty : sum),
        0
      ),
    [cart]
  );

  function addToCart(
    presetId: string,
    qty: number,
    extras: SelectedExtra[],
    options: SelectedPrepOption[] = []
  ) {
    if (qty <= 0) return;
    const lineKey = buildCartLineKey(presetId, extras, options);
    setCart((prev) => {
      const existing = prev[lineKey];
      if (existing) {
        return {
          ...prev,
          [lineKey]: {
            ...existing,
            qty: existing.qty + qty,
          },
        };
      }
      return {
        ...prev,
        [lineKey]: {
          presetId,
          qty,
          extras,
          options,
        },
      };
    });
  }

  function updateQuantity(lineKey: string, delta: number) {
    setCart((prev) => {
      const current = prev[lineKey];
      if (!current) return prev;
      const next = Math.max(0, current.qty + delta);
      if (next === 0) {
        const c = { ...prev };
        delete c[lineKey];
        return c;
      }
      return { ...prev, [lineKey]: { ...current, qty: next } };
    });
  }

  function removeFromCart(lineKey: string) {
    setCart((prev) => {
      const c = { ...prev };
      delete c[lineKey];
      return c;
    });
  }

  function clearCart() {
    setCart({});
    try {
      localStorage.removeItem(STORAGE_CART_KEY);
      localStorage.removeItem(LEGACY_STORAGE_CART_KEY_V2);
    } catch { }
  }

  // ── Debounced quote ───────────────────────────────────────────────────────
  useEffect(() => {
    const items = Object.values(cart)
      .filter((l) => l.qty > 0)
      .map((l) => ({
        presetId: l.presetId,
        qty: l.qty,
        extras: l.extras,
        options: toQuoteOptionPayload(l.options),
      }));

    if (items.length === 0) { setQuote(null); setQuoteError(''); setQuoteErrorCode(''); return; }

    // Don't run quote until we have a confirmed coordinate pair
    if (!locationVerified) { setQuote(null); setQuoteErrorCode(''); return; }

    const timer = setTimeout(async () => {
      try {
        setQuoteError('');
        setQuoteErrorCode('');
        const res = await fetch('/api/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, location: { lat, lng }, currency }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.quote) {
          setQuote(data.quote);
          setQuoteErrorCode('');
          if (data.quote.mode === 'NOW' || data.quote.mode === 'PRE_ORDER') {
            setFulfillmentMode(data.quote.mode);
          }
          if (data.quote.scheduledFor?.local) {
            setScheduledTime(data.quote.scheduledFor.local);
          }
          setLocationStatus((s) => s === 'out_of_zone' ? 'granted' : s);
        } else {
          setQuote(null);
          const errorCode = data.code || data.errorCode || '';
          setQuoteErrorCode(errorCode);
          if (errorCode === 'OUT_OF_ZONE') {
            setLocationStatus('out_of_zone');
            setQuoteError(
              googleMapsUnavailableRef.current
                ? "We don't deliver to your current location yet."
                : "We don't deliver to this location yet. Use Search address to pick a delivery address in our service area."
            );
          } else if (errorCode === 'KITCHEN_PAUSED') {
            setQuoteError('The kitchen serving your area is temporarily paused. Please check back shortly.');
          } else if (errorCode === 'ORDERING_PAUSED') {
            setQuoteError('Ordering is temporarily closed. Please check back soon.');
          } else if (errorCode === 'PRESET_NOT_FOUND' || errorCode === 'PRESET_UNAVAILABLE') {
            setQuoteError('One or more items in your cart is currently unavailable.');
          } else {
            setQuoteError(resolveErrorMessage(data, 'Unable to calculate delivery quote.'));
          }
        }
      } catch {
        setQuoteErrorCode('NETWORK_ERROR');
        setQuoteError('Network error calculating quote. Please try again.');
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [cart, lat, lng, locationVerified, currency, quoteRevision]);

  // ── Multi-currency price formatting ───────────────────────────────────────
  const formatNGN = useCallback((kobo: number) => `₦${(kobo / 100).toLocaleString()}`, []);

  /**
   * formatPrice: returns the backend-formatted price string.
   * Since presets already carry priceFormatted from the backend (geo-IP resolved),
   * we prefer that. The kobo param is a fallback for cart totals not tied to a preset.
   */
  const formatPrice = useCallback((kobo: number, presetId?: string) => {
    // If called with a presetId, find the preset and use its backend-formatted price
    if (presetId) {
      const preset = presets.find((p) => p.id === presetId);
      if (preset?.priceFormatted) return preset.priceFormatted;
    }
    // Fallback: format with current currency symbol
    const symbol = CURRENCY_SYMBOLS[currency] || '₦';
    if (currency === 'NGN') {
      return `${symbol}${(kobo / 100).toLocaleString()}`;
    }
    const val = kobo / 100;
    return `${symbol}${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }, [presets, currency]);

  return (
    <CartContext.Provider value={{
      presets, loadingCatalog, backendWakingUp,
      cart, totalCartCount, getPresetCartQty, isCartOpen, setIsCartOpen,
      addToCart, updateQuantity, removeFromCart, clearCart,
      quote, quoteError, quoteErrorCode, refreshQuote,
      lat, lng, address, confirmedLocation, locationVerified,
      resolvingAddress, locationError, needsLegacyLocationConfirmation,
      googleMapsUnavailable, pendingGpsCoords, markGoogleMapsUnavailable,
      clearLocationError,
      landmark, phone, note,
      setAddress, setLandmark, setPhone, setNote, setLat, setLng,
      setManualLocation,
      locationStatus, requestLocation,
      fetchCatalog,
      formatNGN, formatPrice,
      currency, setCurrency,
      fulfillmentMode, scheduledTime,
    }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within a CartProvider');
  return context;
}
