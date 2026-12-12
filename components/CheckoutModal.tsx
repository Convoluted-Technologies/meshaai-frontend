"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  X,
  Zap,
  KeyRound,
  BadgeCheck,
  MapPin,
  Map as MapIcon,
  Lock,
  CreditCard,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Phone,
  User,
  Landmark,
  StickyNote,
} from "lucide-react";
import { useCart } from "@/context/CartContext";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  formatPrepOptionsLabel,
  toQuoteOptionPayload,
} from "@/lib/prepOptions";
import {
  getStoredCustomerSession,
  storeCustomerSession,
  CustomerSession,
} from "@/lib/api/backendClient";

const LeafletMapPicker = dynamic(
  () => import("@/components/LeafletMapPicker"),
  {
    ssr: false,
    loading: () => (
      <div className="h-64 animate-pulse rounded-2xl bg-neutral-100 grid place-items-center text-xs text-neutral-400">
        Loading map…
      </div>
    ),
  },
);

interface SavedLocationItem {
  id?: string;
  label?: string;
  address: string;
  landmark?: string;
  latitude?: number;
  longitude?: number;
}

interface Props {
  onClose: () => void;
  onSuccess?: () => void;
}

type AuthTab = "guest" | "login";
type Step = "form" | "submitting" | "done";

const inputCls =
  "w-full rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-900 ring-1 ring-neutral-200 outline-none transition placeholder:text-neutral-400 focus:bg-white focus:ring-2 focus:ring-[#e31b23]/50 disabled:opacity-60";

// A phone number needs at least this many digits before we ask for confirmation
const MIN_PHONE_DIGITS = 10;

function Field({
  label,
  icon: Icon,
  hint,
  children,
}: {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-1.5 text-sm font-semibold text-neutral-800">
        {Icon && <Icon className="h-4 w-4 text-neutral-400" />}
        {label}
        {hint && (
          <span className="text-xs font-normal text-neutral-400">{hint}</span>
        )}
      </label>
      {children}
    </div>
  );
}

export default function CheckoutModal({ onClose }: Props) {
  const router = useRouter();
  const {
    cart,
    quote,
    refreshQuote,
    currency,
    formatPrice,
    lat,
    lng,
    address: cartAddress,
    landmark: cartLandmark,
    phone: cartPhone,
    setLat,
    setLng,
    setAddress,
    setLandmark,
    setPhone,
    setNote,
  } = useCart();

  const [session, setSession] = useState<CustomerSession | null>(null);
  const [authTab, setAuthTab] = useState<AuthTab>("guest");

  const [name, setName] = useState("");
  const [phone, setPhoneLocal] = useState("");
  const [address, setAddressLocal] = useState("");
  const [landmark, setLandmarkLocal] = useState("");
  const [note, setNoteLocal] = useState("");

  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");

  // Customer confirms riders can reach them on this number (replaces OTP for now)
  const [phoneConfirmed, setPhoneConfirmed] = useState(false);

  const [savedAddresses, setSavedAddresses] = useState<SavedLocationItem[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("custom");
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const [showMapPicker, setShowMapPicker] = useState(false);

  const [step, setStep] = useState<Step>("form");
  const [submitError, setSubmitError] = useState("");
  const [pendingOrder, setPendingOrder] = useState<{
    code: string;
    phone: string;
  } | null>(null);
  const draftIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );

  // Hold a single Idempotency-Key across transient retries until cart, address, coords, currency, or quoteId change
  const cartFingerprint = useMemo(() => {
    return Object.entries(cart)
      .filter(([, l]) => l.qty > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, l]) => `${k}:${l.qty}`)
      .join("|");
  }, [cart]);

  const draftFingerprint = useMemo(() => {
    return `${cartFingerprint}::${lat}::${lng}::${address.trim()}::${quote?.quoteId || ""}::${currency}`;
  }, [cartFingerprint, lat, lng, address, quote?.quoteId, currency]);

  const lastCartFingerprintRef = useRef<string>(cartFingerprint);

  useEffect(() => {
    if (draftIdempotencyRef.current?.fingerprint !== draftFingerprint) {
      const nextKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      draftIdempotencyRef.current = {
        fingerprint: draftFingerprint,
        key: nextKey,
      };
    }
    if (lastCartFingerprintRef.current !== cartFingerprint) {
      lastCartFingerprintRef.current = cartFingerprint;
      queueMicrotask(() => setPendingOrder(null));
    }
  }, [draftFingerprint, cartFingerprint]);

  const isFormLocked = step === "submitting";
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneLooksValid = phoneDigits.length >= MIN_PHONE_DIGITS;
  const canPay = phoneLooksValid && phoneConfirmed;
  const totalLabel = quote
    ? quote.grandTotalFormatted || formatPrice(quote.grandTotalKobo)
    : "";

  useEffect(() => {
    const s = getStoredCustomerSession();
    if (s && s.token) {
      setSession(s);
      if (s.name) setName(s.name);
      if (s.phone) setPhoneLocal(s.phone);
      if (s.address) setAddressLocal(s.address);
      if (s.landmark) setLandmarkLocal(s.landmark);
      fetchSavedAddresses(s.token);
    } else {
      if (cartPhone) setPhoneLocal(cartPhone);
      if (cartAddress) setAddressLocal(cartAddress);
      if (cartLandmark) setLandmarkLocal(cartLandmark);
    }
  }, [cartPhone, cartAddress, cartLandmark]);

  // Escape to close + lock page scroll
  useEffect(() => {
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && !isFormLocked && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [isFormLocked, onClose]);

  async function fetchSavedAddresses(token: string) {
    setLoadingAddresses(true);
    try {
      const res = await fetch("/api/me/locations", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        const list: SavedLocationItem[] = Array.isArray(data)
          ? data
          : data.locations || data.addresses || [];
        setSavedAddresses(list);
        if (list.length > 0 && !address) {
          const first = list[0];
          setSelectedAddressId(first.id || "0");
          setAddressLocal(first.address);
          if (first.landmark) setLandmarkLocal(first.landmark);
          if (first.latitude && first.longitude) {
            setLat(first.latitude);
            setLng(first.longitude);
          }
        }
      }
    } catch {
      // silently fall back to manual address
    } finally {
      setLoadingAddresses(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!loginIdentifier.trim() || !loginPassword) {
      setLoginError("Please enter your email/phone and password.");
      return;
    }
    setLoginError("");
    setLoginLoading(true);
    try {
      const res = await fetch("/api/auth/customer-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: loginIdentifier.trim(),
          password: loginPassword,
        }),
      });
      const data = await res.json();
      if (res.ok && data.token) {
        const userSession: CustomerSession = {
          id: data.customer?.id || "",
          name: data.customer?.name || "",
          phone: data.customer?.phone || loginIdentifier,
          email: data.customer?.email,
          token: data.token,
        };
        storeCustomerSession(userSession);
        setSession(userSession);
        setName(userSession.name);
        setPhoneLocal(userSession.phone);
        setPhoneConfirmed(false);
        fetchSavedAddresses(data.token);
      } else {
        setLoginError(
          resolveErrorMessage(data, "Invalid credentials. Please try again."),
        );
      }
    } catch {
      setLoginError("Network error. Please try again.");
    } finally {
      setLoginLoading(false);
    }
  }

  function handleSelectSavedAddress(item: SavedLocationItem) {
    setSelectedAddressId(item.id || item.address);
    setAddressLocal(item.address);
    if (item.landmark) setLandmarkLocal(item.landmark);
    if (item.latitude && item.longitude) {
      setLat(item.latitude);
      setLng(item.longitude);
    }
  }

  /**
   * Calls POST /api/payments/initialize for a created PENDING_PAYMENT order.
   * Leaves cart intact on redirect so `/orders/[code]/status` handles `clearCart()`
   * strictly after payment confirmation (preserving the cart on failures/expiry).
   */
  async function initiatePaymentForOrder(orderCode: string, customerPhone: string) {
    setPendingOrder({ code: orderCode, phone: customerPhone });
    setStep("submitting");
    setSubmitError("");

    try {
      const payRes = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderCode }),
      });
      const payData = await payRes.json().catch(() => ({}));

      if (payRes.ok && payData.checkoutUrl) {
        window.location.href = payData.checkoutUrl;
        return;
      }

      setSubmitError(
        resolveErrorMessage(
          payData,
          `Order #${orderCode} was created, but payment could not be initialized. Please retry payment or track your order.`,
        ),
      );
      setStep("form");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Network error";
      setSubmitError(
        `Order #${orderCode} was created, but payment setup failed (${msg}). Please retry payment or track your order.`,
      );
      setStep("form");
    }
  }

  async function handlePlaceOrder() {
    if (pendingOrder) {
      await initiatePaymentForOrder(pendingOrder.code, pendingOrder.phone);
      return;
    }

    if (!name.trim()) return setSubmitError("Please enter your full name.");
    if (!phone.trim()) return setSubmitError("Please enter your phone number.");
    if (!phoneLooksValid)
      return setSubmitError("Please enter a valid phone number.");
    if (!phoneConfirmed)
      return setSubmitError(
        "Please confirm that riders can call you on this number.",
      );
    if (!address.trim())
      return setSubmitError("Please enter or select a delivery address.");

    setStep("submitting");
    setSubmitError("");

    setPhone(phone);
    setAddress(address);
    setLandmark(landmark);
    setNote(note);

    let resolvedLat = lat;
    let resolvedLng = lng;
    if (!resolvedLat || !resolvedLng) {
      resolvedLat = 9.0765;
      resolvedLng = 7.3986;
      setLat(resolvedLat);
      setLng(resolvedLng);
    }

    const items = Object.values(cart)
      .filter((l) => l.qty > 0)
      .map((l) => ({
        presetId: l.presetId,
        qty: l.qty,
        extras: l.extras,
        options: toQuoteOptionPayload(l.options),
      }));

    try {
      const idempotencyKey =
        draftIdempotencyRef.current?.fingerprint === draftFingerprint
          ? draftIdempotencyRef.current.key
          : typeof crypto !== "undefined" &&
              typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      draftIdempotencyRef.current = {
        fingerprint: draftFingerprint,
        key: idempotencyKey,
      };

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      };
      const token = session?.token;
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const orderRes = await fetch("/api/orders", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name,
          phone,
          customerId: session?.id || undefined,
          items,
          location: { lat: resolvedLat, lng: resolvedLng, address, landmark },
          note,
          currency,
          ...(quote?.quoteId ? { quoteId: quote.quoteId } : {}),
        }),
      });

      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        if (orderData?.code === "QUOTE_EXPIRED" || orderData?.errorCode === "QUOTE_EXPIRED") {
          refreshQuote();
        }
        setSubmitError(
          resolveErrorMessage(orderData, "Failed to create order."),
        );
        setStep("form");
        return;
      }

      const createdOrder = orderData.order;

      storeCustomerSession({
        name,
        phone,
        address,
        landmark,
        id: session?.id || createdOrder?.customerId || "",
      });

      if (token && address) {
        fetch("/api/me/locations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            address,
            landmark,
            latitude: resolvedLat,
            longitude: resolvedLng,
          }),
        }).catch(() => {});
      }

      await initiatePaymentForOrder(createdOrder.code, phone);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unexpected error";
      setSubmitError("Network error: " + msg);
      setStep("form");
    }
  }

  const quickSpots = [
    {
      label: "CBD",
      lat: 9.0765,
      lng: 7.3986,
      address: "Central Business District, Abuja",
    },
    { label: "Garki", lat: 9.0579, lng: 7.4951, address: "Garki, Abuja" },
    { label: "Wuse 2", lat: 9.082, lng: 7.439, address: "Wuse 2, Abuja" },
  ];

  const radioCard = (selected: boolean) =>
    `flex w-full cursor-pointer items-start gap-3 rounded-2xl p-3.5 text-left ring-1 transition ${
      selected
        ? "bg-[#e31b23]/5 ring-2 ring-[#e31b23]"
        : "bg-white ring-neutral-200 hover:ring-neutral-300"
    }`;

  return (
    <>
      <div
        className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm"
        onClick={!isFormLocked ? onClose : undefined}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Checkout"
        className="fixed inset-x-0 bottom-0 z-[70] flex max-h-[94vh] flex-col overflow-hidden rounded-t-[32px] bg-white shadow-2xl md:inset-auto md:left-1/2 md:top-1/2 md:max-h-[90vh] md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[32px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4 sm:px-6">
          <div>
            <h2 className="text-xl font-black tracking-tight text-neutral-900">
              Checkout
            </h2>
            <p className="text-xs text-neutral-500">
              Details, delivery, then pay
            </p>
          </div>
          {!isFormLocked && (
            <button
              onClick={onClose}
              aria-label="Close"
              className="grid h-10 w-10 place-items-center rounded-full bg-neutral-100 text-neutral-600 transition hover:bg-neutral-200"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
          {/* Account */}
          {!session ? (
            <div className="rounded-2xl bg-neutral-50 p-4 ring-1 ring-neutral-200/70">
              <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-neutral-200/70 p-1 text-xs font-semibold">
                {(
                  [
                    ["guest", "Quick checkout", Zap],
                    ["login", "I have an account", KeyRound],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAuthTab(key)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                      authTab === key
                        ? "bg-white text-neutral-900 shadow-sm"
                        : "text-neutral-500 hover:text-neutral-800"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {authTab === "login" ? (
                <form onSubmit={handleLoginSubmit} className="space-y-3">
                  <input
                    type="text"
                    placeholder="Email or phone number"
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    className={inputCls}
                  />
                  <input
                    type="password"
                    placeholder="Password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className={inputCls}
                  />
                  {loginError && (
                    <p className="text-xs font-medium text-[#e31b23]">
                      {loginError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={loginLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-neutral-900 py-3 text-sm font-semibold text-white transition hover:bg-neutral-700 disabled:opacity-60"
                  >
                    {loginLoading && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    {loginLoading
                      ? "Signing in…"
                      : "Sign in and load saved addresses"}
                  </button>
                </form>
              ) : (
                <p className="text-sm leading-relaxed text-neutral-600">
                  Enter your details below. Riders will call this number to
                  confirm your delivery.
                </p>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-2xl bg-emerald-50 p-3.5 ring-1 ring-emerald-200/70">
              <div className="flex items-center gap-3">
                <BadgeCheck className="h-6 w-6 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">
                    Signed in as {session.name || "Customer"}
                  </p>
                  <p className="font-mono text-xs text-emerald-700/80">
                    {session.phone}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSession(null);
                  setPhoneConfirmed(false);
                }}
                className="text-xs font-semibold text-neutral-500 underline hover:text-neutral-800"
              >
                Switch account
              </button>
            </div>
          )}

          {/* Contact */}
          <div className="space-y-4">
            <Field label="Full name" icon={User}>
              <input
                type="text"
                placeholder="e.g. Adaeze Okonkwo"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isFormLocked}
                className={inputCls}
              />
            </Field>

            <Field label="Phone number" icon={Phone}>
              <input
                type="tel"
                inputMode="tel"
                placeholder="08012345678"
                value={phone}
                onChange={(e) => {
                  setPhoneLocal(e.target.value);
                  // Any change to the number means they must confirm again
                  setPhoneConfirmed(false);
                }}
                disabled={isFormLocked}
                className={`${inputCls} font-mono`}
              />

              {phoneLooksValid && (
                <label
                  className={`mt-2 flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 ring-1 transition ${
                    phoneConfirmed
                      ? "bg-emerald-50 ring-2 ring-emerald-500"
                      : "bg-[#e31b23]/5 ring-[#e31b23]/20"
                  } ${isFormLocked ? "pointer-events-none opacity-60" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={phoneConfirmed}
                    onChange={(e) => setPhoneConfirmed(e.target.checked)}
                    disabled={isFormLocked}
                    className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#e31b23]"
                  />
                  <span className="space-y-1">
                    <span className="block text-sm text-neutral-700">
                      Riders will call you on this number:{" "}
                      <strong className="font-mono text-neutral-900">
                        {phone.trim()}
                      </strong>
                    </span>
                    <span className="block text-sm font-semibold text-neutral-900">
                      Yes, this number is correct and I&apos;ll pick up calls
                    </span>
                  </span>
                </label>
              )}
            </Field>
          </div>

          {/* Delivery */}
          <div className="space-y-4">
            {loadingAddresses && (
              <p className="flex items-center gap-2 text-xs text-neutral-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading saved
                addresses…
              </p>
            )}

            {savedAddresses.length > 0 && (
              <Field label="Deliver to" icon={MapPin}>
                <div className="space-y-2">
                  {savedAddresses.map((item, idx) => {
                    const idStr = item.id || String(idx);
                    const selected = selectedAddressId === idStr;
                    return (
                      <button
                        type="button"
                        key={idStr}
                        onClick={() => handleSelectSavedAddress(item)}
                        className={radioCard(selected)}
                      >
                        <span
                          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ring-2 ${selected ? "ring-[#e31b23]" : "ring-neutral-300"}`}
                        >
                          {selected && (
                            <span className="h-2.5 w-2.5 rounded-full bg-[#e31b23]" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-neutral-900">
                            {item.label || "Saved location"}
                          </span>
                          <span className="block truncate text-xs text-neutral-600">
                            {item.address}
                          </span>
                          {item.landmark && (
                            <span className="block text-xs text-neutral-400">
                              Near {item.landmark}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setSelectedAddressId("custom")}
                    className={radioCard(selectedAddressId === "custom")}
                  >
                    <span
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ring-2 ${selectedAddressId === "custom" ? "ring-[#e31b23]" : "ring-neutral-300"}`}
                    >
                      {selectedAddressId === "custom" && (
                        <span className="h-2.5 w-2.5 rounded-full bg-[#e31b23]" />
                      )}
                    </span>
                    <span className="text-sm font-semibold text-neutral-700">
                      Use a different address
                    </span>
                  </button>
                </div>
              </Field>
            )}

            {(savedAddresses.length === 0 ||
              selectedAddressId === "custom") && (
              <Field label="Delivery address" icon={MapPin}>
                <div className="space-y-3">
                  <input
                    type="text"
                    placeholder="Street, building or area"
                    value={address}
                    onChange={(e) => setAddressLocal(e.target.value)}
                    disabled={isFormLocked}
                    className={inputCls}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {quickSpots.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => {
                          setLat(s.lat);
                          setLng(s.lng);
                          setAddressLocal(s.address);
                        }}
                        className="rounded-full bg-neutral-100 px-3 py-1.5 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-200"
                      >
                        {s.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowMapPicker(!showMapPicker)}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-[#e31b23]/30 transition hover:bg-[#e31b23]/5"
                    >
                      <MapIcon className="h-3.5 w-3.5" />
                      {showMapPicker ? "Hide map" : "Pick on map"}
                    </button>
                  </div>

                  {showMapPicker && (
                    <div className="space-y-2 overflow-hidden rounded-2xl bg-neutral-50 p-3 ring-1 ring-neutral-200">
                      <p className="text-xs text-neutral-500">
                        Tap the map to set your exact delivery spot.
                      </p>
                      <LeafletMapPicker
                        initialLat={lat || 9.0765}
                        initialLng={lng || 7.3986}
                        onLocationSelected={(resLat, resLng, resAddress) => {
                          setLat(resLat);
                          setLng(resLng);
                          setAddressLocal(resAddress);
                        }}
                      />
                    </div>
                  )}
                </div>
              </Field>
            )}

            <Field label="Landmark" icon={Landmark}>
              <input
                type="text"
                placeholder="e.g. Opposite City Park, beside GTBank"
                value={landmark}
                onChange={(e) => setLandmarkLocal(e.target.value)}
                disabled={isFormLocked}
                className={inputCls}
              />
            </Field>

            <Field label="Note for the rider" icon={StickyNote} hint="Optional">
              <textarea
                placeholder="e.g. Call when you reach the gate"
                value={note}
                onChange={(e) => setNoteLocal(e.target.value)}
                rows={2}
                disabled={isFormLocked}
                className={`${inputCls} resize-none`}
              />
            </Field>
          </div>
        </div>

        {/* Sticky footer */}
        <div className="space-y-3 border-t border-neutral-100 bg-white p-4 sm:p-5">
          {/* Compact always-visible Order Summary from backend-resolved quote.items */}
          {quote && quote.items && quote.items.length > 0 && (
            <div
              aria-label="Order summary"
              className="max-h-36 overflow-y-auto rounded-2xl bg-neutral-50 px-3.5 py-2.5 ring-1 ring-neutral-200/80"
            >
              <ul className="divide-y divide-neutral-200/70">
                {quote.items.map((item, idx) => {
                  const prepLabel = formatPrepOptionsLabel(item.options);
                  const extrasLabel = (item.extras || [])
                    .map((ex) => ex.name)
                    .filter(Boolean)
                    .join(", ");

                  return (
                    <li
                      key={`${item.presetId}-${idx}`}
                      className="py-1.5 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="font-bold text-neutral-900">
                          {item.qty}× {item.presetName}
                        </span>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-neutral-700">
                          {item.totalFormatted || formatPrice(item.totalKobo)}
                        </span>
                      </div>
                      {prepLabel && (
                        <p className="mt-0.5 pl-4 text-[11px] font-medium text-neutral-600 leading-snug">
                          {prepLabel}
                        </p>
                      )}
                      {extrasLabel && (
                        <p className="mt-0.5 pl-4 text-[11px] text-neutral-500 leading-snug">
                          + {extrasLabel}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="space-y-2.5 rounded-xl bg-red-50 p-3 text-xs font-medium text-[#e31b23] ring-1 ring-red-200"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{submitError}</span>
              </div>
              {pendingOrder && !isFormLocked && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      void initiatePaymentForOrder(
                        pendingOrder.code,
                        pendingOrder.phone,
                      )
                    }
                    className="rounded-lg bg-[#e31b23] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#c9151c]"
                  >
                    Retry Payment (#{pendingOrder.code})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      router.push(
                        `/orders/track?code=${encodeURIComponent(pendingOrder.code)}&phone=${encodeURIComponent(pendingOrder.phone)}`,
                      );
                    }}
                    className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 ring-1 ring-neutral-300 transition hover:bg-neutral-100"
                  >
                    Track &amp; Pay Later
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            onClick={handlePlaceOrder}
            disabled={isFormLocked || (!pendingOrder && !canPay)}
            className="flex h-14 w-full items-center justify-between rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isFormLocked ? (
              <span className="flex w-full items-center justify-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin" />{" "}
                {pendingOrder ? "Launching Flutterwave…" : "Processing order…"}
              </span>
            ) : pendingOrder ? (
              <>
                <span className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4" /> Retry Payment (#
                  {pendingOrder.code})
                </span>
                <span className="font-black tabular-nums">{totalLabel}</span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4" /> Pay with Flutterwave
                </span>
                <span className="font-black tabular-nums">{totalLabel}</span>
              </>
            )}
          </button>

          <p className="flex items-center justify-center gap-1.5 text-xs text-neutral-400">
            {canPay ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
            {canPay
              ? "Secure, encrypted payment by Flutterwave"
              : "Confirm your phone number to continue"}
          </p>
        </div>
      </div>
    </>
  );
}