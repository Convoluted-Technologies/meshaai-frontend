"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { AlertCircle, CreditCard, Loader2, ShieldAlert, X } from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import {
  formatMinorCurrency,
  normalizeCurrencyCode,
  parseMajorToMinor,
} from "@/lib/currency";
import { resolveErrorMessage } from "@/lib/errorCodes";
import { formatOrderStatus } from "@/lib/orderStatus";
import type { AdminRefundRecord } from "@/lib/types";

export interface AdminRefundModalTarget {
  orderId: string;
  orderCode: string;
  currency: string;
  totalMinor?: number | null;
  status?: string;
}

export interface AdminRefundModalProps {
  target: AdminRefundModalTarget | null;
  onClose: () => void;
  onSuccess: (refund: AdminRefundRecord) => void;
}

interface RFCViolationLike {
  field?: string;
  message?: string;
  defaultMessage?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `refund_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function extractRefundError(raw: unknown): string {
  if (!isRecord(raw)) {
    return "Unable to issue refund right now. Please try again.";
  }
  const baseMessage = resolveErrorMessage(
    raw as { code?: string; errorCode?: string; detail?: string; message?: string; title?: string },
    "Unable to issue refund right now."
  );
  if (Array.isArray(raw.violations) && raw.violations.length > 0) {
    const first = raw.violations[0] as RFCViolationLike;
    const msg = first?.message || first?.defaultMessage;
    if (msg && !baseMessage.includes(msg)) {
      return `${baseMessage} (${msg})`;
    }
  }
  return baseMessage;
}

/**
 * Accessible Super Admin Refund Modal (`POST /api/admin/orders/[id]/refunds`).
 * Holds one `Idempotency-Key` per modal open session, accepts human-readable
 * major currency amounts (blank = full refund) converted cleanly to `amountMinor`,
 * and renders inline RFC 7807 validation/policy errors without `window.alert()`.
 */
export function AdminRefundModal({
  target,
  onClose,
  onSuccess,
}: AdminRefundModalProps) {
  if (!target) {
    return null;
  }

  return (
    <AdminRefundModalContent
      key={`${target.orderId}:${target.orderCode}`}
      target={target}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

function AdminRefundModalContent({
  target,
  onClose,
  onSuccess,
}: {
  target: AdminRefundModalTarget;
  onClose: () => void;
  onSuccess: (refund: AdminRefundRecord) => void;
}) {
  const titleId = useId();
  const amountInputId = useId();
  const reasonInputId = useId();

  const [idempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [majorAmountInput, setMajorAmountInput] = useState("");
  const [reason, setReason] = useState("Admin customer resolution");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const currency = normalizeCurrencyCode(target.currency);

  const parsedAmount = useMemo(
    () => parseMajorToMinor(majorAmountInput),
    [majorAmountInput]
  );

  const exceedsOrderTotal = useMemo(() => {
    if (
      !parsedAmount.valid ||
      parsedAmount.amountMinor === undefined ||
      typeof target.totalMinor !== "number" ||
      target.totalMinor <= 0
    ) {
      return false;
    }
    return parsedAmount.amountMinor > target.totalMinor;
  }, [parsedAmount, target.totalMinor]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [submitting, onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;

    if (!parsedAmount.valid) {
      setSubmitError(parsedAmount.error || "Invalid refund amount.");
      return;
    }

    if (exceedsOrderTotal && typeof target.totalMinor === "number") {
      setSubmitError(
        `Partial refund cannot exceed the order total (${formatMinorCurrency(
          target.totalMinor,
          currency
        )}).`
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    try {
      const trimmedReason = reason.trim();
      const bodyPayload: { amountMinor?: number; reason?: string } = {};
      if (parsedAmount.amountMinor !== undefined) {
        bodyPayload.amountMinor = parsedAmount.amountMinor;
      }
      if (trimmedReason) {
        bodyPayload.reason = trimmedReason.slice(0, 512);
      }

      const res = await adminFetch(
        `/api/admin/orders/${encodeURIComponent(target.orderId)}/refunds`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify(bodyPayload),
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(extractRefundError(data));
        return;
      }

      const record =
        isRecord(data) && isRecord(data.refund)
          ? (data.refund as unknown as AdminRefundRecord)
          : (data as unknown as AdminRefundRecord);

      onSuccess(record);
    } catch {
      setSubmitError(
        "Network error submitting refund. You can safely retry with the same request key."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 w-full max-w-md shadow-2xl space-y-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id={titleId}
              className="font-black text-slate-900 dark:text-white text-lg flex items-center gap-2"
            >
              <CreditCard className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Issue Order Refund</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Order{" "}
              <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                #{target.orderCode}
              </span>
              {target.status && (
                <span className="ml-2 text-slate-500">
                  ({formatOrderStatus(target.status)})
                </span>
              )}
            </p>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close refund dialog"
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-white flex items-center justify-center disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {typeof target.totalMinor === "number" && target.totalMinor > 0 && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400 font-semibold">Order Total</span>
            <span className="font-mono font-black text-slate-900 dark:text-white">
              {formatMinorCurrency(target.totalMinor, currency)}{" "}
              <span className="text-slate-500 font-normal">({currency})</span>
            </span>
          </div>
        )}

        {target.status === "CANCELLED" && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Cancelled order refund retry: submits directly to settle or re-attempt an uncompleted automatic refund.
            </span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor={amountInputId}
              className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider block"
            >
              Amount in {currency} (blank = full refund)
            </label>
            <input
              id={amountInputId}
              type="text"
              inputMode="decimal"
              disabled={submitting}
              placeholder={currency === "NGN" ? "e.g. 1500 (blank = full refund)" : "e.g. 12.50 (blank = full refund)"}
              value={majorAmountInput}
              onChange={(e) => {
                setMajorAmountInput(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all disabled:opacity-60"
            />
            {majorAmountInput.trim() && (
              parsedAmount.valid && parsedAmount.amountMinor !== undefined ? (
                <p
                  className={`text-[11px] font-mono ${
                    exceedsOrderTotal ? "text-red-600 dark:text-red-400 font-semibold" : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  Will refund{" "}
                  <strong className="text-slate-900 dark:text-slate-200">
                    {formatMinorCurrency(parsedAmount.amountMinor, currency)}
                  </strong>{" "}
                  ({parsedAmount.amountMinor.toLocaleString()} minor units)
                </p>
              ) : (
                <p className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                  {parsedAmount.error}
                </p>
              )
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={reasonInputId}
              className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider block"
            >
              Reason
            </label>
            <input
              id={reasonInputId}
              type="text"
              maxLength={512}
              disabled={submitting}
              placeholder="Admin customer resolution"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all disabled:opacity-60"
            />
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-800 dark:text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          <p className="text-[10px] font-mono text-slate-500 truncate" title={idempotencyKey}>
            Idempotency-Key: {idempotencyKey}
          </p>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !parsedAmount.valid || exceedsOrderTotal}
              className="flex-1 py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-black text-sm rounded-xl shadow-lg shadow-red-500/25 transition-all inline-flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{submitting ? "Processing…" : "Issue Refund"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
