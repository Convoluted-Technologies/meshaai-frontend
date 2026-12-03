"use client";

import { Clock, Loader2, Lock, MessageSquareText } from "lucide-react";
import type { QueueOrder } from "@/lib/types";

export interface LiveQueueTableProps {
  orders: QueueOrder[];
  kitchenTimezone?: string;
  loading: boolean;
  hasError?: boolean;
  updatingOrderId: string | number | null;
  onSelectOrder: (order: QueueOrder) => void;
  onUpdateStatus: (orderId: string | number, nextStatus: string) => void;
}

const QUEUE_STATUS_NEXT: Record<string, string> = {
  PAID: "CONFIRMED",
  CONFIRMED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
};

const QUEUE_STATUS_LABELS: Record<string, string> = {
  PAID: "Mark Confirmed",
  CONFIRMED: "Start Preparing",
  PREPARING: "Out for Delivery",
};

function getQueueStatusBadgeClass(status: string): string {
  const map: Record<string, string> = {
    PAID: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    SCHEDULED: "bg-indigo-500/15 text-indigo-300 border-indigo-500/35",
    CONFIRMED: "bg-violet-500/15 text-violet-400 border-violet-500/30",
    PREPARING: "bg-orange-500/15 text-orange-400 border-orange-500/30",
    OUT_FOR_DELIVERY: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    DELIVERED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    CANCELLED: "bg-red-500/15 text-red-400 border-red-500/30",
  };
  return map[status] || "bg-slate-700/50 text-slate-300 border-slate-600";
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
    return "text-slate-400";
  }
  if (typeof order.ageMinutes !== "number" || !Number.isFinite(order.ageMinutes)) {
    return "text-slate-400";
  }
  if (order.ageMinutes >= 35) return "text-red-400 font-bold";
  if (order.ageMinutes >= 20) return "text-amber-400 font-bold";
  return "text-emerald-400 font-semibold";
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
    <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800">
            <tr className="text-[10px] uppercase tracking-wider text-slate-500">
              <th className="px-4 py-3 font-semibold">Order / Mode</th>
              <th className="px-4 py-3 font-semibold">Items</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Age / Scheduled</th>
              <th className="px-4 py-3 font-semibold">Subtotal</th>
              <th className="px-4 py-3 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {loading && orders.length === 0 ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  <td colSpan={6} className="px-4 py-4">
                    <div className="h-4 bg-slate-800 rounded w-full" />
                  </td>
                </tr>
              ))
            ) : orders.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-12 text-center text-slate-500 italic"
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
                const nextStatus = QUEUE_STATUS_NEXT[order.status];
                const isUpdating = updatingOrderId === order.id;
                const items = order.items ?? [];
                const itemCount = items.reduce(
                  (sum, item) => sum + (item.quantity || 1),
                  0
                );
                const itemsSummary = items
                  .map((item) => `${item.quantity}× ${item.presetName}`)
                  .join(", ");

                return (
                  <tr
                    key={order.id}
                    onClick={() => onSelectOrder(order)}
                    className={`transition-colors cursor-pointer ${
                      isViewOnly
                        ? "bg-slate-900/60 hover:bg-slate-800/40"
                        : "hover:bg-slate-800/50"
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
                        className="font-mono font-bold text-amber-400 hover:text-amber-300 underline-offset-2 hover:underline text-left"
                      >
                        {order.code}
                      </button>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            isPreOrder
                              ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/35"
                              : "bg-sky-500/15 text-sky-300 border-sky-500/35"
                          }`}
                        >
                          {isPreOrder ? "PRE-ORDER" : "NOW"}
                        </span>
                        {isViewOnly && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35">
                            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>Pre-Order (View Only)</span>
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Prep Items Summary & Customer Note Indicator */}
                    <td className="px-4 py-3.5 align-top max-w-[260px]">
                      <div
                        className="text-white font-medium line-clamp-2"
                        title={itemsSummary || undefined}
                      >
                        {itemsSummary || "—"}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-slate-500">
                        <span>
                          {itemCount} item{itemCount !== 1 ? "s" : ""}
                        </span>
                        {order.customerNote && (
                          <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                            <MessageSquareText
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                            <span>Note</span>
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3.5 whitespace-nowrap align-top">
                      <span
                        className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${getQueueStatusBadgeClass(
                          order.status
                        )}`}
                      >
                        {order.status.replace(/_/g, " ")}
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
                        <div className="text-[10px] text-indigo-300 mt-1">
                          For:{" "}
                          {formatInKitchenTimezone(
                            order.scheduledFor,
                            kitchenTimezone
                          )}
                        </div>
                      )}
                    </td>

                    {/* Items Subtotal */}
                    <td className="px-4 py-3.5 font-bold text-white whitespace-nowrap align-top">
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
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-70"
                        >
                          <Lock className="w-3 h-3" aria-hidden="true" />
                          <span>View Only</span>
                        </button>
                      ) : nextStatus ? (
                        <button
                          type="button"
                          disabled={isUpdating}
                          aria-label={`${QUEUE_STATUS_LABELS[order.status]} for order ${order.code}`}
                          onClick={() => onUpdateStatus(order.id, nextStatus)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/25 hover:bg-amber-500/20 transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          {isUpdating && (
                            <Loader2
                              className="w-3 h-3 animate-spin"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {isUpdating
                              ? "Updating…"
                              : QUEUE_STATUS_LABELS[order.status]}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-600 italic">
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
