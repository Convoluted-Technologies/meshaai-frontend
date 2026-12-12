'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { PresetMeal, QuoteResponse, SelectedExtra, SelectedPrepOption } from '@/lib/types';
import { resolveErrorMessage } from '@/lib/errorCodes';
import {
  buildCartLineKey,
  getDefaultPrepOptions,
  toQuoteOptionPayload,
} from '@/lib/prepOptions';
import { useRouter } from 'next/navigation';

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
  lat: number;
  lng: number;
  address: string;
  landmark: string;
  phone: string;
  note: string;
  setAddress: (val: string) => void;
  setLandmark: (val: string) => void;
  setPhone: (val: string) => void;
  setNote: (val: string) => void;
  setLat: (val: number) => void;
  setLng: (val: number) => void;
  setManualLocation: (lat: number, lng: number, address: string) => void;
  locationStatus: LocationStatus;
  requestLocation: () => void;
  fetchCatalog: (currencyOverride?: string) => void;
  handleCreateOrderAndPay: () => Promise<void>;
  isSubmitting: boolean;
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

const DEFAULT_LAT = 9.0765;
const DEFAULT_LNG = 7.3986;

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
  const router = useRouter();
  const [presets, setPresets] = useState<PresetMeal[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  // Persistent line-keyed cart in localStorage (v3)
  const [cart, setCart] = useState<Record<string, CartLineItem>>({});
  const cartLoadedRef = useRef<boolean>(false);
  const [isCartOpen, setIsCartOpenState] = useState<boolean>(false);

  // Persistent location
  const [lat, setLat] = useState<number>(0);
  const [lng, setLng] = useState<number>(0);
  const [address, setAddress] = useState<string>('');
  const [landmark, setLandmark] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [note, setNote] = useState<string>('');

  const [locationStatus, setLocationStatus] = useState<LocationStatus>('idle');

  // Fulfillment mode (NOW vs PRE_ORDER)
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>('NOW');
  const [scheduledTime, setScheduledTime] = useState<string | undefined>(undefined);

  // Currency selection
  const [currency, setCurrencyState] = useState<SupportedCurrency>('NGN');

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const latestQuoteId = React.useRef<string | null>(null);
  const [backendWakingUp, setBackendWakingUp] = useState<boolean>(false);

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
        const parsed = JSON.parse(savedLoc);
        if (parsed.lat) setLat(parsed.lat);
        if (parsed.lng) setLng(parsed.lng);
        if (parsed.address) setAddress(parsed.address);
        if (parsed.landmark) setLandmark(parsed.landmark);
        if (parsed.lat && parsed.lng) setLocationStatus('granted');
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

  // ── Save location changes to localStorage ──────────────────────────────────
  useEffect(() => {
    if (lat && lng) {
      try { localStorage.setItem(STORAGE_LOC_KEY, JSON.stringify({ lat, lng, address, landmark })); } catch { }
    }
  }, [lat, lng, address, landmark]);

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

  // ── Location permission & GPS ─────────────────────────────────────────────
  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus('unavailable');
      return;
    }
    setLocationStatus('requesting');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLat(latitude);
        setLng(longitude);
        setLocationStatus('granted');

        try {
          const res = await fetch('/api/delivery/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ latitude, longitude }),
          });
          const data = await res.json();
          if (res.ok) {
            if (data.mode) setFulfillmentMode(data.mode);
            if (data.scheduledFor?.local) setScheduledTime(data.scheduledFor.local);

            if (data.serviceable === false) {
              const reason = data.reason || 'OUT_OF_ZONE';
              if (reason === 'OUT_OF_ZONE') {
                setLocationStatus('out_of_zone');
                setQuoteError("We don't deliver to your GPS location yet. You can still order — enter your address in checkout.");
              } else if (reason === 'KITCHEN_PAUSED') {
                setQuoteError('The kitchen near you is temporarily paused. Please check back shortly.');
              } else if (reason === 'ORDERING_PAUSED') {
                setQuoteError('Ordering is temporarily closed. Please check back soon.');
              }
            }
          }
        } catch { }
      },
      (error) => {
        console.error('Location error:', error);
        // Explicitly set denied so checkout remains disabled until user provides location
        setLocationStatus('denied');
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, []);

  // Manual location setter (from Leaflet Map Picker)
  function setManualLocation(newLat: number, newLng: number, newAddress: string) {
    setLat(newLat);
    setLng(newLng);
    setAddress(newAddress);
    setLocationStatus('granted');
    try {
      localStorage.setItem(STORAGE_LOC_KEY, JSON.stringify({ lat: newLat, lng: newLng, address: newAddress, landmark }));
    } catch { }
  }

  const setIsCartOpen = useCallback((open: boolean) => {
    setIsCartOpenState(open);
    if (open && locationStatus === 'idle' && (!lat || !lng)) {
      requestLocation();
    }
  }, [locationStatus, lat, lng, requestLocation]);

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
    latestQuoteId.current = null;
    const items = Object.values(cart)
      .filter((l) => l.qty > 0)
      .map((l) => ({
        presetId: l.presetId,
        qty: l.qty,
        extras: l.extras,
        options: toQuoteOptionPayload(l.options),
      }));

    if (items.length === 0) { setQuote(null); setQuoteError(''); return; }

    // Don't run quote until we have coordinates
    if (!lat || !lng) { setQuote(null); return; }

    const timer = setTimeout(async () => {
      try {
        setQuoteError('');
        const res = await fetch('/api/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, location: { lat, lng }, currency }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.quote) {
          setQuote(data.quote);
          if (data.quoteId) latestQuoteId.current = data.quoteId;
          setLocationStatus((s) => s === 'out_of_zone' ? 'granted' : s);
        } else {
          setQuote(null);
          const errorCode = data.code || data.errorCode || '';
          if (errorCode === 'OUT_OF_ZONE') {
            setLocationStatus('out_of_zone');
            setQuoteError("We don't deliver to your current location yet. You can still place an order — just enter your address manually in checkout.");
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
        setQuoteError('Network error calculating quote. Please try again.');
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [cart, lat, lng, currency]);

  async function handleCreateOrderAndPay() {
    const items = Object.values(cart)
      .filter((l) => l.qty > 0)
      .map((l) => ({
        presetId: l.presetId,
        qty: l.qty,
        extras: l.extras,
        options: toQuoteOptionPayload(l.options),
      }));

    if (items.length === 0) return;

    const resolvedLat = lat || DEFAULT_LAT;
    const resolvedLng = lng || DEFAULT_LNG;

    setIsSubmitting(true);
    try {
      const idempotencyKey = `idem_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const orderRes = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          phone,
          items,
          location: { lat: resolvedLat, lng: resolvedLng, address, landmark },
          note,
          ...(latestQuoteId.current ? { quoteId: latestQuoteId.current } : {}),
        }),
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        alert(resolveErrorMessage(orderData, 'Failed to create order'));
        setIsSubmitting(false);
        return;
      }
      const createdOrder = orderData.order;
      const payRes = await fetch('/api/payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderCode: createdOrder.code }),
      });
      const payData = await payRes.json();
      if (payRes.ok && payData.checkoutUrl) {
        window.location.href = payData.checkoutUrl;
      } else {
        router.push(`/profile`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      alert('Error: ' + msg);
    } finally {
      setIsSubmitting(false);
    }
  }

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
      quote, quoteError,
      lat, lng, address, landmark, phone, note,
      setAddress, setLandmark, setPhone, setNote, setLat, setLng,
      setManualLocation,
      locationStatus, requestLocation,
      fetchCatalog, handleCreateOrderAndPay, isSubmitting,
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
