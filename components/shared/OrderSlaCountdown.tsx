"use client";

import { AlertTriangle, CalendarClock, Clock } from "lucide-react";
import { computeOrderSlaState } from "@/lib/slaTimer";

export interface OrderSlaCountdownProps {
  /** Current order status (only `CONFIRMED`, `PREPARING`, `OUT_FOR_DELIVERY` count down). */
  status: string;
  /** Primary SLA start anchor (`confirmedAt` from backend). */
  confirmedAt?: string | null;
  /** Fallback start anchor when `confirmedAt` is absent on an active order. */
  createdAt?: string | null;
  /** Optional scheduled timestamp for pre-order tooltip context. */
  scheduledFor?: string | null;
  /** Marks closed-hours pre-orders in `/ops` as non-ticking. */
  viewOnly?: boolean;
  /** Shared client clock timestamp from `useSlaClock` (`null` prior to mount). */
  nowMs: number | null;
  /** Visual density preset (`sm` for compact table/card pills, `md` for detail headers). */
  size?: "sm" | "md";
  /** Optional additional utility classes (e.g., `shrink-0`). */
  className?: string;
}

const SIZE_CLASSES: Record<"sm" | "md", { pill: string; icon: string }> = {
  sm: {
    pill: "px-2 py-0.5 text-[11px] gap-1",
    icon: "h-3 w-3",
  },
  md: {
    pill: "px-2.5 py-1 text-xs gap-1.5",
    icon: "h-3.5 w-3.5",
  },
};

const COUNTING_TONE_CLASSES = {
  ok: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  warning:
    "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  urgent:
    "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30",
} as const;

const OVERDUE_TONE_CLASS =
  "bg-red-600 text-white border-red-700 dark:bg-red-500/25 dark:text-red-200 dark:border-red-500/50";

const SCHEDULED_TONE_CLASS =
  "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/35";

/**
 * Compact, high-contrast 25-minute SLA countdown pill shared by Kitchen OPS
 * (`/ops`) and Rider (`/rider`). Uses `tabular-nums` so second ticks never
 * cause horizontal layout jitter.
 */
export function OrderSlaCountdown({
  status,
  confirmedAt,
  createdAt,
  scheduledFor,
  viewOnly = false,
  nowMs,
  size = "sm",
  className = "",
}: OrderSlaCountdownProps) {
  const state = computeOrderSlaState({
    status,
    confirmedAt,
    createdAt,
    viewOnly,
    nowMs,
  });

  if (state.kind === "hidden") {
    return null;
  }

  const sizing = SIZE_CLASSES[size];

  if (state.kind === "scheduled") {
    return (
      <span
        aria-label={state.ariaLabel}
        title={
          scheduledFor
            ? `Scheduled pre-order (${scheduledFor}) — timer starts when kitchen opens`
            : state.ariaLabel
        }
        className={`inline-flex items-center whitespace-nowrap rounded-full border font-semibold ${sizing.pill} ${SCHEDULED_TONE_CLASS} ${className}`.trim()}
      >
        <CalendarClock
          className={`${sizing.icon} shrink-0`}
          aria-hidden="true"
        />
        <span>{state.label}</span>
      </span>
    );
  }

  const isOverdue =
    state.kind === "overdue" || state.kind === "overdue_capped";
  const toneClass = isOverdue
    ? OVERDUE_TONE_CLASS
    : COUNTING_TONE_CLASSES[state.urgency];

  return (
    <span
      aria-label={state.ariaLabel}
      title={state.ariaLabel}
      className={`inline-flex items-center whitespace-nowrap rounded-full border font-mono font-bold tabular-nums ${sizing.pill} ${toneClass} ${className}`.trim()}
    >
      {isOverdue ? (
        <AlertTriangle
          className={`${sizing.icon} shrink-0`}
          aria-hidden="true"
        />
      ) : (
        <Clock className={`${sizing.icon} shrink-0`} aria-hidden="true" />
      )}
      <span>{state.label}</span>
    </span>
  );
}
