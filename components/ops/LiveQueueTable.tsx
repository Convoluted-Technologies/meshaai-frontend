"use client";

import { Clock, Loader2, Lock, MessageSquareText } from "lucide-react";
import {
  formatOrderStatus,
  getOpsNextStatus,
  getOpsTransitionLabel,
  getOrderStatusBadgeClass,
} from "@/lib/orderStatus";
import type { OrderStatus, QueueOrder } from "@/lib/types";

export interface LiveQueueTableProps {
  orders: QueueOrder[];
  kitchenTimezone?: string;
  loading: boolean;
  hasError?: boolean;
  updatingOrderId: string | number | null;
  onSelectOrder: (order: QueueOrder) => void;
  onUpdateStatus: (orderId: string | number, nextStatus: OrderStatus) => void;
}

/**
 * Formats an ISO-8601 timestamp in the kitchen's IANA timezone, falling back
 * gracefully to local formatting if the timezone identifier is unsupported.
 */
export function formatInKitchenTimezone(
  iso: string | null | undefined,
  timeZone?: string
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const formatOptions: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  };

  if (timeZone) {
    try {
      return new Intl.DateTimeFormat("en-NG", {
        ...formatOptions,
        timeZone,
      }).format(date);
    } catch {
      // Fall through to default local timezone
    }
  }

  return new Intl.DateTimeFormat("en-NG", formatOptions).format(date);
}

/**
 * Formats queue wait duration in minutes into a compact operational label.
 */
function formatAgeMinutes(ageMinutes: number | null | undefined): string {
  if (typeof ageMinutes !== "number" || !Number.isFinite(ageMinutes)) {
    return "—";
  }
  if (ageMinutes < 1) {
    return "<1m";
  }
  const rounded = Math.floor(ageMinutes);
  if (rounded < 60) {
    return `${rounded}m`;
  }
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function getAgeToneClass(order: QueueOrder): string {
  if (order.viewOnly || order.status === "SCHEDULED") {
    return "text-slate-500 dark:text-slate-400";
  }
  if (
    typeof order.ageMinutes !== "number" ||
    !Number.isFinite(order.ageMinutes)
  ) {
    return "text-slate-500 dark:text-slate-400";
  }
  if (order.ageMinutes >= 35) return "text-red-700 dark:text-red-400 font-bold";
  if (order.ageMinutes >= 20)
    return "text-amber-700 dark:text-amber-400 font-bold";
  return "text-emerald-700 dark:text-emerald-400 font-semibold";
}

/**
 * Computes the displayed subtotal for a `QueueOrder`, preferring an explicit
 * order-level total if present and otherwise summing `items[].subtotal`.
 */
export function formatOrderSubtotal(order: QueueOrder): string {
  if (order.total?.formatted) return order.total.formatted;
  if (typeof order.total?.amountMinor === "number") {
    return `₦${(order.total.amountMinor / 100).toLocaleString()}`;
  }
  const itemsMinor = (order.items ?? []).reduce(
    (sum, item) => sum + (item.subtotal?.amountMinor ?? 0),
    0
  );
  if (itemsMinor === 0 && (order.items?.length ?? 0) === 0) {
    return "—";
  }
  const currency = order.items?.[0]?.subtotal?.currency;
  if (currency && currency !== "NGN") {
    return `${currency} ${(itemsMinor / 100).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `₦${(itemsMinor / 100).toLocaleString()}`;
}

export function LiveQueueTable({
  orders,
  kitchenTimezone,
  loading,
  hasError = false,
  updatingOrderId,
  onSelectOrder,
  onUpdateStatus,
}: LiveQueueTableProps) {
  return (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-950/60 dark:border-slate-800">
            <tr className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <th className="px-4 py-3 font-semibold">Order / Mode</th>
              <th className="px-4 py-3 font-semibold">Items &amp; Notes</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Age / Scheduled</th>
              <th className="px-4 py-3 font-semibold">Subtotal</th>
              <th className="px-4 py-3 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
            {loading && orders.length === 0 ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  <td colSpan={6} className="px-4 py-4">
                    <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                  </td>
                </tr>
              ))
            ) : orders.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-12 text-center text-slate-500 dark:text-slate-400 italic"
                >
                  {hasError
                    ? "Unable to load orders. Click Retry above to try again."
                    : "No orders in the live fulfilment queue right now."}
                </td>
              </tr>
            ) : (
              // Preserve backend ordering verbatim (CONFIRMED/PREPARING oldest-first, then SCHEDULED)
              orders.map((order) => {
                const isPreOrder = order.deliveryMode === "PRE_ORDER";
                const isViewOnly = Boolean(order.viewOnly);
                const nextStatus = getOpsNextStatus(order.status);
                const transitionLabel = getOpsTransitionLabel(order.status);
                const isUpdating = updatingOrderId === order.id;
                const items = order.items ?? [];
                const noteText = order.customerNote?.trim();

                return (
                  <tr
                    key={order.id}
                    onClick={() => onSelectOrder(order)}
                    className={`transition-colors cursor-pointer ${
                      isViewOnly
                        ? "bg-slate-50/70 hover:bg-slate-100/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/40"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    }`}
                  >
                    {/* Order Code + Delivery Mode + View-Only Badge */}
                    <td className="px-4 py-3.5 whitespace-nowrap align-top">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectOrder(order);
                        }}
                        aria-label={`Inspect prep details for order ${order.code}`}
                        className="font-mono font-bold text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 underline-offset-2 hover:underline text-left"
                      >
                        {order.code}
                      </button>
                      {order.customerName?.trim() && (
                        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 mt-0.5 truncate max-w-[160px]">
                          {order.customerName.trim()}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            isPreOrder
                              ? "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/35"
                              : "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35"
                          }`}
                        >
                          {isPreOrder ? "PRE-ORDER" : "NOW"}
                        </span>
                        {isViewOnly && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35">
                            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>Pre-Order (View Only)</span>
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Structured Per-Item Prep Lines + Indented Modifiers + Inline Note Snippet */}
                    <td className="px-4 py-3.5 align-top max-w-[290px]">
                      {items.length === 0 ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        <ul className="space-y-1.5">
                          {items.map((item, idx) => (
                            <li key={`${item.presetId}-${idx}`}>
                              <div className="text-slate-900 dark:text-white font-medium leading-snug">
                                <span className="font-mono text-amber-700 dark:text-amber-300 font-bold mr-1">
                                  {item.quantity}×
                                </span>
                                <span>{item.presetName}</span>
                              </div>
                              {item.options && item.options.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {item.options.map((opt, optIdx) => (
                                    <span
                                      key={`${opt.groupId}-${opt.optionId}-${optIdx}`}
                                      className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-200 leading-tight"
                                    >
                                      <span className="text-emerald-700 dark:text-emerald-400/90 font-semibold mr-1">
                                        {opt.groupName}:
                                      </span>
                                      <span>{opt.optionName}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                              {item.modifiers && item.modifiers.length > 0 && (
                                <ul className="pl-3 mt-0.5 border-l border-amber-400/70 dark:border-amber-500/35 space-y-0.5">
                                  {item.modifiers.map((mod, modIdx) => (
                                    <li
                                      key={`${mod.modifierId}-${modIdx}`}
                                      className="text-[11px] text-slate-700 dark:text-slate-300 leading-tight"
                                    >
                                      + {mod.modifierName}{" "}
                                      <span className="font-mono text-amber-700 dark:text-amber-300 font-semibold">
                                        × {mod.quantity}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {noteText && (
                        <div
                          title={noteText}
                          className="mt-2 inline-flex items-start gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] text-amber-900 dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-200 max-w-full"
                        >
                          <MessageSquareText
                            className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="line-clamp-2 break-words">
                            {noteText}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3.5 whitespace-nowrap align-top">
                      <span
                        className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${getOrderStatusBadgeClass(
                          order.status
                        )}`}
                      >
                        {formatOrderStatus(order.status)}
                      </span>
                    </td>

                    {/* Age & ScheduledFor in Kitchen Timezone */}
                    <td className="px-4 py-3.5 whitespace-nowrap align-top">
                      <div
                        className={`inline-flex items-center gap-1 font-mono text-xs ${getAgeToneClass(
                          order
                        )}`}
                      >
                        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{formatAgeMinutes(order.ageMinutes)}</span>
                      </div>
                      {order.scheduledFor && (
                        <div className="text-[10px] text-indigo-700 dark:text-indigo-300 mt-1">
                          For:{" "}
                          {formatInKitchenTimezone(
                            order.scheduledFor,
                            kitchenTimezone
                          )}
                        </div>
                      )}
                    </td>

                    {/* Items Subtotal */}
                    <td className="px-4 py-3.5 font-bold text-slate-900 dark:text-white whitespace-nowrap align-top">
                      {formatOrderSubtotal(order)}
                    </td>

                    {/* Action (gated when viewOnly === true) */}
                    <td
                      className="px-4 py-3.5 whitespace-nowrap align-top"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isViewOnly ? (
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          title="Pre-order is view-only until kitchen opening"
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-500 dark:border-slate-700 cursor-not-allowed opacity-70"
                        >
                          <Lock className="w-3 h-3" aria-hidden="true" />
                          <span>View Only</span>
                        </button>
                      ) : nextStatus && transitionLabel ? (
                        <button
                          type="button"
                          disabled={isUpdating}
                          aria-label={`${transitionLabel} for order ${order.code}`}
                          onClick={() => onUpdateStatus(order.id, nextStatus)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25 dark:hover:bg-amber-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          {isUpdating && (
                            <Loader2
                              className="w-3 h-3 animate-spin"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {isUpdating ? "Updating…" : transitionLabel}
                          </span>
                        </button>
                      ) : order.status === "PREPARING" ? (
                        <span className="inline-flex items-center text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80 whitespace-nowrap">
                          Ready for rider pickup
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500 dark:text-slate-500 italic">
                          No action
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
