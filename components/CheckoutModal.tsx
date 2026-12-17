"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  X,
  Zap,
  KeyRound,
  BadgeCheck,
  CheckCircle2,
  MapPin,
  Search,
  LocateFixed,
  Lock,
  CreditCard,
  Loader2,
  AlertCircle,
  Phone,
  User,
  Landmark,
  StickyNote,
  ArrowRight,
  ArrowLeft,
  Pencil,
} from "lucide-react";
import { useCart } from "@/context/CartContext";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  formatPrepOptionsLabel,
  toQuoteOptionPayload,
} from "@/lib/prepOptions";
import {
  ConfirmedLocation,
  isConfirmedLocationMatch,
  isLegacyDefaultCoordinatePair,
  isValidCoordinatePair,
} from "@/lib/googleMaps";
import AddressSearch from "@/components/AddressSearch";
import ManualAddressFallback from "@/components/ManualAddressFallback";
import {
  getStoredCustomerSession,
  storeCustomerSession,
  CustomerSession,
} from "@/lib/api/backendClient";

interface SavedLocationItem {
  id?: string;
  label?: string;
  address: string;
  landmark?: string;
  latitude: number;
  longitude: number;
}

interface Props {
  onClose: () => void;
  onSuccess?: () => void;
}

type AuthTab = "guest" | "login";
type Stage = "details" | "review";
type Step = "form" | "submitting" | "done";

const STAGES: { key: Stage; label: string }[] = [
  { key: "details", label: "Your details" },
  { key: "review", label: "Review & pay" },
];

const inputCls =
  "w-full rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-900 ring-1 ring-neutral-200 outline-none transition placeholder:text-neutral-400 focus:bg-white focus:ring-2 focus:ring-[#e31b23]/50 disabled:opacity-60";

const inputErrorCls =
  "w-full rounded-xl bg-red-50/40 px-4 py-3 text-sm text-neutral-900 ring-2 ring-[#e31b23]/70 outline-none transition placeholder:text-neutral-400 focus:bg-white focus:ring-2 focus:ring-[#e31b23] disabled:opacity-60";

// Nigerian local phone number format: strictly 11 digits (e.g. 08012345678)
const REQUIRED_PHONE_DIGITS = 11;

/**
 * Strips non-digit characters and enforces an 11-digit ceiling.
 * Normalizes pasted/stored +234XXXXXXXXXX numbers to local 0XXXXXXXXXX format.
 */
function normalizePhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("234") && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  return digits.slice(0, REQUIRED_PHONE_DIGITS);
}

function Field({
  label,
  icon: Icon,
  required,
  hint,
  children,
}: {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-1.5 text-sm font-semibold text-neutral-800">
        {Icon && <Icon className="h-4 w-4 text-neutral-400" />}
        <span>
          {label}
          {required && (
            <span
              className="ml-0.5 font-bold text-[#e31b23]"
              aria-hidden="true"
            >
              *
            </span>
          )}
        </span>
        {hint && (
          <span className="text-xs font-normal text-neutral-400">{hint}</span>
        )}
      </label>
      {children}
    </div>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  value,
  mono,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-neutral-400">{label}</p>
        <p
          className={`break-words text-sm font-semibold text-neutral-900 ${
            mono ? "font-mono" : ""
          }`}
        >
          {value}
        </p>
      </div>
    </div>
  );
}

export default function CheckoutModal({ onClose }: Props) {
  const router = useRouter();
  const {
    cart,
    quote,
    quoteError,
    refreshQuote,
    currency,
    formatPrice,
    lat,
    lng,
    address: cartAddress,
    confirmedLocation,
    locationVerified,
    resolvingAddress,
    locationError,
    locationStatus,
    googleMapsUnavailable,
    pendingGpsCoords,
    markGoogleMapsUnavailable,
    requestLocation,
    setManualLocation,
    landmark: cartLandmark,
    phone: cartPhone,
    setLandmark,
    setPhone,
    setNote,
  } = useCart();

  const bodyRef = useRef<HTMLDivElement>(null);

  const [stage, setStage] = useState<Stage>("details");
  const [attemptedContinue, setAttemptedContinue] = useState(false);

  const [session, setSession] = useState<CustomerSession | null>(null);
  const [authTab, setAuthTab] = useState<AuthTab>("guest");

  const [name, setName] = useState("");
  const [phone, setPhoneLocal] = useState("");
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
  const [confirmedSavedAddressId, setConfirmedSavedAddressId] = useState<
    string | null
  >(null);
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [isEditingManualAddress, setIsEditingManualAddress] = useState(false);

  const [step, setStep] = useState<Step>("form");
  const [submitError, setSubmitError] = useState("");
  const [pendingOrder, setPendingOrder] = useState<{
    code: string;
    phone: string;
  } | null>(null);
  const draftIdempotencyRef = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);

  // Hold a single Idempotency-Key across transient retries until cart, address, coords, currency, or quoteId change
  const cartFingerprint = useMemo(() => {
    return Object.entries(cart)
      .filter(([, l]) => l.qty > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, l]) => `${k}:${l.qty}`)
      .join("|");
  }, [cart]);

  const verifiedAddress = confirmedLocation?.address ?? "";

  const draftFingerprint = useMemo(() => {
    return `${cartFingerprint}::${lat}::${lng}::${verifiedAddress.trim()}::${quote?.quoteId || ""}::${currency}`;
  }, [cartFingerprint, lat, lng, verifiedAddress, quote?.quoteId, currency]);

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
  const phoneLooksValid = phoneDigits.length === REQUIRED_PHONE_DIGITS;

  const isUsingSavedAddress =
    savedAddresses.length > 0 && selectedAddressId !== "custom";
  const selectedSavedAddress = isUsingSavedAddress
    ? savedAddresses.find(
        (item, idx) => (item.id || String(idx)) === selectedAddressId,
      ) || null
    : null;
  const isSelectedSavedAddressConfirmed =
    !isUsingSavedAddress ||
    (Boolean(selectedSavedAddress) &&
      confirmedSavedAddressId === selectedAddressId &&
      !isLegacyDefaultCoordinatePair(
        selectedSavedAddress!.latitude,
        selectedSavedAddress!.longitude,
      ) &&
      isConfirmedLocationMatch(
        confirmedLocation,
        selectedSavedAddress!.latitude,
        selectedSavedAddress!.longitude,
        selectedSavedAddress!.address.trim(),
      ));
  const hasExactConfirmedLocation =
    !resolvingAddress &&
    isConfirmedLocationMatch(confirmedLocation, lat, lng, cartAddress) &&
    isSelectedSavedAddressConfirmed;

  const nameInvalid = attemptedContinue && !name.trim();
  const phoneInvalid = attemptedContinue && (!phone.trim() || !phoneLooksValid);
  const addressInvalid = attemptedContinue && !hasExactConfirmedLocation;

  const totalLabel = quote
    ? quote.grandTotalFormatted || formatPrice(quote.grandTotalKobo)
    : "";
  const stageIndex = STAGES.findIndex((s) => s.key === stage);

  useEffect(() => {
    const s = getStoredCustomerSession();
    if (s && s.token) {
      setSession(s);
      if (s.name) setName(s.name);
      if (s.phone) setPhoneLocal(normalizePhoneInput(s.phone));
      if (s.landmark) setLandmarkLocal(s.landmark);
      fetchSavedAddresses(s.token);
    } else {
      if (cartPhone) setPhoneLocal(normalizePhoneInput(cartPhone));
      if (cartLandmark) setLandmarkLocal(cartLandmark);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartPhone, cartLandmark]);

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

  // Reset modal body scroll whenever the step changes
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [stage]);

  async function fetchSavedAddresses(token: string) {
    setLoadingAddresses(true);
    try {
      const res = await fetch("/api/me/locations", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        const rawList: unknown[] = Array.isArray(data)
          ? data
          : Array.isArray(data.locations)
            ? data.locations
            : Array.isArray(data.addresses)
              ? data.addresses
              : [];

        const list: SavedLocationItem[] = rawList
          .filter(
            (entry): entry is Record<string, unknown> =>
              typeof entry === "object" && entry !== null,
          )
          .map((entry) => ({
            id: typeof entry.id === "string" ? entry.id : undefined,
            label: typeof entry.label === "string" ? entry.label : undefined,
            address: typeof entry.address === "string" ? entry.address : "",
            landmark:
              typeof entry.landmark === "string" ? entry.landmark : undefined,
            latitude: Number(entry.latitude),
            longitude: Number(entry.longitude),
          }))
          .filter((item) => item.address.trim().length > 0);

        setSavedAddresses(list);

        // Never auto-confirm a saved address; if no GPS/search location is confirmed yet,
        // highlight the first saved address so the customer can explicitly tap "Deliver here".
        if (list.length > 0 && !locationVerified) {
          setSelectedAddressId(list[0].id || "0");
          setConfirmedSavedAddressId(null);
        }
      }
    } catch {
      // silently fall back to Search address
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
        setPhoneLocal(normalizePhoneInput(userSession.phone));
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

  function handleSelectSavedAddress(idStr: string) {
    setSelectedAddressId(idStr);
    setIsSearchingAddress(false);
    setIsEditingManualAddress(false);
    if (confirmedSavedAddressId !== idStr) {
      setConfirmedSavedAddressId(null);
    }
    if (submitError) setSubmitError("");
  }

  function handleConfirmSavedAddress(item: SavedLocationItem, idStr: string) {
    const cleanAddress = item.address.trim();
    if (isLegacyDefaultCoordinatePair(item.latitude, item.longitude)) {
      setSubmitError("Please search this address again");
      setSelectedAddressId("custom");
      setConfirmedSavedAddressId(null);
      setIsSearchingAddress(true);
      return;
    }
    if (!isValidCoordinatePair(item.latitude, item.longitude) || !cleanAddress) {
      setSubmitError(
        "This saved address is missing verified delivery coordinates. Please use Search address.",
      );
      return;
    }
    setManualLocation(item.latitude, item.longitude, cleanAddress);
    if (item.landmark) setLandmarkLocal(item.landmark);
    setConfirmedSavedAddressId(idStr);
    if (submitError) setSubmitError("");
  }

  function handleAddressSelected(loc: ConfirmedLocation) {
    setManualLocation(loc.lat, loc.lng, loc.address, loc.source);
    setSelectedAddressId("custom");
    setConfirmedSavedAddressId(null);
    setIsSearchingAddress(false);
    setIsEditingManualAddress(false);
    if (submitError) setSubmitError("");
  }

  /**
   * Validates all compulsory Step 1 fields AND exact confirmed-location integrity
   * before allowing progression to Step 2 or order submission.
   * Returns an error message, or "" when valid.
   */
  function validateDetails(): string {
    if (!name.trim()) return "Please enter your full name.";
    if (!phone.trim()) return "Please enter your phone number.";
    if (!phoneLooksValid) return "Please enter a valid phone number.";
    if (!phoneConfirmed) {
      return "Please confirm that riders can call you on this number.";
    }
    if (resolvingAddress) {
      return "Please wait while we finish confirming your street address.";
    }
    if (
      isUsingSavedAddress &&
      selectedSavedAddress &&
      isLegacyDefaultCoordinatePair(
        selectedSavedAddress.latitude,
        selectedSavedAddress.longitude,
      )
    ) {
      return googleMapsUnavailable
        ? "Allow location access so we can find you, then type your address."
        : "Please search this address again";
    }
    if (isUsingSavedAddress && !isSelectedSavedAddressConfirmed) {
      return googleMapsUnavailable
        ? "Please tap Deliver here to confirm your saved address."
        : "Please tap Deliver here to confirm your saved address, or use Search address.";
    }
    if (!isConfirmedLocationMatch(confirmedLocation, lat, lng, cartAddress)) {
      if (googleMapsUnavailable) {
        return pendingGpsCoords
          ? "Type your delivery address and tap Use this address to continue."
          : "Allow location access so we can find you, then type your address.";
      }
      return "Please confirm your delivery address by allowing location access or using Search address.";
    }
    return "";
  }

  function handleContinue() {
    setAttemptedContinue(true);
    const err = validateDetails();
    if (err) {
      setSubmitError(err);
      return;
    }
    setSubmitError("");
    setStage("review");
  }

  function handleBack() {
    if (pendingOrder) return;
    setSubmitError("");
    setStage("details");
  }

  /**
   * Calls POST /api/payments/initialize for a created PENDING_PAYMENT order.
   * Leaves cart intact on redirect so `/orders/[code]/status` handles `clearCart()`
   * strictly after payment confirmation (preserving the cart on failures/expiry).
   */
  async function initiatePaymentForOrder(
    orderCode: string,
    customerPhone: string,
  ) {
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

    // Enforce compulsory fields and exact confirmed-location integrity before order creation/payment
    setAttemptedContinue(true);
    const err = validateDetails();
    if (
      err ||
      !confirmedLocation ||
      !isConfirmedLocationMatch(confirmedLocation, lat, lng, cartAddress)
    ) {
      setSubmitError(
        err ||
          "Please confirm your delivery address by allowing location access or using Search address.",
      );
      setStage("details");
      return;
    }

    const confirmedLat = confirmedLocation.lat;
    const confirmedLng = confirmedLocation.lng;
    const confirmedAddr = confirmedLocation.address.trim();

    setStep("submitting");
    setSubmitError("");

    setPhone(phone);
    setLandmark(landmark);
    setNote(note);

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
          name: name.trim(),
          phone: phone.trim(),
          customerId: session?.id || undefined,
          items,
          location: {
            lat: confirmedLat,
            lng: confirmedLng,
            address: confirmedAddr,
            landmark: landmark.trim(),
          },
          note: note.trim(),
          currency,
          ...(quote?.quoteId ? { quoteId: quote.quoteId } : {}),
        }),
      });

      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        if (
          orderData?.code === "QUOTE_EXPIRED" ||
          orderData?.errorCode === "QUOTE_EXPIRED"
        ) {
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
        name: name.trim(),
        phone: phone.trim(),
        address: confirmedAddr,
        landmark: landmark.trim(),
        id: session?.id || createdOrder?.customerId || "",
      });

      if (token && confirmedAddr) {
        fetch("/api/me/locations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            address: confirmedAddr,
            landmark: landmark.trim(),
            latitude: confirmedLat,
            longitude: confirmedLng,
          }),
        }).catch(() => {});
      }

      await initiatePaymentForOrder(createdOrder.code, phone.trim());
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unexpected error";
      setSubmitError("Network error: " + msg);
      setStep("form");
    }
  }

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
        <div className="border-b border-neutral-100 px-5 pb-4 pt-4 sm:px-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-black tracking-tight text-neutral-900">
                Checkout
              </h2>
              <p className="text-xs text-neutral-500">
                Step {stageIndex + 1} of {STAGES.length} ·{" "}
                {STAGES[stageIndex].label}
              </p>
            </div>
            {!isFormLocked && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="grid h-10 w-10 place-items-center rounded-full bg-neutral-100 text-neutral-600 transition hover:bg-neutral-200"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* Step progress bar */}
          <div className="mt-3 flex gap-1.5" aria-hidden="true">
            {STAGES.map((s, i) => (
              <div
                key={s.key}
                className={`h-1 flex-1 rounded-full transition-colors ${
                  i <= stageIndex ? "bg-[#e31b23]" : "bg-neutral-200"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div
          ref={bodyRef}
          className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6"
        >
          {stage === "details" && (
            <>
              {/* Account */}
              {!session ? (
                <div className="rounded-2xl bg-neutral-50 p-4 ring-1 ring-neutral-200/70">
                  <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-neutral-200/70 p-1 text-xs font-semibold">
                    {(
                      [
                        ["guest", "Quick checkout", Zap],
                        ["login", "I have an account", KeyRound],
                      ] as const
                    ).map(([key, label, Icon]) => {
                      const isDisabled = key === "login";
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={isDisabled}
                          aria-disabled={isDisabled}
                          onClick={() => {
                            if (!isDisabled) setAuthTab(key);
                          }}
                          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                            isDisabled
                              ? "cursor-not-allowed text-neutral-400 opacity-50"
                              : authTab === key
                                ? "bg-white text-neutral-900 shadow-sm"
                                : "text-neutral-500 hover:text-neutral-800"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {authTab === "login" && (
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
                      setSavedAddresses([]);
                      setSelectedAddressId("custom");
                      setConfirmedSavedAddressId(null);
                    }}
                    className="text-xs font-semibold text-neutral-500 underline hover:text-neutral-800"
                  >
                    Switch account
                  </button>
                </div>
              )}

              {/* Contact */}
              <div className="space-y-4">
                <Field label="Full name" icon={User} required>
                  <input
                    type="text"
                    required
                    aria-required="true"
                    aria-invalid={nameInvalid}
                    placeholder="e.g. Adaeze Okonkwo"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (submitError) setSubmitError("");
                    }}
                    disabled={isFormLocked}
                    className={nameInvalid ? inputErrorCls : inputCls}
                  />
                </Field>

                <Field label="Phone number" icon={Phone} required>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={REQUIRED_PHONE_DIGITS}
                    required
                    aria-required="true"
                    aria-invalid={phoneInvalid}
                    placeholder="08012345678"
                    value={phone}
                    onChange={(e) => {
                      const next = normalizePhoneInput(e.target.value);
                      setPhoneLocal(next);
                      // Any change to the number means they must confirm again
                      if (next !== phone) setPhoneConfirmed(false);
                      if (submitError) setSubmitError("");
                    }}
                    disabled={isFormLocked}
                    className={`${phoneInvalid ? inputErrorCls : inputCls} font-mono`}
                  />

                  {phoneLooksValid && (
                    <label
                      className={`mt-2 flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 ring-1 transition ${
                        phoneConfirmed
                          ? "bg-emerald-50 ring-2 ring-emerald-500"
                          : attemptedContinue && !phoneConfirmed
                            ? "bg-red-50 ring-2 ring-[#e31b23]"
                            : "bg-[#e31b23]/5 ring-[#e31b23]/20"
                      } ${isFormLocked ? "pointer-events-none opacity-60" : ""}`}
                    >
                      <input
                        type="checkbox"
                        required
                        aria-required="true"
                        checked={phoneConfirmed}
                        onChange={(e) => {
                          setPhoneConfirmed(e.target.checked);
                          if (submitError) setSubmitError("");
                        }}
                        disabled={isFormLocked}
                        className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#e31b23]"
                      />
                      <span className="space-y-1">
                        <span className="block text-sm text-neutral-700">
                          A Rider will call me on this number:{" "}
                          <strong className="font-mono text-neutral-900">
                            {phone.trim()}
                          </strong>
                        </span>
                        <span className="block text-sm font-semibold text-neutral-900">
                          I agree to pick up calls from riders on this number{" "}
                          <span
                            className="font-bold text-[#e31b23]"
                            aria-hidden="true"
                          >
                            *
                          </span>
                        </span>
                      </span>
                    </label>
                  )}
                </Field>
              </div>

              {/* Delivery location */}
              <div className="space-y-4">
                {loadingAddresses && (
                  <p className="flex items-center gap-2 text-xs text-neutral-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading
                    saved addresses…
                  </p>
                )}

                {savedAddresses.length > 0 && (
                  <Field label="Deliver to" icon={MapPin} required>
                    <div className="space-y-2">
                      {savedAddresses.map((item, idx) => {
                        const idStr = item.id || String(idx);
                        const selected = selectedAddressId === idStr;
                        const isLegacyDefault = isLegacyDefaultCoordinatePair(
                          item.latitude,
                          item.longitude,
                        );
                        const hasCoords =
                          isValidCoordinatePair(item.latitude, item.longitude) &&
                          !isLegacyDefault;
                        const isConfirmedHere =
                          selected &&
                          confirmedSavedAddressId === idStr &&
                          !isLegacyDefault &&
                          isConfirmedLocationMatch(
                            confirmedLocation,
                            item.latitude,
                            item.longitude,
                            item.address.trim(),
                          );

                        return (
                          <div key={idStr} className="space-y-2">
                            <button
                              type="button"
                              onClick={() => handleSelectSavedAddress(idStr)}
                              disabled={isFormLocked}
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
                                <span className="flex items-center justify-between gap-2">
                                  <span className="block text-sm font-semibold text-neutral-900">
                                    {item.label || "Saved location"}
                                  </span>
                                  {isConfirmedHere && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                                      <CheckCircle2 className="h-3 w-3" />
                                      Confirmed
                                    </span>
                                  )}
                                </span>
                                <span className="block break-words text-xs text-neutral-600">
                                  {item.address}
                                </span>
                                {item.landmark && (
                                  <span className="block text-xs text-neutral-400">
                                    Near {item.landmark}
                                  </span>
                                )}
                              </span>
                            </button>

                            {selected && !isConfirmedHere && (
                              <div className="rounded-2xl bg-amber-50/70 p-3.5 ring-1 ring-amber-200/80 space-y-2.5">
                                {hasCoords ? (
                                  <>
                                    <p className="text-xs leading-relaxed text-amber-950">
                                      Confirm delivery to{" "}
                                      <span className="font-bold">
                                        {item.address}
                                      </span>
                                      ?
                                    </p>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={isFormLocked}
                                        onClick={() =>
                                          handleConfirmSavedAddress(item, idStr)
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-full bg-[#e31b23] px-4 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#c9151c] disabled:opacity-50"
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        Deliver here
                                      </button>
                                      {!googleMapsUnavailable && (
                                        <button
                                          type="button"
                                          disabled={isFormLocked}
                                          onClick={() => {
                                            setSelectedAddressId("custom");
                                            setConfirmedSavedAddressId(null);
                                            setIsSearchingAddress(true);
                                          }}
                                          className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 ring-1 ring-neutral-200 transition hover:bg-neutral-50"
                                        >
                                          Search address
                                        </button>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <div className="space-y-2">
                                    <p className="text-xs font-medium text-red-700">
                                      {googleMapsUnavailable
                                        ? "This saved address needs updated coordinates. Use your current location below and type your address."
                                        : isLegacyDefault
                                          ? "Please search this address again"
                                          : "This saved address needs to be updated before delivery. Use Search address or update it on your Profile page."}
                                    </p>
                                    {!googleMapsUnavailable && (
                                      <button
                                        type="button"
                                        disabled={isFormLocked}
                                        onClick={() => {
                                          if (isLegacyDefault) {
                                            handleConfirmSavedAddress(item, idStr);
                                          } else {
                                            setSelectedAddressId("custom");
                                            setConfirmedSavedAddressId(null);
                                            setIsSearchingAddress(true);
                                          }
                                        }}
                                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-[#e31b23]/30 transition hover:bg-[#e31b23]/5"
                                      >
                                        <Search className="h-3.5 w-3.5" />
                                        Search address
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAddressId("custom");
                          setConfirmedSavedAddressId(null);
                          setIsSearchingAddress(
                            !googleMapsUnavailable && !locationVerified,
                          );
                          if (submitError) setSubmitError("");
                        }}
                        disabled={isFormLocked}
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
                          {googleMapsUnavailable
                            ? "Use my current location"
                            : "Use a different address"}
                        </span>
                      </button>
                    </div>
                  </Field>
                )}

                {(savedAddresses.length === 0 ||
                  selectedAddressId === "custom") && (
                  <Field label="Delivery address" icon={MapPin} required>
                    <div className="space-y-2.5">
                      {resolvingAddress ? (
                        <div className="flex items-center gap-2.5 rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-600 ring-1 ring-neutral-200">
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e31b23]" />
                          <span>Confirming your street address…</span>
                        </div>
                      ) : locationVerified &&
                        confirmedLocation &&
                        (!isSearchingAddress || googleMapsUnavailable) &&
                        !(googleMapsUnavailable && isEditingManualAddress) ? (
                        <div className="space-y-2">
                          <div
                            aria-readonly="true"
                            className="flex items-start gap-2.5 rounded-xl bg-emerald-50/60 px-4 py-3 ring-1 ring-emerald-200"
                          >
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                            <p className="min-w-0 flex-1 break-words text-sm font-semibold text-neutral-900">
                              {confirmedLocation.address}
                            </p>
                          </div>
                          {googleMapsUnavailable ? (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={isFormLocked}
                                onClick={() => {
                                  setIsEditingManualAddress(true);
                                  if (submitError) setSubmitError("");
                                }}
                                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-[#e31b23]/30 transition hover:bg-[#e31b23]/5 disabled:opacity-50"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit address
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-neutral-500">
                                Is this right?
                              </span>
                              <button
                                type="button"
                                disabled={isFormLocked}
                                onClick={() => {
                                  setIsSearchingAddress(true);
                                  if (submitError) setSubmitError("");
                                }}
                                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-[#e31b23]/30 transition hover:bg-[#e31b23]/5 disabled:opacity-50"
                              >
                                <Search className="h-3.5 w-3.5" />
                                Use a different address
                              </button>
                            </div>
                          )}
                        </div>
                      ) : googleMapsUnavailable ? (
                        <ManualAddressFallback
                          key={
                            isEditingManualAddress && confirmedLocation
                              ? `checkout-edit-${confirmedLocation.lat}-${confirmedLocation.lng}-${confirmedLocation.address}`
                              : "checkout-fallback"
                          }
                          gpsCoords={
                            isEditingManualAddress && confirmedLocation
                              ? {
                                  lat: confirmedLocation.lat,
                                  lng: confirmedLocation.lng,
                                }
                              : pendingGpsCoords
                          }
                          initialValue={
                            isEditingManualAddress && confirmedLocation
                              ? confirmedLocation.address
                              : ""
                          }
                          isRequestingGps={
                            !isEditingManualAddress &&
                            locationStatus === "requesting"
                          }
                          gpsError={isEditingManualAddress ? "" : locationError}
                          onRequestLocation={requestLocation}
                          onConfirm={handleAddressSelected}
                          onCancel={
                            isEditingManualAddress
                              ? () => setIsEditingManualAddress(false)
                              : undefined
                          }
                          disabled={isFormLocked}
                          invalid={addressInvalid}
                        />
                      ) : (
                        <div className="space-y-2.5">
                          <AddressSearch
                            autoFocus={isSearchingAddress}
                            disabled={isFormLocked}
                            invalid={addressInvalid}
                            errorMessage={locationError}
                            onSelect={handleAddressSelected}
                            onCancel={
                              locationVerified
                                ? () => setIsSearchingAddress(false)
                                : undefined
                            }
                            onGoogleUnavailable={(code) => {
                              setIsSearchingAddress(false);
                              markGoogleMapsUnavailable(code);
                            }}
                            helperText="Start typing your street, estate, or area and select a suggestion."
                          />
                          {locationStatus !== "denied" &&
                            locationStatus !== "requesting" && (
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={isFormLocked}
                                  onClick={() => {
                                    setIsSearchingAddress(false);
                                    requestLocation();
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-neutral-700 ring-1 ring-neutral-200 transition hover:bg-neutral-50 disabled:opacity-50"
                                >
                                  <LocateFixed className="h-3.5 w-3.5 text-[#e31b23]" />
                                  Use my current location
                                </button>
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  </Field>
                )}

                {locationVerified && quoteError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-amber-900 ring-1 ring-amber-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>{quoteError}</span>
                  </div>
                )}

                <Field label="Landmark" icon={Landmark} hint="Optional">
                  <input
                    type="text"
                    placeholder="e.g. Opposite City Park, beside GTBank"
                    value={landmark}
                    onChange={(e) => setLandmarkLocal(e.target.value)}
                    disabled={isFormLocked}
                    className={inputCls}
                  />
                </Field>
              </div>
            </>
          )}

          {stage === "review" && (
            <>
              {/* Delivery details summary from Step 1 */}
              <div className="space-y-4 rounded-2xl bg-neutral-50 p-4 ring-1 ring-neutral-200/70">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-neutral-900">
                    Delivery details
                  </h3>
                  {!pendingOrder && (
                    <button
                      type="button"
                      onClick={handleBack}
                      disabled={isFormLocked}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#e31b23] hover:underline disabled:opacity-50"
                    >
                      <Pencil className="h-3 w-3" /> Edit
                    </button>
                  )}
                </div>
                <SummaryRow icon={User} label="Name" value={name.trim()} />
                <SummaryRow
                  icon={Phone}
                  label="Phone"
                  value={phone.trim()}
                  mono
                />
                <SummaryRow
                  icon={MapPin}
                  label="Delivery address"
                  value={verifiedAddress}
                />
                {landmark.trim() && (
                  <SummaryRow
                    icon={Landmark}
                    label="Landmark"
                    value={landmark.trim()}
                  />
                )}
              </div>

              {/* Order Summary from backend-resolved quote.items (preserves meal prep choices & extras) */}
              {quote && quote.items && quote.items.length > 0 && (
                <div
                  aria-label="Order summary"
                  className="space-y-2.5 rounded-2xl bg-neutral-50 p-4 ring-1 ring-neutral-200/70"
                >
                  <h3 className="text-sm font-bold text-neutral-900">
                    Order summary
                  </h3>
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
                          className="py-2 first:pt-0 last:pb-0"
                        >
                          <div className="flex items-baseline justify-between gap-3 text-xs">
                            <span className="font-bold text-neutral-900">
                              {item.qty}× {item.presetName}
                            </span>
                            <span className="shrink-0 font-mono font-bold tabular-nums text-neutral-700">
                              {item.totalFormatted ||
                                formatPrice(item.totalKobo)}
                            </span>
                          </div>
                          {prepLabel && (
                            <p className="mt-0.5 pl-4 text-[11px] font-medium leading-snug text-neutral-600">
                              {prepLabel}
                            </p>
                          )}
                          {extrasLabel && (
                            <p className="mt-0.5 pl-4 text-[11px] leading-snug text-neutral-500">
                              + {extrasLabel}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <Field label="Optional note" icon={StickyNote}>
                <textarea
                  placeholder="e.g. Call when you reach the gate"
                  value={note}
                  onChange={(e) => setNoteLocal(e.target.value)}
                  rows={3}
                  disabled={isFormLocked || Boolean(pendingOrder)}
                  className={`${inputCls} resize-none`}
                />
              </Field>

              {totalLabel && (
                <div className="flex items-center justify-between rounded-2xl bg-white p-4 ring-1 ring-neutral-200">
                  <span className="text-sm font-semibold text-neutral-700">
                    Total to pay
                  </span>
                  <span className="text-lg font-black tabular-nums text-neutral-900">
                    {totalLabel}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky footer */}
        <div className="space-y-3 border-t border-neutral-100 bg-white p-4 sm:p-5">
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

          {stage === "details" ? (
            <>
              <button
                type="button"
                onClick={handleContinue}
                disabled={isFormLocked}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Continue <ArrowRight className="h-4 w-4" />
              </button>
              {phoneLooksValid && !phoneConfirmed && (
                <p className="flex items-center justify-center gap-1.5 text-xs text-neutral-400">
                  <Lock className="h-3.5 w-3.5" />
                  Confirm your phone number to continue
                </p>
              )}
            </>
          ) : (
            <div className="flex gap-2">
              {!pendingOrder && (
                <button
                  type="button"
                  onClick={handleBack}
                  disabled={isFormLocked}
                  aria-label="Back to details"
                  className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-neutral-100 text-neutral-700 transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              )}
              <button
                type="button"
                onClick={handlePlaceOrder}
                disabled={isFormLocked}
                className="flex h-14 flex-1 items-center justify-between rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isFormLocked ? (
                  <span className="flex w-full items-center justify-center gap-2">
                    <Loader2 className="h-5 w-5 animate-spin" />{" "}
                    {pendingOrder
                      ? "Redirecting to payment…"
                      : "Processing order…"}
                  </span>
                ) : pendingOrder ? (
                  <>
                    <span className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4" /> Retry Payment (#
                      {pendingOrder.code})
                    </span>
                    <span className="font-black tabular-nums">
                      {totalLabel}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4" /> Proceed to payment
                    </span>
                    <span className="font-black tabular-nums">
                      {totalLabel}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
