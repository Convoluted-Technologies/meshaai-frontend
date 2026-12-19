/**
 * Pure 25-minute delivery SLA countdown calculation utilities for Kitchen OPS
 * (`/ops`) and Rider (`/rider`) portals.
 *
 * Design invariants:
 * - Target SLA window: 25 minutes (1,500 seconds) anchored to `confirmedAt`
 *   (falling back to `createdAt` only if `confirmedAt` is absent/unparseable
 *   on an already-active order).
 * - Active statuses only: `CONFIRMED`, `PREPARING`, `OUT_FOR_DELIVERY`.
 *   Pre-orders (`SCHEDULED` or `viewOnly === true`) never tick.
 *   Unpaid (`PENDING_PAYMENT`, `PAID`) and terminal statuses (`DELIVERED`,
 *   `CANCELLED`, `EXPIRED`, `REFUNDED`) return `{ kind: 'hidden' }`.
 * - Overdue cap: at `remaining <= 0` (including `00:00`), flips to `Late +mm:ss`
 *   up to 15 minutes overdue (`elapsed` in `[25:00, 40:00)`), then locks to a
 *   static `Late 15m+` badge so no timer ticks indefinitely.
 */

export const SLA_TARGET_SECONDS = 25 * 60; // 1,500s (25 minutes)
export const SLA_MAX_OVERDUE_SECONDS = 15 * 60; // 900s (15 minutes late cap)
export const SLA_WARNING_THRESHOLD_SECONDS = 10 * 60; // 600s (05:01–10:00 amber)
export const SLA_URGENT_THRESHOLD_SECONDS = 5 * 60; // 300s (00:01–05:00 red)

export const ACTIVE_SLA_STATUSES: ReadonlySet<string> = new Set([
  "CONFIRMED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
]);

export type SlaUrgency = "ok" | "warning" | "urgent";

export interface OrderSlaTimingInput {
  status: string;
  confirmedAt?: string | null;
  createdAt?: string | null;
  viewOnly?: boolean;
}

export interface ComputeOrderSlaInput extends OrderSlaTimingInput {
  /** Current client epoch time in milliseconds, or `null` prior to hydration. */
  nowMs: number | null;
}

export type OrderSlaState =
  | { kind: "hidden" }
  | { kind: "scheduled"; label: "Pre-order"; ariaLabel: string }
  | {
      kind: "counting";
      remainingSeconds: number;
      urgency: SlaUrgency;
      label: string;
      ariaLabel: string;
    }
  | {
      kind: "overdue";
      overdueSeconds: number;
      label: string;
      ariaLabel: string;
    }
  | {
      kind: "overdue_capped";
      label: "Late 15m+";
      ariaLabel: string;
    };

/**
 * Parses an ISO-8601 timestamp into finite epoch milliseconds, or returns `null`.
 */
export function parseSlaTimestampMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Resolves the SLA anchor timestamp (`confirmedAt` preferred, falling back to
 * `createdAt` if absent or unparseable).
 */
export function resolveOrderSlaStartMs(
  order: Pick<OrderSlaTimingInput, "confirmedAt" | "createdAt">
): number | null {
  return (
    parseSlaTimestampMs(order.confirmedAt) ??
    parseSlaTimestampMs(order.createdAt)
  );
}

/**
 * Formats a non-negative duration in seconds as `MM:SS` (zero-padded).
 */
export function formatSlaMmSs(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDurationWords(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  const minPart = `${mins} ${mins === 1 ? "minute" : "minutes"}`;
  const secPart = `${secs} ${secs === 1 ? "second" : "seconds"}`;
  if (mins === 0) return secPart;
  if (secs === 0) return minPart;
  return `${minPart} ${secPart}`;
}

/**
 * Computes the discriminated SLA countdown state for an order at `nowMs`.
 */
export function computeOrderSlaState({
  status,
  confirmedAt,
  createdAt,
  viewOnly = false,
  nowMs,
}: ComputeOrderSlaInput): OrderSlaState {
  if (viewOnly || status === "SCHEDULED") {
    return {
      kind: "scheduled",
      label: "Pre-order",
      ariaLabel: "Scheduled pre-order. Countdown starts when the kitchen opens.",
    };
  }

  if (!ACTIVE_SLA_STATUSES.has(status)) {
    return { kind: "hidden" };
  }

  if (nowMs === null || !Number.isFinite(nowMs)) {
    return { kind: "hidden" };
  }

  const startMs = resolveOrderSlaStartMs({ confirmedAt, createdAt });
  if (startMs === null) {
    return { kind: "hidden" };
  }

  // Clamp elapsed seconds at 0 to guard against client clocks running slightly behind server time
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const remainingSeconds = SLA_TARGET_SECONDS - elapsedSeconds;

  if (remainingSeconds > 0) {
    const urgency: SlaUrgency =
      remainingSeconds > SLA_WARNING_THRESHOLD_SECONDS
        ? "ok"
        : remainingSeconds > SLA_URGENT_THRESHOLD_SECONDS
          ? "warning"
          : "urgent";

    return {
      kind: "counting",
      remainingSeconds,
      urgency,
      label: `${formatSlaMmSs(remainingSeconds)} left`,
      ariaLabel: `${formatDurationWords(remainingSeconds)} remaining`,
    };
  }

  const overdueSeconds = Math.abs(remainingSeconds);

  if (overdueSeconds < SLA_MAX_OVERDUE_SECONDS) {
    return {
      kind: "overdue",
      overdueSeconds,
      label: `Late +${formatSlaMmSs(overdueSeconds)}`,
      ariaLabel:
        overdueSeconds === 0
          ? "Order has reached the 25 minute SLA limit"
          : `Order is ${formatDurationWords(overdueSeconds)} late`,
    };
  }

  return {
    kind: "overdue_capped",
    label: "Late 15m+",
    ariaLabel: "Order is more than 15 minutes late",
  };
}

/**
 * Returns the latest epoch millisecond timestamp at which all active orders in
 * the provided collection reach the static 15-minute overdue cap (`startMs + 40m`).
 *
 * Returns `null` when there are zero eligible active orders (e.g., empty list,
 * only scheduled/view-only pre-orders, or only terminal/unpaid orders).
 *
 * Passing this value to `useSlaClock` lets the shared 1-second interval stop
 * automatically once every visible order is capped at `Late 15m+`.
 */
export function getMaxSlaCapMs(
  orders: ReadonlyArray<OrderSlaTimingInput>
): number | null {
  const capOffsetMs = (SLA_TARGET_SECONDS + SLA_MAX_OVERDUE_SECONDS) * 1000;
  let maxCapMs: number | null = null;

  for (const order of orders) {
    if (order.viewOnly || order.status === "SCHEDULED") continue;
    if (!ACTIVE_SLA_STATUSES.has(order.status)) continue;

    const startMs = resolveOrderSlaStartMs(order);
    if (startMs === null) continue;

    const capAtMs = startMs + capOffsetMs;
    if (maxCapMs === null || capAtMs > maxCapMs) {
      maxCapMs = capAtMs;
    }
  }

  return maxCapMs;
}
