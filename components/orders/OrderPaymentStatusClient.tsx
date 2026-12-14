"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  HelpCircle,
  Loader2,
  RefreshCw,
  RotateCcw,
  UtensilsCrossed,
  X,
  XCircle,
} from "lucide-react";
import { useCart } from "@/context/CartContext";
import { getStoredCustomerSession } from "@/lib/api/backendClient";
import { formatMinorCurrency } from "@/lib/currency";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type {
  CustomerOrderStatusResponse,
  OrderPaymentAttemptStatus,
  OrderStatus,
} from "@/lib/types";

interface OrderPaymentStatusClientProps {
  initialCode: string;
}

const PAID_OR_ACTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  "PAID",
  "SCHEDULED",
  "CONFIRMED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
]);

const TERMINAL_PAYMENT_FAIL_STATUSES: ReadonlySet<OrderPaymentAttemptStatus> =
  new Set<OrderPaymentAttemptStatus>(["FAILED", "ABANDONED", "MISMATCH"]);

const POLL_INTERVAL_MS = 3_000;
const MAX_CONFIRM_POLL_MS = 60_000;
const MODAL_COUNTDOWN_SECONDS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildTrackUrl(code: string, savedPhone: string): string {
  const cleanCode = code.trim().toUpperCase();
  const cleanPhone = savedPhone.trim();
  if (cleanPhone) {
    return `/orders/track?code=${encodeURIComponent(cleanCode)}&phone=${encodeURIComponent(cleanPhone)}`;
  }
  return `/orders/track?code=${encodeURIComponent(cleanCode)}`;
}

/**
 * Payment return & order verification landing screen (`/orders/[code]/status`).
 * Always derives UI purely from current `GET /api/payments/status?code={code}` state,
 * polls up to 60s while `PENDING_PAYMENT` awaits webhook settlement, clears cart
 * strictly when closing the "Payment received" modal, and preserves cart across
 * cancelled, failed, mismatch, and expired outcomes.
 */
export default function OrderPaymentStatusClient({
  initialCode,
}: OrderPaymentStatusClientProps) {
  const router = useRouter();
  const { clearCart } = useCart();

  const normalizedCode = useMemo(
    () => initialCode.trim().toUpperCase(),
    [initialCode],
  );

  const [savedPhone, setSavedPhone] = useState("");
  const [statusData, setStatusData] =
    useState<CustomerOrderStatusResponse | null>(null);
  const [loading, setLoading] = useState(
    () => Boolean(normalizedCode) && normalizedCode !== "UNKNOWN",
  );
  const [notFound, setNotFound] = useState(
    () => !normalizedCode || normalizedCode === "UNKNOWN",
  );
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [pollSessionNonce, setPollSessionNonce] = useState(0);

  // Payment received modal countdown state
  const [paidModalOpen, setPaidModalOpen] = useState(false);
  const [countdown, setCountdown] = useState(MODAL_COUNTDOWN_SECONDS);
  const hasFinalizedPaidRef = useRef(false);

  // Retry Payment mutation state (for FAILED / ABANDONED / MISMATCH)
  const [retryingPayment, setRetryingPayment] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const stored = getStoredCustomerSession();
      if (stored?.phone) {
        setSavedPhone(stored.phone.trim());
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const fetchOrderStatus = useCallback(
    async (
      codeToCheck: string,
      signal?: AbortSignal,
    ): Promise<CustomerOrderStatusResponse | "NOT_FOUND" | "ERROR"> => {
      if (!codeToCheck || codeToCheck === "UNKNOWN") {
        return "NOT_FOUND";
      }

      try {
        const res = await fetch(
          `/api/payments/status?code=${encodeURIComponent(codeToCheck)}`,
          {
            method: "GET",
            cache: "no-store",
            signal,
          },
        );
        const raw: unknown = await res.json().catch(() => ({}));

        if (res.status === 404) {
          return "NOT_FOUND";
        }

        if (!res.ok || !isRecord(raw) || typeof raw.status !== "string") {
          const problem = isRecord(raw) ? raw : null;
          setFetchError(
            resolveErrorMessage(
              problem,
              "Unable to verify payment status right now. Please check again shortly.",
            ),
          );
          return "ERROR";
        }

        const nextStatus: CustomerOrderStatusResponse = {
          code:
            typeof raw.code === "string" && raw.code.trim()
              ? raw.code.trim().toUpperCase()
              : codeToCheck,
          status: raw.status as OrderStatus,
          total: isRecord(raw.total)
            ? (raw.total as CustomerOrderStatusResponse["total"])
            : null,
          deliveryMode:
            typeof raw.deliveryMode === "string" ? raw.deliveryMode : null,
          scheduledFor:
            typeof raw.scheduledFor === "string" ? raw.scheduledFor : null,
          paymentStatus:
            typeof raw.paymentStatus === "string"
              ? (raw.paymentStatus as OrderPaymentAttemptStatus)
              : null,
        };

        setFetchError(null);
        setNotFound(false);
        setStatusData(nextStatus);
        return nextStatus;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return "ERROR";
        }
        setFetchError(
          "Network error while checking payment status. Please try again.",
        );
        return "ERROR";
      }
    },
    [],
  );

  // Initial fetch + up-to-60s 3-second polling when order awaits confirmation
  useEffect(() => {
    if (!normalizedCode || normalizedCode === "UNKNOWN") {
      return;
    }

    const controller = new AbortController();
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let isDisposed = false;
    const pollWindowStart = Date.now();

    const stopPolling = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const runCheck = async (isInitial: boolean) => {
      if (isDisposed) return;
      if (isInitial) {
        setLoading(true);
        setPollTimedOut(false);
        setFetchError(null);
      }

      const outcome = await fetchOrderStatus(normalizedCode, controller.signal);
      if (isDisposed || controller.signal.aborted) return;

      setLoading(false);

      if (outcome === "NOT_FOUND") {
        setNotFound(true);
        stopPolling();
        return;
      }

      if (outcome === "ERROR") {
        stopPolling();
        return;
      }

      if (PAID_OR_ACTIVE_STATUSES.has(outcome.status)) {
        stopPolling();
        setCountdown(MODAL_COUNTDOWN_SECONDS);
        hasFinalizedPaidRef.current = false;
        setPaidModalOpen(true);
        return;
      }

      const awaitsWebhook =
        outcome.status === "PENDING_PAYMENT" &&
        (!outcome.paymentStatus ||
          !TERMINAL_PAYMENT_FAIL_STATUSES.has(outcome.paymentStatus));

      if (!awaitsWebhook) {
        stopPolling();
        return;
      }

      if (Date.now() - pollWindowStart >= MAX_CONFIRM_POLL_MS) {
        stopPolling();
        setPollTimedOut(true);
      } else if (intervalId === null) {
        intervalId = setInterval(() => {
          if (Date.now() - pollWindowStart >= MAX_CONFIRM_POLL_MS) {
            stopPolling();
            if (!isDisposed) {
              setPollTimedOut(true);
            }
            return;
          }
          void runCheck(false);
        }, POLL_INTERVAL_MS);
      }
    };

    const startTimeout = setTimeout(() => {
      void runCheck(true);
    }, 0);

    return () => {
      isDisposed = true;
      clearTimeout(startTimeout);
      stopPolling();
      controller.abort();
    };
  }, [normalizedCode, pollSessionNonce, fetchOrderStatus]);

  const effectiveCode = statusData?.code || normalizedCode;
  const trackUrl = buildTrackUrl(effectiveCode, savedPhone);

  const finalizePaidSuccess = useCallback(() => {
    if (hasFinalizedPaidRef.current) return;
    hasFinalizedPaidRef.current = true;
    clearCart();
    const latestPhone = getStoredCustomerSession()?.phone?.trim() || "";
    router.push(buildTrackUrl(effectiveCode, latestPhone));
  }, [clearCart, effectiveCode, router]);

  // 5-second auto-close countdown once Payment received modal opens
  useEffect(() => {
    if (!paidModalOpen) return;

    const timer = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1_000);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        finalizePaidSuccess();
      }
    };
    document.addEventListener("keydown", handleKey);

    return () => {
      clearInterval(timer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [paidModalOpen, finalizePaidSuccess]);

  useEffect(() => {
    if (paidModalOpen && countdown <= 0) {
      finalizePaidSuccess();
    }
  }, [paidModalOpen, countdown, finalizePaidSuccess]);

  async function handleRetryPayment() {
    if (!effectiveCode || retryingPayment) return;
    setRetryingPayment(true);
    setRetryError(null);
    try {
      const res = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderCode: effectiveCode }),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (res.ok && isRecord(data) && typeof data.checkoutUrl === "string" && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      const problem = isRecord(data) ? data : null;
      setRetryError(
        resolveErrorMessage(
          problem,
          "Unable to launch Flutterwave checkout right now. Please try again.",
        ),
      );
      // Silently sync order state in case it expired or settled while clicking Retry
      const latest = await fetchOrderStatus(effectiveCode);
      if (
        typeof latest === "object" &&
        latest !== null &&
        PAID_OR_ACTIVE_STATUSES.has(latest.status)
      ) {
        setCountdown(MODAL_COUNTDOWN_SECONDS);
        hasFinalizedPaidRef.current = false;
        setPaidModalOpen(true);
      }
    } catch {
      setRetryError("Network error launching payment. Please check your connection.");
    } finally {
      setRetryingPayment(false);
    }
  }

  function handleCheckAgain() {
    setPollTimedOut(false);
    setPollSessionNonce((n) => n + 1);
  }

  const formattedTotal = statusData?.total?.formatted
    ? statusData.total.formatted
    : statusData?.total && typeof statusData.total.amountMinor === "number"
      ? formatMinorCurrency(
          statusData.total.amountMinor,
          statusData.total.currency,
        )
      : "";

  const isPaidOrder = statusData ? PAID_OR_ACTIVE_STATUSES.has(statusData.status) : false;
  const isFailedAttempt =
    statusData?.status === "PENDING_PAYMENT" &&
    Boolean(statusData.paymentStatus) &&
    TERMINAL_PAYMENT_FAIL_STATUSES.has(
      statusData.paymentStatus as OrderPaymentAttemptStatus,
    );

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-10 md:py-14">
      <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8 text-center space-y-5">
        {loading ? (
          <div className="py-8 space-y-3" aria-live="polite">
            <Loader2 className="h-10 w-10 animate-spin text-[#e31b23] mx-auto" />
            <h1 className="text-xl font-black text-slate-900">
              Checking your payment…
            </h1>
            <p className="text-xs text-slate-500 font-mono">
              Order #{effectiveCode}
            </p>
          </div>
        ) : notFound ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500 mx-auto">
              <HelpCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-black text-slate-900">
                Payment record not found
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                We couldn&apos;t find this payment. If you were charged, contact
                support with your order code
                {normalizedCode && normalizedCode !== "UNKNOWN" ? (
                  <>
                    {" "}
                    (<span className="font-mono font-bold text-slate-900">#{normalizedCode}</span>)
                  </>
                ) : null}
                .
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              <Link
                href="/orders/track"
                className="inline-flex items-center justify-center rounded-xl bg-[#e31b23] px-5 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] transition"
              >
                Track Order
              </Link>
              <Link
                href="/feedback"
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Contact Support
              </Link>
            </div>
          </div>
        ) : fetchError ? (
          <div className="py-4 space-y-4" role="alert">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-600 mx-auto">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-black text-slate-900">
                Couldn&apos;t reach verification
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">{fetchError}</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              <button
                type="button"
                onClick={handleCheckAgain}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#e31b23] px-5 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] transition"
              >
                <RefreshCw className="h-4 w-4" /> Check again
              </button>
              <Link
                href={trackUrl}
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Track order
              </Link>
            </div>
          </div>
        ) : statusData?.status === "EXPIRED" ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-600 mx-auto">
              <Clock className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                Order payment expired
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                This order expired before payment was completed. Your cart is
                still saved. Please check out again.
              </p>
            </div>
            <div className="pt-2">
              <Link
                href="/menu"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#e31b23] px-6 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] transition"
              >
                <UtensilsCrossed className="h-4 w-4" /> Back to menu
              </Link>
            </div>
          </div>
        ) : statusData?.status === "CANCELLED" ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-[#e31b23] mx-auto">
              <XCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                This order was cancelled
              </h1>
              {formattedTotal && (
                <p className="text-xs font-mono font-bold text-slate-500">
                  Order total: {formattedTotal}
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              <Link
                href={trackUrl}
                className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-xs font-bold text-white hover:bg-slate-800 transition"
              >
                Track order
              </Link>
              <Link
                href="/menu"
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Back to menu
              </Link>
            </div>
          </div>
        ) : statusData?.status === "REFUNDED" ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 mx-auto">
              <RotateCcw className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                This order has been refunded
              </h1>
              {formattedTotal && (
                <p className="text-xs font-mono font-bold text-slate-500">
                  {formattedTotal}
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              <Link
                href={trackUrl}
                className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-xs font-bold text-white hover:bg-slate-800 transition"
              >
                Track order
              </Link>
              <Link
                href="/menu"
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Back to menu
              </Link>
            </div>
          </div>
        ) : isFailedAttempt ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-[#e31b23] mx-auto">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode} {formattedTotal ? `· ${formattedTotal}` : ""}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                Payment not completed
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {statusData?.paymentStatus === "MISMATCH"
                  ? "The amount or currency received did not match the order total. You can retry payment or check your order status below."
                  : statusData?.paymentStatus === "ABANDONED"
                    ? "Checkout was closed before payment finished. Your order and cart are still saved."
                    : "Your payment did not go through. Your order is still waiting for payment."}
              </p>
            </div>

            {retryError && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-[#e31b23]"
              >
                {retryError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              <button
                type="button"
                onClick={handleRetryPayment}
                disabled={retryingPayment}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#e31b23] px-5 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] disabled:opacity-60 transition"
              >
                {retryingPayment ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                {retryingPayment ? "Starting checkout…" : "Retry Payment"}
              </button>
              <Link
                href={trackUrl}
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Track order
              </Link>
            </div>
          </div>
        ) : isPaidOrder ? (
          <div className="py-4 space-y-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 mx-auto">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode} {formattedTotal ? `· ${formattedTotal}` : ""}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                Payment received ✓
              </h1>
              <p className="text-xs text-slate-500">
                Preparing live order tracking…
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={finalizePaidSuccess}
                className="inline-flex items-center justify-center rounded-xl bg-[#e31b23] px-6 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] transition"
              >
                Go to order tracking
              </button>
            </div>
          </div>
        ) : (
          /* PENDING_PAYMENT + INITIATED / PENDING / null */
          <div className="py-4 space-y-4" aria-live="polite">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-600 mx-auto">
              {pollTimedOut ? (
                <Clock className="h-7 w-7" />
              ) : (
                <Loader2 className="h-7 w-7 animate-spin" />
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-mono font-bold text-slate-400">
                #{effectiveCode} {formattedTotal ? `· ${formattedTotal}` : ""}
              </p>
              <h1 className="text-xl font-black text-slate-900">
                {pollTimedOut
                  ? "Still confirming. Check again shortly"
                  : "Confirming your payment…"}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {pollTimedOut
                  ? "Flutterwave verification can occasionally take a little longer. Tap Check again to refresh your payment status."
                  : "Hold on for a moment while we confirm your payment notification from Flutterwave."}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
              {pollTimedOut && (
                <button
                  type="button"
                  onClick={handleCheckAgain}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#e31b23] px-5 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-[#c9151c] transition"
                >
                  <RefreshCw className="h-4 w-4" /> Check again
                </button>
              )}
              <Link
                href={trackUrl}
                className="inline-flex items-center justify-center rounded-xl bg-slate-100 px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Track order
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Payment Received Modal (auto-closes after 5s countdown or on Close click) */}
      {paidModalOpen && statusData && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              finalizePaidSuccess();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-received-title"
            className="relative w-full max-w-sm rounded-3xl bg-white border border-slate-100 p-6 sm:p-7 shadow-2xl text-center space-y-4"
          >
            <button
              type="button"
              onClick={finalizePaidSuccess}
              aria-label="Close payment confirmation modal"
              className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="grid h-16 w-16 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 mx-auto border border-emerald-200">
              <CheckCircle2 className="h-9 w-9" />
            </div>

            <div className="space-y-1">
              <h2
                id="payment-received-title"
                className="text-2xl font-black text-slate-900"
              >
                Payment received ✓
              </h2>
              <p className="text-xs font-mono font-bold text-slate-500">
                Order #{effectiveCode}
              </p>
              {formattedTotal && (
                <p className="text-lg font-black text-[#e31b23] font-mono tabular-nums pt-0.5">
                  {formattedTotal}
                </p>
              )}
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              You can close this to see your order tracking.
            </p>

            <p className="text-xs font-semibold text-slate-500 tabular-nums">
              Opening tracking in {Math.max(1, countdown)}…
            </p>

            <button
              type="button"
              onClick={finalizePaidSuccess}
              className="w-full py-3 rounded-xl bg-[#e31b23] hover:bg-[#c9151c] text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-500/20 transition"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
