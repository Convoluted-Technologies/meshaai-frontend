"use client";

import { useState, useEffect } from "react";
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
  onSuccess: () => void;
}

type AuthTab = "guest" | "login";
type Step = "form" | "submitting" | "done";

const inputCls =
  "w-full rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-900 ring-1 ring-neutral-200 outline-none transition placeholder:text-neutral-400 focus:bg-white focus:ring-2 focus:ring-[#e31b23]/50 disabled:opacity-60";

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

export default function CheckoutModal({ onClose, onSuccess }: Props) {
  const router = useRouter();
  const {
    cart,
    quote,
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

  const [otpSent, setOtpSent] = useState(false);
  const [otpValue, setOtpValue] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpError, setOtpError] = useState("");

  const [savedAddresses, setSavedAddresses] = useState<SavedLocationItem[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("custom");
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const [showMapPicker, setShowMapPicker] = useState(false);

  const [step, setStep] = useState<Step>("form");
  const [submitError, setSubmitError] = useState("");

  const isFormLocked = step === "submitting";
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
      setOtpVerified(true);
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
        setOtpVerified(true);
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

  async function handleSendOTP() {
    if (!phone.trim()) {
      setOtpError("Please enter your phone number first.");
      return;
    }
    setOtpError("");
    setOtpLoading(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json();
      if (res.ok) {
        setOtpSent(true);
        if (data.devOtp) setDevOtp(data.devOtp);
      } else {
        setOtpError(
          resolveErrorMessage(data, "Failed to send OTP. Try again."),
        );
      }
    } catch {
      setOtpError("Network error. Please try again.");
    } finally {
      setOtpLoading(false);
    }
  }

  async function handleVerifyOTP() {
    if (!otpValue.trim()) {
      setOtpError("Please enter the OTP code.");
      return;
    }
    setOtpError("");
    setOtpLoading(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp: otpValue, name }),
      });
      const data = await res.json();
      if (res.ok && data.token) {
        setOtpVerified(true);
        const newSession: CustomerSession = {
          id: data.customer?.id || "",
          name: data.customer?.name || name,
          phone,
          token: data.token,
          address,
          landmark,
        };
        storeCustomerSession(newSession);
        setSession(newSession);
      } else {
        setOtpError(
          resolveErrorMessage(data, "Incorrect OTP. Please try again."),
        );
      }
    } catch {
      setOtpError("Network error verifying OTP.");
    } finally {
      setOtpLoading(false);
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

  async function handlePlaceOrder() {
    if (!name.trim()) return setSubmitError("Please enter your full name.");
    if (!phone.trim()) return setSubmitError("Please enter your phone number.");
    if (!otpVerified)
      return setSubmitError(
        "Please complete phone verification or sign in to continue.",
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

    const items = Object.entries(cart)
      .filter(([_, l]) => l.qty > 0)
      .map(([presetId, l]) => ({ presetId, qty: l.qty, extras: l.extras }));

    try {
      const idempotencyKey = `idem_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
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
        }),
      });

      const orderData = await orderRes.json();
      if (!orderRes.ok) {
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

      const payRes = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderCode: createdOrder.code }),
      });
      const payData = await payRes.json();

      if (payRes.ok && payData.checkoutUrl) {
        window.location.href = payData.checkoutUrl;
      } else {
        onSuccess();
        router.push(
          `/orders/track?code=${createdOrder.code}&phone=${encodeURIComponent(phone)}`,
        );
      }
    } catch (err: any) {
      setSubmitError("Network error: " + err.message);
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
                  Enter your details below. We&apos;ll text a 6-digit code to
                  confirm your phone number.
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
                  setOtpVerified(false);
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
              <div className="flex gap-2">
                <input
                  type="tel"
                  placeholder="08012345678"
                  value={phone}
                  onChange={(e) => {
                    setPhoneLocal(e.target.value);
                    if (!session?.token) {
                      setOtpSent(false);
                      setOtpVerified(false);
                      setOtpValue("");
                    }
                  }}
                  disabled={isFormLocked || otpVerified}
                  className={`${inputCls} flex-1 font-mono`}
                />
                {otpVerified ? (
                  <div className="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-50 px-4 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                    <BadgeCheck className="h-4 w-4" /> Verified
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendOTP}
                    disabled={otpLoading || isFormLocked}
                    className="shrink-0 rounded-xl bg-neutral-900 px-4 text-xs font-semibold text-white transition hover:bg-neutral-700 disabled:opacity-50"
                  >
                    {otpLoading && !otpSent ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : otpSent ? (
                      "Resend"
                    ) : (
                      "Send code"
                    )}
                  </button>
                )}
              </div>

              {otpSent && !otpVerified && (
                <div className="mt-2 space-y-2 rounded-2xl bg-[#e31b23]/5 p-3.5 ring-1 ring-[#e31b23]/15">
                  <p className="text-xs text-neutral-600">
                    Enter the code sent to{" "}
                    <strong className="font-mono">{phone}</strong>
                    {devOtp && (
                      <span className="ml-1 font-mono font-bold text-[#e31b23]">
                        (Dev: {devOtp})
                      </span>
                    )}
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="000000"
                      value={otpValue}
                      onChange={(e) =>
                        setOtpValue(e.target.value.replace(/\D/g, ""))
                      }
                      disabled={otpLoading || isFormLocked}
                      className={`${inputCls} flex-1 bg-white text-center font-mono text-base tracking-[0.35em]`}
                    />
                    <button
                      type="button"
                      onClick={handleVerifyOTP}
                      disabled={
                        otpLoading || otpValue.length < 4 || isFormLocked
                      }
                      className="shrink-0 rounded-xl bg-[#e31b23] px-5 text-sm font-bold text-white transition hover:bg-[#c9151c] disabled:opacity-50"
                    >
                      {otpLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        "Verify"
                      )}
                    </button>
                  </div>
                </div>
              )}
              {otpError && (
                <p className="mt-1 text-xs font-medium text-[#e31b23]">
                  {otpError}
                </p>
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
          {submitError && (
            <div className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-xs font-medium text-[#e31b23] ring-1 ring-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {submitError}
            </div>
          )}

          <button
            onClick={handlePlaceOrder}
            disabled={isFormLocked || !otpVerified}
            className="flex h-14 w-full items-center justify-between rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isFormLocked ? (
              <span className="flex w-full items-center justify-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin" /> Processing order…
              </span>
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
            {otpVerified ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
            {otpVerified
              ? "Secure, encrypted payment by Flutterwave"
              : "Verify your phone to continue"}
          </p>
        </div>
      </div>
    </>
  );
}
