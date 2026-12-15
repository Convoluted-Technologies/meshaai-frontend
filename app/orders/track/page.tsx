"use client";

import { useState, useEffect, useCallback, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { useCart } from "@/context/CartContext";
import { resolveErrorMessage } from "@/lib/errorCodes";
import { formatMinorCurrency } from "@/lib/currency";
import { formatOrderStatus } from "@/lib/orderStatus";
import { formatPrepOptionsLabel } from "@/lib/prepOptions";
import type { OrderItemOption, OrderStatus } from "@/lib/types";

interface TrackingExtra {
  extraId?: string;
  name?: string;
  optionName?: string;
  priceKobo?: number;
  quantity?: number;
}

interface TrackingItem {
  presetId?: string;
  presetName: string;
  qty: number;
  unitPriceKobo: number;
  totalKobo?: number;
  extras?: TrackingExtra[];
  options?: OrderItemOption[];
}

interface TrackingLocation {
  lat?: number;
  lng?: number;
  address?: string;
  landmark?: string;
}

interface OrderTrackingData {
  id?: string;
  code: string;
  status: OrderStatus;
  paymentStatus?: string | null;
  deliveryMode?: string;
  scheduledFor?: string;
  totalKobo?: number;
  currency?: string;
  totalFormatted?: string;
  deliveryFeeKobo?: number;
  items?: TrackingItem[];
  location?: TrackingLocation;
  deliveryAddress?: string;
  landmark?: string;
  customerName?: string;
  customerPhone?: string;
  phone?: string;
  createdAt?: string;
  estimatedDeliveryTime?: string;
}

const STEPS: ReadonlyArray<{
  key: OrderStatus;
  label: string;
  desc: string;
}> = [
  {
    key: "PENDING_PAYMENT",
    label: "Payment Pending",
    desc: "Awaiting payment confirmation",
  },
  {
    key: "PAID",
    label: "Order Paid",
    desc: "Payment received & verified",
  },
  {
    key: "CONFIRMED",
    label: "Kitchen Accepted",
    desc: "Order queued for preparation",
  },
  {
    key: "PREPARING",
    label: "Cooking",
    desc: "Chef is preparing your fresh meal",
  },
  {
    key: "OUT_FOR_DELIVERY",
    label: "Out for Delivery",
    desc: "Rider is on the way with your meal",
  },
  {
    key: "DELIVERED",
    label: "Delivered",
    desc: "Enjoy your warm meal!",
  },
];

const TERMINAL_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  "DELIVERED",
  "CANCELLED",
  "EXPIRED",
  "REFUNDED",
]);

const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  "PENDING_PAYMENT",
  "PAID",
  "SCHEDULED",
  "CONFIRMED",
]);

function getStepIndex(status: OrderStatus): number {
  switch (status) {
    case "PENDING_PAYMENT":
      return 0;
    case "PAID":
    case "SCHEDULED":
      return 1;
    case "CONFIRMED":
      return 2;
    case "PREPARING":
      return 3;
    case "OUT_FOR_DELIVERY":
      return 4;
    case "DELIVERED":
      return 5;
    default:
      return 0;
  }
}

function getStatusBadgeClasses(status: OrderStatus): string {
  switch (status) {
    case "DELIVERED":
      return "bg-emerald-100 text-emerald-800";
    case "CANCELLED":
    case "REFUNDED":
      return "bg-rose-100 text-rose-800";
    case "EXPIRED":
      return "bg-slate-200 text-slate-700";
    case "SCHEDULED":
      return "bg-indigo-100 text-indigo-800";
    case "OUT_FOR_DELIVERY":
      return "bg-blue-100 text-blue-800";
    default:
      return "bg-amber-100 text-amber-800";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatScheduledTime(iso?: string): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function OrderTrackerContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { formatPrice } = useCart();

  const initialCode = searchParams.get("code") || "";
  const initialPhone = searchParams.get("phone") || "";

  const [inputCode, setInputCode] = useState(initialCode);
  const [inputPhone, setInputPhone] = useState(initialPhone);
  const [trackedPhone, setTrackedPhone] = useState(initialPhone);
  const [order, setOrder] = useState<OrderTrackingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  // Cancellation state
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);

  // Payment initiation state (Pay Now / Retry Payment on PENDING_PAYMENT)
  const [initiatingPayment, setInitiatingPayment] = useState(false);
  const [paymentInitError, setPaymentInitError] = useState<string | null>(null);

  const fetchOrderStatus = useCallback(
    async (code: string, phone: string, isSilent = false) => {
      const normalizedCode = code.trim().toUpperCase();
      const normalizedPhone = phone.trim();

      if (!normalizedCode || !normalizedPhone) {
        if (!isSilent) {
          setError("Please provide both order code and phone number.");
        }
        return;
      }

      if (!isSilent) {
        setLoading(true);
        setError("");
      }

      try {
        const res = await fetch(
          `/api/orders/track?code=${encodeURIComponent(
            normalizedCode
          )}&phone=${encodeURIComponent(normalizedPhone)}`
        );
        const data: unknown = await res.json().catch(() => ({}));

        if (res.ok && isRecord(data) && (data.order || data.success)) {
          const nextOrder = (
            isRecord(data.order) ? data.order : data
          ) as unknown as OrderTrackingData;
          setOrder(nextOrder);
          setTrackedPhone(normalizedPhone);
          setLastRefreshed(new Date());
          setError("");
        } else if (!isSilent) {
          const problem = isRecord(data) ? data : null;
          setError(
            resolveErrorMessage(
              problem,
              "Order not found. Please verify the code and phone number."
            )
          );
          setOrder(null);
        }
      } catch {
        if (!isSilent) setError("Network error fetching order status.");
      } finally {
        if (!isSilent) setLoading(false);
      }
    },
    []
  );

  // Sync URL query lookups cleanly (single fetch on initial load & handleSearchSubmit URL updates)
  useEffect(() => {
    if (!initialCode || !initialPhone) return;
    let active = true;
    queueMicrotask(() => {
      if (active) {
        setInputCode(initialCode);
        setInputPhone(initialPhone);
        void fetchOrderStatus(initialCode, initialPhone);
      }
    });
    return () => {
      active = false;
    };
  }, [initialCode, initialPhone, fetchOrderStatus]);

  // Auto-polling: 4s while PENDING_PAYMENT is verifying INIT/PENDING webhook settlement, 15s otherwise
  useEffect(() => {
    if (!order || TERMINAL_STATUSES.has(order.status) || !trackedPhone) return;

    const isAwaitingPaymentConfirmation =
      order.status === "PENDING_PAYMENT" &&
      (order.paymentStatus === "INITIATED" ||
        order.paymentStatus === "PENDING" ||
        order.paymentStatus === "SUCCESSFUL");

    const intervalMs = isAwaitingPaymentConfirmation ? 4_000 : 15_000;

    const timer = setInterval(() => {
      void fetchOrderStatus(order.code, trackedPhone, true);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [order, trackedPhone, fetchOrderStatus]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextCode = inputCode.trim().toUpperCase();
    const nextPhone = inputPhone.trim();

    if (!nextCode || !nextPhone) {
      setError("Please provide both order code and phone number.");
      return;
    }

    if (
      nextCode === initialCode.trim().toUpperCase() &&
      nextPhone === initialPhone.trim()
    ) {
      void fetchOrderStatus(nextCode, nextPhone);
      return;
    }

    router.push(
      `/orders/track?code=${encodeURIComponent(
        nextCode
      )}&phone=${encodeURIComponent(nextPhone)}`
    );
  }

  async function handlePayNow() {
    if (!order || initiatingPayment) return;
    setInitiatingPayment(true);
    setPaymentInitError(null);
    try {
      const res = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderCode: order.code }),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (
        res.ok &&
        isRecord(data) &&
        typeof data.checkoutUrl === "string" &&
        data.checkoutUrl
      ) {
        window.location.href = data.checkoutUrl;
        return;
      }
      const problem = isRecord(data) ? data : null;
      setPaymentInitError(
        resolveErrorMessage(
          problem,
          "Unable to launch Flutterwave checkout. Please try again."
        )
      );
      if (trackedPhone) {
        void fetchOrderStatus(order.code, trackedPhone, true);
      }
    } catch {
      setPaymentInitError(
        "Network error initializing payment. Please check your connection and retry."
      );
    } finally {
      setInitiatingPayment(false);
    }
  }

  function openCancelModal() {
    setCancelError(null);
    setCancelReason("");
    setShowCancelModal(true);
  }

  const closeCancelModal = useCallback(() => {
    if (cancelling) return;
    setShowCancelModal(false);
    setCancelReason("");
    setCancelError(null);
  }, [cancelling]);

  useEffect(() => {
    if (!showCancelModal) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !cancelling) {
        e.preventDefault();
        closeCancelModal();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showCancelModal, cancelling, closeCancelModal]);

  async function handleCancelOrder() {
    if (!order || cancelling) return;
    setCancelling(true);
    setCancelError(null);
    const phoneForCancel =
      trackedPhone || order.phone || order.customerPhone || initialPhone;

    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(order.code)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: phoneForCancel,
            reason:
              cancelReason.trim() || "Customer cancelled from tracking page",
          }),
        }
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (res.ok) {
        setShowCancelModal(false);
        setCancelReason("");
        setCancelError(null);
        void fetchOrderStatus(order.code, phoneForCancel);
      } else {
        const problem = isRecord(data) ? data : null;
        setCancelError(
          resolveErrorMessage(problem, "Unable to cancel order.")
        );
      }
    } catch {
      setCancelError(
        "Network error cancelling order. Please check your connection and try again."
      );
    } finally {
      setCancelling(false);
    }
  }

  const currentStep = order ? getStepIndex(order.status) : 0;
  const isAbortedTerminal =
    order?.status === "CANCELLED" ||
    order?.status === "EXPIRED" ||
    order?.status === "REFUNDED";
  const isScheduled = order?.status === "SCHEDULED";
  const isCancellable = order ? CANCELLABLE_STATUSES.has(order.status) : false;

  const resolvedAddress =
    order?.location?.address?.trim() ||
    order?.deliveryAddress?.trim() ||
    "Address on record";
  const resolvedLandmark =
    order?.location?.landmark?.trim() || order?.landmark?.trim() || "";
  const formattedScheduledFor = formatScheduledTime(order?.scheduledFor);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 md:py-12">
      {/* Search Header / Lookup */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-sm mb-8">
        <h1 className="text-2xl font-black text-slate-900 tracking-tight mb-1">
          Track Your Order
        </h1>
        <p className="text-xs text-slate-500 mb-6">
          Enter your Order Code (e.g. MSH-XXXXX) and the Phone Number used at
          checkout.
        </p>

        <form
          onSubmit={handleSearchSubmit}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <div>
            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">
              Order Code
            </label>
            <input
              type="text"
              placeholder="e.g. MSH-12345"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              className="w-full text-sm font-mono uppercase bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-900 focus:outline-none focus:border-[#e31b23]"
            />
          </div>
          <div>
            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider block mb-1">
              Phone Number
            </label>
            <input
              type="tel"
              placeholder="08012345678"
              value={inputPhone}
              onChange={(e) => setInputPhone(e.target.value)}
              className="w-full text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-900 focus:outline-none focus:border-[#e31b23]"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-[#e31b23] hover:bg-[#c9151c] text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-lg shadow-red-500/20 transition-all disabled:opacity-50 h-[42px]"
            >
              {loading ? "Searching…" : "Track Order"}
            </button>
          </div>
        </form>

        {initialCode && !initialPhone && !order && !error && (
          <p className="text-xs text-slate-500 mt-3">
            Enter the phone number used at checkout to view order details and complete payment.
          </p>
        )}

        {error && (
          <p className="text-xs text-[#e31b23] font-medium mt-3">⚠️ {error}</p>
        )}
      </div>

      {/* Order Status Display */}
      {order && (
        <div className="space-y-6">
          {/* Order Header Card */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-2xl font-black font-mono text-slate-900">
                  #{order.code}
                </span>
                <span
                  className={`text-[11px] font-black uppercase px-3 py-1 rounded-full ${getStatusBadgeClasses(
                    order.status
                  )}`}
                >
                  {formatOrderStatus(order.status)}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {order.createdAt
                  ? new Date(order.createdAt).toLocaleString()
                  : "Recently placed"}
                {lastRefreshed && (
                  <span className="ml-2 text-slate-400">
                    • Refreshed: {lastRefreshed.toLocaleTimeString()}
                  </span>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {typeof order.totalKobo === "number" && order.totalKobo > 0 && (
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                    Total Amount
                  </span>
                  <span className="text-xl font-black text-slate-900">
                    {order.totalFormatted ||
                      (order.currency
                        ? formatMinorCurrency(order.totalKobo, order.currency)
                        : formatPrice(order.totalKobo))}
                  </span>
                </div>
              )}

              {order.status === "PENDING_PAYMENT" && (
                <button
                  type="button"
                  onClick={() => void handlePayNow()}
                  disabled={initiatingPayment || cancelling}
                  className="px-4 py-2 bg-[#e31b23] hover:bg-[#c9151c] text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-md shadow-red-500/20 transition-all disabled:opacity-60"
                >
                  {initiatingPayment
                    ? "Starting Payment…"
                    : order.paymentStatus === "FAILED" ||
                        order.paymentStatus === "ABANDONED" ||
                        order.paymentStatus === "MISMATCH"
                      ? "Retry Payment"
                      : "Pay Now"}
                </button>
              )}

              {isCancellable && (
                <button
                  type="button"
                  onClick={openCancelModal}
                  disabled={initiatingPayment}
                  className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-[#e31b23] text-xs font-bold rounded-xl transition-all disabled:opacity-60"
                >
                  Cancel Order
                </button>
              )}
            </div>
          </div>

          {paymentInitError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-xs font-semibold text-rose-800"
            >
              {paymentInitError}
            </div>
          )}

          {/* Authoritative paymentStatus Callout while awaiting / retrying settlement */}
          {order.status === "PENDING_PAYMENT" &&
            (order.paymentStatus === "FAILED" ||
              order.paymentStatus === "ABANDONED" ||
              order.paymentStatus === "MISMATCH") && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-black text-rose-950">
                    {order.paymentStatus === "MISMATCH"
                      ? "Payment Mismatch Detected"
                      : order.paymentStatus === "ABANDONED"
                        ? "Payment Window Closed"
                        : "Payment Failed"}
                  </p>
                  <p className="text-xs text-rose-800 mt-0.5 leading-relaxed">
                    {order.paymentStatus === "MISMATCH"
                      ? "The amount or currency verified did not match your order total. Retry payment or contact support with your order code."
                      : "Your previous payment attempt was not completed. Tap Retry Payment to finish checking out before this order expires."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePayNow()}
                  disabled={initiatingPayment}
                  className="shrink-0 px-4 py-2 bg-[#e31b23] hover:bg-[#c9151c] text-white text-xs font-black uppercase tracking-wider rounded-xl transition-all disabled:opacity-60"
                >
                  {initiatingPayment ? "Launching…" : "Retry Payment"}
                </button>
              </div>
            )}

          {order.status === "PENDING_PAYMENT" &&
            (order.paymentStatus === "INITIATED" ||
              order.paymentStatus === "PENDING" ||
              order.paymentStatus === "SUCCESSFUL") && (
              <div
                role="status"
                className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-black text-amber-950">
                    {order.paymentStatus === "SUCCESSFUL"
                      ? "Payment Confirmed — Syncing Kitchen Queue"
                      : "Verifying Payment with Flutterwave…"}
                  </p>
                  <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
                    {order.paymentStatus === "SUCCESSFUL"
                      ? "Your payment has succeeded and your order will advance automatically in a few seconds."
                      : "If you just completed payment, this page refreshes automatically every few seconds while webhook verification finishes."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    trackedPhone &&
                    void fetchOrderStatus(order.code, trackedPhone)
                  }
                  disabled={loading}
                  className="shrink-0 px-3.5 py-2 bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-xs font-bold rounded-xl transition-all disabled:opacity-60"
                >
                  {loading ? "Checking…" : "Refresh Status"}
                </button>
              </div>
            )}

          {/* Stepper Progress or Dedicated Terminal Banner */}
          {!isAbortedTerminal ? (
            <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-sm space-y-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                  Live Delivery Progress
                </h2>
                {!TERMINAL_STATUSES.has(order.status) && (
                  <span className="text-[11px] font-semibold text-slate-400">
                    Auto-updates every 15s
                  </span>
                )}
              </div>

              {isScheduled && (
                <div
                  role="status"
                  className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4"
                >
                  <p className="text-xs font-black text-indigo-950">
                    Scheduled Pre-Order
                  </p>
                  <p className="text-xs text-indigo-800 mt-0.5 leading-relaxed">
                    Your order is paid and reserved for the kitchen&apos;s next
                    opening window
                    {formattedScheduledFor ? ` (${formattedScheduledFor})` : ""}.
                    It will automatically move to Kitchen Accepted once
                    released.
                  </p>
                </div>
              )}

              <div className="relative">
                {/* 6-Step Canonical Progression */}
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                  {STEPS.map((step, idx) => {
                    const isDone = idx <= currentStep;
                    const isCurrent = idx === currentStep;
                    return (
                      <div
                        key={step.key}
                        className="flex flex-row sm:flex-col items-center sm:text-center gap-3 sm:gap-0 relative"
                      >
                        <div
                          className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center font-black text-xs transition-all sm:mb-2 ${
                            isCurrent
                              ? "bg-[#e31b23] text-white ring-4 ring-red-100 scale-105 shadow-md shadow-red-500/30"
                              : isDone
                                ? "bg-slate-900 text-white"
                                : "bg-slate-100 text-slate-400"
                          }`}
                        >
                          {isDone && !isCurrent ? "✓" : idx + 1}
                        </div>
                        <div>
                          <h4
                            className={`text-xs font-black ${
                              isCurrent
                                ? "text-[#e31b23]"
                                : isDone
                                  ? "text-slate-900"
                                  : "text-slate-400"
                            }`}
                          >
                            {step.label}
                          </h4>
                          <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                            {step.desc}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : order.status === "EXPIRED" ? (
            <div className="bg-slate-100 border border-slate-200 rounded-3xl p-6 text-center space-y-2">
              <div className="text-3xl" aria-hidden="true">
                ⏱️
              </div>
              <h3 className="text-base font-black text-slate-900">
                This order has expired
              </h3>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                Payment was not completed within the checkout window, so this
                order closed automatically. Feel free to place a fresh order
                anytime.
              </p>
            </div>
          ) : order.status === "REFUNDED" ? (
            <div className="bg-rose-50 border border-rose-200 rounded-3xl p-6 text-center space-y-2">
              <div className="text-3xl" aria-hidden="true">
                💳
              </div>
              <h3 className="text-base font-black text-rose-900">
                This order has been refunded
              </h3>
              <p className="text-xs text-rose-700 max-w-md mx-auto">
                Your payment has been refunded to your original payment method.
                Please allow standard bank processing time for the credit to
                reflect.
              </p>
            </div>
          ) : (
            <div className="bg-rose-50 border border-rose-200 rounded-3xl p-6 text-center space-y-2">
              <div className="text-3xl" aria-hidden="true">
                🚫
              </div>
              <h3 className="text-base font-black text-rose-900">
                This order has been cancelled
              </h3>
              <p className="text-xs text-rose-700 max-w-md mx-auto">
                If payment was deducted, a refund has been initiated to your
                account.
              </p>
            </div>
          )}

          {/* Order Details & Items Card */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-sm space-y-4">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Order Details
            </h3>

            {/* Address (supports both adaptOrder `location.*` and legacy top-level fields) */}
            <div className="border-b border-slate-100 pb-4">
              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                Destination
              </span>
              <p className="text-xs font-bold text-slate-800">
                {resolvedAddress}
              </p>
              {resolvedLandmark && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Landmark: {resolvedLandmark}
                </p>
              )}
            </div>

            {/* Items */}
            {order.items && order.items.length > 0 && (
              <div className="space-y-3 pt-2">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Items ({order.items.length})
                </span>
                <div className="divide-y divide-slate-100">
                  {order.items.map((item, idx) => {
                    const prepLabel = formatPrepOptionsLabel(item.options);
                    const extraLabels = (item.extras || [])
                      .map((extra) => extra.name || extra.optionName || "")
                      .filter((label) => label.trim().length > 0);
                    const lineTotal =
                      typeof item.totalKobo === "number" && item.totalKobo > 0
                        ? item.totalKobo
                        : item.unitPriceKobo * item.qty;

                    return (
                      <div
                        key={item.presetId ? `${item.presetId}-${idx}` : idx}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-xs font-bold text-slate-900">
                            {item.qty}× {item.presetName}
                          </p>
                          {prepLabel && (
                            <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                              {prepLabel}
                            </p>
                          )}
                          {extraLabels.length > 0 && (
                            <p className="text-[10px] text-slate-500 mt-0.5">
                              + {extraLabels.join(", ")}
                            </p>
                          )}
                        </div>
                        <span className="text-xs font-mono font-bold text-slate-700 shrink-0">
                          {order.currency
                            ? formatMinorCurrency(lineTotal, order.currency)
                            : formatPrice(lineTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cancel Order Modal */}
      {showCancelModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !cancelling) {
              closeCancelModal();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Cancel order ${order?.code ?? ""}`}
            className="bg-white rounded-3xl max-w-md w-full p-6 border border-slate-100 shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-black text-slate-900">
              Cancel Order #{order?.code}?
            </h3>
            <p className="text-xs text-slate-500">
              Are you sure? Once cancelled, the kitchen will not prepare your
              meal and any completed payment will be refunded.
            </p>

            <div>
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                Reason for Cancellation
              </label>
              <input
                type="text"
                disabled={cancelling}
                placeholder="e.g. Ordered wrong meal, taking too long"
                value={cancelReason}
                onChange={(e) => {
                  setCancelReason(e.target.value);
                  if (cancelError) setCancelError(null);
                }}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-900 focus:outline-none focus:border-[#e31b23] disabled:opacity-60"
              />
            </div>

            {cancelError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
              >
                {cancelError}
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={closeCancelModal}
                disabled={cancelling}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl disabled:opacity-50"
              >
                Keep Order
              </button>
              <button
                type="button"
                onClick={() => void handleCancelOrder()}
                disabled={cancelling}
                className="flex-1 py-2.5 bg-[#e31b23] hover:bg-[#c9151c] text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-lg shadow-red-500/20 disabled:opacity-50"
              >
                {cancelling ? "Cancelling…" : "Confirm Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OrderTrackPage() {
  return (
    <div className="min-h-screen bg-[#fafafa]">
      <Navbar />
      <Suspense
        fallback={
          <div className="max-w-3xl mx-auto px-4 py-16 text-center text-slate-400">
            Loading order tracker…
          </div>
        }
      >
        <OrderTrackerContent />
      </Suspense>
    </div>
  );
}
