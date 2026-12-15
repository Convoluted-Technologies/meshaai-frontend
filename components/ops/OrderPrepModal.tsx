"use client";

import { useEffect, useRef } from "react";
import {
  AlertCircle,
  Bike,
  Loader2,
  Lock,
  MessageSquareText,
  X,
} from "lucide-react";
import {
  formatOrderStatus,
  getOpsNextStatus,
  getOpsTransitionLabel,
  getOrderStatusBadgeClass,
} from "@/lib/orderStatus";
import {
  formatInKitchenTimezone,
  formatOrderSubtotal,
} from "@/components/ops/LiveQueueTable";
import type { Order, OrderStatus, QueueOrder } from "@/lib/types";

export type PrepModalOrder =
  | { source: "queue"; order: QueueOrder }
  | { source: "history"; order: Order };

export interface OrderPrepModalProps {
  selected: PrepModalOrder;
  kitchenTimezone: string;
  kitchenName?: string;
  updating: boolean;
  error: string | null;
  onClose: () => void;
  onClearError: () => void;
  onTransition: (
    orderId: string | number,
    nextStatus: OrderStatus
  ) => Promise<void>;
}

function formatNGN(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString()}`;
}

export function OrderPrepModal({
  selected,
  kitchenTimezone,
  kitchenName,
  updating,
  error,
  onClose,
  onClearError,
  onTransition,
}: OrderPrepModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Move keyboard focus into the dialog on open and restore focus to the trigger on close
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButtonRef.current?.focus();

    return () => {
      previouslyFocused?.focus();
    };
  }, []);

  // Dismiss modal on Escape unless a status transition is actively in flight
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !updating) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, updating]);

  const isQueue = selected.source === "queue";
  const isViewOnly = isQueue && Boolean(selected.order.viewOnly);
  const isReadyForPickup = !isViewOnly && selected.order.status === "PREPARING";
  const nextStatus = getOpsNextStatus(selected.order.status);
  const transitionLabel = getOpsTransitionLabel(selected.order.status);
  const customerNote = (
    isQueue ? selected.order.customerNote : selected.order.note
  )?.trim();

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => {
        if (!updating) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-prep-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-800 shrink-0 bg-slate-900">
          <div className="space-y-1.5 min-w-0">
            <h3
              id="order-prep-modal-title"
              className="font-black text-white text-base"
            >
              Order {selected.order.code}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getOrderStatusBadgeClass(
                  selected.order.status
                )}`}
              >
                {formatOrderStatus(selected.order.status)}
              </span>
              {isQueue && (
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    selected.order.deliveryMode === "PRE_ORDER"
                      ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/35"
                      : "bg-sky-500/15 text-sky-300 border-sky-500/35"
                  }`}
                >
                  {selected.order.deliveryMode === "PRE_ORDER"
                    ? "PRE-ORDER"
                    : "NOW"}
                </span>
              )}
              {isViewOnly && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>Pre-Order (View Only)</span>
                </span>
              )}
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            disabled={updating}
            onClick={onClose}
            aria-label={`Close details for order ${selected.order.code}`}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-400 hover:text-white flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Inline RFC 7807 Error Banner */}
          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="flex items-start justify-between gap-2.5 rounded-xl bg-red-500/10 border border-red-500/35 px-3.5 py-3 text-xs text-red-200"
            >
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="w-4 h-4 text-red-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span className="leading-relaxed">{error}</span>
              </div>
              <button
                type="button"
                onClick={onClearError}
                aria-label="Dismiss transition error"
                className="text-red-300 hover:text-white p-0.5 rounded transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Metadata Cards */}
          {isQueue ? (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-800">
                  <p className="text-slate-500 mb-1">
                    {selected.order.customerName || selected.order.customerPhone
                      ? "Customer"
                      : selected.order.confirmedAt
                        ? "Confirmed At"
                        : "Kitchen"}
                  </p>
                  {selected.order.customerName && (
                    <p className="font-bold text-white truncate">
                      {selected.order.customerName}
                    </p>
                  )}
                  <p className="font-mono font-bold text-white truncate">
                    {selected.order.customerPhone
                      ? selected.order.customerPhone
                      : selected.order.customerName
                        ? selected.order.kitchenName || kitchenName || "—"
                        : selected.order.confirmedAt
                          ? formatInKitchenTimezone(
                              selected.order.confirmedAt,
                              kitchenTimezone
                            )
                          : selected.order.kitchenName || kitchenName || "—"}
                  </p>
                </div>
                <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-800">
                  <p className="text-slate-500 mb-1">Items Subtotal</p>
                  <p className="font-bold text-amber-400">
                    {formatOrderSubtotal(selected.order)}
                  </p>
                </div>
              </div>

              {selected.order.scheduledFor && (
                <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-xl p-3 text-xs">
                  <p className="text-indigo-300 font-semibold mb-0.5">
                    Scheduled For ({kitchenTimezone})
                  </p>
                  <p className="text-white font-mono">
                    {formatInKitchenTimezone(
                      selected.order.scheduledFor,
                      kitchenTimezone
                    )}
                  </p>
                </div>
              )}

              {selected.order.deliveryAddress && (
                <div className="bg-slate-800/80 rounded-xl p-3 text-xs border border-slate-800">
                  <p className="text-slate-500 mb-1">Delivery Address</p>
                  <p className="text-slate-200">
                    {selected.order.deliveryAddress}
                  </p>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-800">
                  <p className="text-slate-500 mb-1">Customer</p>
                  {selected.order.customerName && (
                    <p className="font-bold text-white truncate">
                      {selected.order.customerName}
                    </p>
                  )}
                  <p className="font-mono font-bold text-white">
                    {selected.order.phone || "—"}
                  </p>
                </div>
                <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-800">
                  <p className="text-slate-500 mb-1">Total</p>
                  <p className="font-bold text-amber-400">
                    {formatNGN(selected.order.totalKobo || 0)}
                  </p>
                </div>
              </div>

              <div className="bg-slate-800/80 rounded-xl p-3 text-xs border border-slate-800">
                <p className="text-slate-500 mb-1">Delivery Address</p>
                <p className="text-slate-200">
                  {selected.order.location?.address || "—"}
                </p>
                {selected.order.location?.landmark && (
                  <p className="text-slate-400 text-[11px] mt-1">
                    Landmark: {selected.order.location.landmark}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Prominent Customer Prep Note Callout */}
          {customerNote && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-400">
                <MessageSquareText
                  className="w-3.5 h-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>Customer Prep Note</span>
              </div>
              <p className="text-xs text-amber-100 leading-relaxed whitespace-pre-wrap break-words">
                {customerNote}
              </p>
            </div>
          )}

          {/* Prep Line Items & Modifiers */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Prep Items &amp; Add-ons
            </p>

            {isQueue ? (
              selected.order.items.length === 0 ? (
                <p className="text-xs text-slate-500 italic">
                  No line items recorded.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {selected.order.items.map((item, idx) => (
                    <div
                      key={`${item.presetId}-${idx}`}
                      className="bg-slate-800/80 border border-slate-700/70 rounded-xl p-3 text-xs space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-bold text-white">
                            <span className="font-mono text-amber-400 mr-1.5">
                              {item.quantity}×
                            </span>
                            {item.presetName}
                          </p>
                        </div>
                        <p className="font-mono font-bold text-slate-300 shrink-0">
                          {item.subtotal?.formatted ||
                            formatNGN(item.subtotal?.amountMinor ?? 0)}
                        </p>
                      </div>

                      {item.options && item.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {item.options.map((opt, optIdx) => (
                            <span
                              key={`${opt.groupId}-${opt.optionId}-${optIdx}`}
                              className="inline-flex items-center rounded-md bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                            >
                              <span className="text-emerald-400/90 font-semibold mr-1">
                                {opt.groupName}:
                              </span>
                              <span>{opt.optionName}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {item.modifiers && item.modifiers.length > 0 && (
                        <ul
                          aria-label={`Modifiers for ${item.presetName}`}
                          className="pl-3 border-l-2 border-amber-500/40 space-y-1"
                        >
                          {item.modifiers.map((mod, modIdx) => (
                            <li
                              key={`${mod.modifierId}-${modIdx}`}
                              className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                            >
                              <span>
                                + {mod.modifierName}{" "}
                                <span className="font-mono font-bold text-amber-300">
                                  × {mod.quantity}
                                </span>
                              </span>
                              {mod.subtotal?.formatted && (
                                <span className="font-mono text-slate-400 shrink-0">
                                  {mod.subtotal.formatted}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )
            ) : selected.order.items.length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                No line items recorded.
              </p>
            ) : (
              <div className="space-y-2.5">
                {selected.order.items.map((item, idx) => (
                  <div
                    key={`${item.presetId}-${idx}`}
                    className="bg-slate-800/80 border border-slate-700/70 rounded-xl p-3 text-xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-white">
                          <span className="font-mono text-amber-400 mr-1.5">
                            {item.qty}×
                          </span>
                          {item.presetName}
                        </p>
                      </div>
                      <p className="font-mono font-bold text-slate-300 shrink-0">
                        {formatNGN(item.totalKobo || 0)}
                      </p>
                    </div>

                    {item.options && item.options.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.options.map((opt, optIdx) => (
                          <span
                            key={`${opt.groupId}-${opt.optionId}-${optIdx}`}
                            className="inline-flex items-center rounded-md bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                          >
                            <span className="text-emerald-400/90 font-semibold mr-1">
                              {opt.groupName}:
                            </span>
                            <span>{opt.optionName}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {item.extras && item.extras.length > 0 && (
                      <ul
                        aria-label={`Modifiers for ${item.presetName}`}
                        className="pl-3 border-l-2 border-amber-500/40 space-y-1"
                      >
                        {item.extras.map((extra, extraIdx) => (
                          <li
                            key={`${extra.extraId}-${extraIdx}`}
                            className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                          >
                            <span>
                              + {extra.name}{" "}
                              <span className="font-mono font-bold text-amber-300">
                                × {extra.quantity ?? 1}
                              </span>
                            </span>
                            {(extra.priceFormatted || extra.priceKobo > 0) && (
                              <span className="font-mono text-slate-400 shrink-0">
                                {extra.priceFormatted ||
                                  formatNGN(extra.priceKobo)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer: View-Only Lock Notice, Passive Rider Pickup Notice, OR Single Forward Transition Button */}
        {(isViewOnly || isReadyForPickup || (nextStatus && transitionLabel)) && (
          <div className="p-5 pt-4 border-t border-slate-800 shrink-0 bg-slate-900">
            {isViewOnly ? (
              <div className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-300">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  This pre-order is view-only and cannot be transitioned until
                  the kitchen opens.
                </span>
              </div>
            ) : isReadyForPickup ? (
              <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-800/80 border border-slate-700 text-xs text-slate-300">
                <Bike
                  className="w-4 h-4 text-amber-400 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  Ready for rider pickup — riders claim prepared orders from the
                  Rider Pool.
                </span>
              </div>
            ) : nextStatus && transitionLabel ? (
              <button
                type="button"
                disabled={updating}
                aria-label={`${transitionLabel} for order ${selected.order.code}`}
                onClick={() => void onTransition(selected.order.id, nextStatus)}
                className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-black text-sm rounded-xl transition-all inline-flex items-center justify-center gap-2"
              >
                {updating && (
                  <Loader2
                    className="w-4 h-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {updating ? "Updating…" : `→ ${transitionLabel}`}
                </span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
