"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Loader2, RotateCcw, X } from "lucide-react";
import type { RiderPoolOrder } from "@/lib/types";

const MAX_REASON_LENGTH = 512;

export interface RiderCancelModalProps {
  /** Order being released back to the Active pool, or `null` when closed. */
  order: RiderPoolOrder | null;
  /** True while `POST /api/rider/orders/{id}/cancel` is in flight. */
  submitting: boolean;
  /** Server or validation error message displayed inside the dialog. */
  errorMessage: string | null;
  /** Closes the modal without releasing the order. */
  onClose: () => void;
  /** Submits the trimmed free-text reason to release the order. */
  onConfirm: (order: RiderPoolOrder, reason: string) => void | Promise<void>;
}

/**
 * Accessible bottom-sheet / modal dialog requiring a free-text cancellation reason
 * (1–512 chars) before releasing an `On Transit` order back to the Active pool.
 */
export function RiderCancelModal({
  order,
  submitting,
  errorMessage,
  onClose,
  onConfirm,
}: RiderCancelModalProps) {
  if (!order) {
    return null;
  }

  return (
    <RiderCancelModalContent
      key={order.id}
      order={order}
      submitting={submitting}
      errorMessage={errorMessage}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

interface RiderCancelModalContentProps {
  order: RiderPoolOrder;
  submitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onConfirm: (order: RiderPoolOrder, reason: string) => void | Promise<void>;
}

function RiderCancelModalContent({
  order,
  submitting,
  errorMessage,
  onClose,
  onConfirm,
}: RiderCancelModalContentProps) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const textareaId = useId();

  const trimmedLength = reason.trim().length;
  const isOverLimit = trimmedLength > MAX_REASON_LENGTH;
  const canSubmit = !submitting && trimmedLength > 0 && !isOverLimit;

  // Focus textarea once on open and restore prior focus strictly on modal unmount
  useEffect(() => {
    const prevFocus =
      typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null;
    textareaRef.current?.focus();

    return () => {
      prevFocus?.focus?.();
    };
  }, []);

  // Support Escape-to-close whenever a release request is not in flight
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, submitting]);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;

    const trimmed = reason.trim();
    if (!trimmed) {
      setLocalError("Please enter a short reason before releasing this order.");
      textareaRef.current?.focus();
      return;
    }

    if (trimmed.length > MAX_REASON_LENGTH) {
      setLocalError(
        `Reason must be ${MAX_REASON_LENGTH} characters or fewer.`
      );
      return;
    }

    setLocalError(null);
    void onConfirm(order, trimmed);
  }

  const displayedError = localError || errorMessage;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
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
        aria-describedby={descriptionId}
        className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="text-lg font-extrabold tracking-tight text-slate-900"
            >
              Release Order{" "}
              <span className="font-mono text-[#e31b23]">{order.code}</span>?
            </h2>
            <p
              id={descriptionId}
              className="mt-1 text-xs leading-relaxed text-slate-600"
            >
              This returns the order to the Active pool so another rider can
              take over. No SMS will be sent to the customer.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close release delivery dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor={textareaId}
                className="text-xs font-extrabold uppercase tracking-wider text-slate-700"
              >
                Reason <span className="text-red-600">*</span>
              </label>
              <span
                className={`font-mono text-[11px] font-bold ${
                  isOverLimit ? "text-red-600" : "text-slate-400"
                }`}
              >
                {trimmedLength} / {MAX_REASON_LENGTH}
              </span>
            </div>

            <textarea
              ref={textareaRef}
              id={textareaId}
              rows={3}
              maxLength={MAX_REASON_LENGTH}
              required
              disabled={submitting}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="e.g. Flat tyre near Admiralty Way, need another rider to take over"
              className="w-full resize-none rounded-2xl border border-slate-300 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#e31b23] focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-100 disabled:opacity-60"
            />
          </div>

          {displayedError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <span>{displayedError}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex min-h-[48px] items-center justify-center rounded-2xl border border-slate-200 bg-slate-100 px-4 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-50"
            >
              Keep Delivery
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl bg-[#e31b23] px-4 text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-[#c9151c] active:bg-[#b01218] focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Releasing…</span>
                </>
              ) : (
                <>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Release Order</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
