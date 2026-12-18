/**
 * lib/orderStatus.ts
 * Shared order status constants, badge styling, labels, and transition maps
 * synchronized 1:1 with backend `AdminOrderStatusUpdateRequest.status`.
 */

import type { OrderStatus } from '@/lib/types';

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'PENDING_PAYMENT',
  'PAID',
  'SCHEDULED',
  'CONFIRMED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'EXPIRED',
  'REFUNDED',
] as const;

const ORDER_STATUS_SET: ReadonlySet<string> = new Set(ORDER_STATUSES);

/**
 * Type guard verifying a string is a backend-supported `OrderStatus`.
 */
export function isOrderStatus(value: string): value is OrderStatus {
  return ORDER_STATUS_SET.has(value);
}

/**
 * Valid manual status transitions exposed to Super Admins in `/mshsuper`.
 * Note: `OUT_FOR_DELIVERY` is owned exclusively by riders pressing GO and is rejected by admin status updates.
 */
export const ADMIN_TRANSITION_STATUSES: readonly OrderStatus[] = [
  'CONFIRMED',
  'PREPARING',
  'DELIVERED',
  'CANCELLED',
] as const;

/**
 * Forward next-step transitions exposed to Kitchen Operators in `/ops`.
 * Kitchen ops prepare orders up to `PREPARING`; riders own `OUT_FOR_DELIVERY` and `DELIVERED`.
 */
export const OPS_NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PAID: 'CONFIRMED',
  CONFIRMED: 'PREPARING',
};

/**
 * Action button labels for Kitchen Operator forward transitions in `/ops`.
 */
export const OPS_TRANSITION_LABELS: Partial<Record<OrderStatus, string>> = {
  PAID: 'Mark Confirmed',
  CONFIRMED: 'Start Preparing',
};

/**
 * Shared Tailwind badge classes for all order and payment statuses across `/ops` and `/mshsuper`.
 * Default classes render high-contrast Light Mode pills (matching the Rider portal);
 * `dark:` classes apply strictly inside `[data-portal-theme="dark"]`.
 */
const STATUS_BADGE_MAP: Record<string, string> = {
  PENDING_PAYMENT:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30',
  PAID:
    'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/30',
  SCHEDULED:
    'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/35',
  CONFIRMED:
    'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-500/15 dark:text-violet-400 dark:border-violet-500/30',
  PREPARING:
    'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-400 dark:border-orange-500/30',
  OUT_FOR_DELIVERY:
    'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-400 dark:border-cyan-500/30',
  DELIVERED:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30',
  CANCELLED:
    'bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30',
  EXPIRED:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-600/20 dark:text-slate-400 dark:border-slate-600/40',
  REFUNDED:
    'bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30',
  // Payment & Refund statuses (used in `/mshsuper` Payments tab and order tracking)
  INITIATED:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30',
  PENDING:
    'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/30',
  SUCCESSFUL:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30',
  COMPLETED:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30',
  FAILED:
    'bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30',
  ABANDONED:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-600/20 dark:text-slate-400 dark:border-slate-600/40',
  MISMATCH:
    'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/45',
  PARTIALLY_REFUNDED:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30',
};

/**
 * Order statuses eligible for Super Admin refund actions (`RefundPolicy.java`):
 * `CONFIRMED` & `PREPARING` for active refunds, plus `CANCELLED` to retry a failed auto-refund.
 */
export const ADMIN_REFUNDABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CONFIRMED',
  'PREPARING',
  'CANCELLED',
]);

/**
 * Returns true when a Super Admin can manually issue/retry a refund on the order.
 */
export function isAdminRefundableOrderStatus(status: string): boolean {
  return isOrderStatus(status) && ADMIN_REFUNDABLE_ORDER_STATUSES.has(status);
}

export function getOrderStatusBadgeClass(status: string): string {
  return (
    STATUS_BADGE_MAP[status] ||
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/50 dark:text-slate-300 dark:border-slate-600'
  );
}

/**
 * Formats an enum status string (e.g. `OUT_FOR_DELIVERY`) for display (`OUT FOR DELIVERY`).
 */
export function formatOrderStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

/**
 * Returns the next forward status for an OPS operator, or `undefined` if none applies.
 */
export function getOpsNextStatus(status: string): OrderStatus | undefined {
  if (!isOrderStatus(status)) return undefined;
  return OPS_NEXT_STATUS[status];
}

/**
 * Returns the action button label for an OPS operator's next forward transition.
 */
export function getOpsTransitionLabel(status: string): string | undefined {
  if (!isOrderStatus(status)) return undefined;
  return OPS_TRANSITION_LABELS[status];
}
