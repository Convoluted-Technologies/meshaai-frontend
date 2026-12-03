"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarClock,
  Clock,
  Flame,
  History,
  Loader2,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Utensils,
  X,
} from "lucide-react";
import { usePolling } from "@/hooks/usePolling";
import {
  LiveQueueTable,
  formatInKitchenTimezone,
  formatOrderSubtotal,
} from "@/components/ops/LiveQueueTable";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type { Kitchen, Order, QueueOrder, QueueResponse } from "@/lib/types";

interface OpsUser {
  id: number | string;
  email: string;
  username: string;
  fullName?: string;
  role: string;
  kitchenId: number | null;
  token: string;
}

type OpsTab = "queue" | "history";
type HistoryStatusFilter = "ALL" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

type SelectedOrder =
  | { source: "queue"; order: QueueOrder }
  | { source: "history"; order: Order };

const LIVE_QUEUE_POLL_MS = 30_000;
const ORDER_HISTORY_POLL_MS = 60_000;

const HISTORY_STATUSES: ReadonlyArray<Exclude<HistoryStatusFilter, "ALL">> = [
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
];

const STATUS_LABELS: Record<string, string> = {
  PAID: "Mark Confirmed",
  CONFIRMED: "Start Preparing",
  PREPARING: "Out for Delivery",
  OUT_FOR_DELIVERY: "Mark Delivered",
};

const STATUS_NEXT: Record<string, string> = {
  PAID: "CONFIRMED",
  CONFIRMED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

function statusBadge(status: string): string {
  const map: Record<string, string> = {
    DELIVERED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    PAID: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    SCHEDULED: "bg-indigo-500/15 text-indigo-300 border-indigo-500/35",
    CONFIRMED: "bg-violet-500/15 text-violet-400 border-violet-500/30",
    PREPARING: "bg-orange-500/15 text-orange-400 border-orange-500/30",
    OUT_FOR_DELIVERY: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    CANCELLED: "bg-red-500/15 text-red-400 border-red-500/30",
    REFUNDED: "bg-red-500/15 text-red-400 border-red-500/30",
    PENDING_PAYMENT: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  };
  return map[status] || "bg-slate-700/50 text-slate-300 border-slate-600";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatNGN(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString()}`;
}

function formatLastUpdated(date: Date | null): string {
  if (!date) return "Not synced yet";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function getOpsAuthHeaders(): HeadersInit {
  const token =
    typeof window !== "undefined" ? localStorage.getItem("ops_token") || "" : "";
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export default function OpsDashboard() {
  const router = useRouter();

  // ── Session & Kitchen State ───────────────────────────────────────────────
  const [opsUser, setOpsUser] = useState<OpsUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [kitchen, setKitchen] = useState<Kitchen | null>(null);
  const [kitchenLoading, setKitchenLoading] = useState(true);
  const [kitchenError, setKitchenError] = useState<string | null>(null);
  const [pauseLoading, setPauseLoading] = useState(false);

  // ── Tabs & Order Data ─────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<OpsTab>("queue");
  const queueTabRef = useRef<HTMLButtonElement>(null);
  const historyTabRef = useRef<HTMLButtonElement>(null);

  const [queueOrders, setQueueOrders] = useState<QueueOrder[]>([]);
  const [nextOpeningAt, setNextOpeningAt] = useState<string | null>(null);
  const [queueInitialized, setQueueInitialized] = useState(false);

  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [historyInitialized, setHistoryInitialized] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryStatusFilter>("ALL");

  // ── Detail Modal & Action Feedback ────────────────────────────────────────
  const [selectedOrder, setSelectedOrder] = useState<SelectedOrder | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | number | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);

  // ── Load OPS user from localStorage (deferred to avoid sync setState in effect) ──
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const stored = localStorage.getItem("ops_user");
      const token = localStorage.getItem("ops_token");
      if (!stored || !token) {
        router.replace("/mshsuper");
        return;
      }
      try {
        const user = JSON.parse(stored) as OpsUser;
        if (user.role !== "OPS") {
          router.replace("/mshsuper");
          return;
        }
        setOpsUser(user);
        setAuthReady(true);
        if (!user.kitchenId) {
          setKitchenLoading(false);
        }
      } catch {
        router.replace("/mshsuper");
      }
    });
    return () => {
      active = false;
    };
  }, [router]);

  // ── Fetch assigned kitchen details (abort-safe) ───────────────────────────
  const loadKitchen = useCallback(
    async (kitchenId: number, signal?: AbortSignal) => {
      try {
        const res = await fetch(
          `/api/admin/kitchens/${encodeURIComponent(String(kitchenId))}`,
          {
            headers: getOpsAuthHeaders(),
            signal,
          }
        );
        const data: unknown = await res.json().catch(() => ({}));
        if (signal?.aborted) return;

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setKitchenError(
            resolveErrorMessage(problem, "Failed to load kitchen details.")
          );
          return;
        }

        setKitchenError(null);
        if (isRecord(data) && ("id" in data || "name" in data)) {
          setKitchen(data as unknown as Kitchen);
        } else if (isRecord(data) && isRecord(data.kitchen)) {
          setKitchen(data.kitchen as unknown as Kitchen);
        }
      } catch (err: unknown) {
        if (
          signal?.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setKitchenError("Network error while loading kitchen details.");
      } finally {
        if (!signal?.aborted) {
          setKitchenLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const kitchenId = opsUser?.kitchenId;
    if (!kitchenId) return;

    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void loadKitchen(kitchenId, controller.signal);
      }
    });
    return () => controller.abort();
  }, [opsUser?.kitchenId, loadKitchen]);

  // ── Live Queue fetcher (30s polling while Live Queue tab is active) ───────
  const fetchLiveQueue = useCallback(
    async (signal: AbortSignal) => {
      const kitchenId = opsUser?.kitchenId;
      if (!kitchenId) return;

      const res = await fetch(
        `/api/admin/orders/queue?kitchenId=${encodeURIComponent(String(kitchenId))}`,
        {
          headers: getOpsAuthHeaders(),
          signal,
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        throw new Error(
          resolveErrorMessage(problem, "Failed to load live kitchen queue.")
        );
      }

      const payload = isRecord(data) ? (data as Partial<QueueResponse>) : {};
      const nextOrders = Array.isArray(payload.orders) ? payload.orders : [];
      const opening =
        typeof payload.nextOpeningAt === "string" &&
        payload.nextOpeningAt.trim().length > 0
          ? payload.nextOpeningAt
          : null;

      setQueueOrders(nextOrders);
      setNextOpeningAt(opening);
      setQueueInitialized(true);
    },
    [opsUser?.kitchenId]
  );

  const queuePolling = usePolling(fetchLiveQueue, {
    intervalMs: LIVE_QUEUE_POLL_MS,
    enabled: Boolean(opsUser?.kitchenId) && activeTab === "queue",
  });

  // ── Order History fetcher (60s polling, lazy while History tab is active) ─
  const fetchOrderHistory = useCallback(
    async (signal: AbortSignal) => {
      const kitchenId = opsUser?.kitchenId;
      if (!kitchenId) return;

      const res = await fetch(
        `/api/admin/orders?kitchenId=${encodeURIComponent(String(kitchenId))}`,
        {
          headers: getOpsAuthHeaders(),
          signal,
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        throw new Error(
          resolveErrorMessage(problem, "Failed to load order history.")
        );
      }

      const rawList =
        isRecord(data) && Array.isArray(data.orders)
          ? (data.orders as Order[])
          : isRecord(data) && Array.isArray(data.content)
            ? (data.content as Order[])
            : [];

      // Scope Order History to OUT_FOR_DELIVERY, DELIVERED, and CANCELLED
      const scoped = rawList.filter((o) =>
        HISTORY_STATUSES.includes(
          o.status as Exclude<HistoryStatusFilter, "ALL">
        )
      );

      setHistoryOrders(scoped);
      setHistoryInitialized(true);
    },
    [opsUser?.kitchenId]
  );

  const historyPolling = usePolling(fetchOrderHistory, {
    intervalMs: ORDER_HISTORY_POLL_MS,
    enabled: Boolean(opsUser?.kitchenId) && activeTab === "history",
  });

  const activePolling = activeTab === "queue" ? queuePolling : historyPolling;

  // ── Escape key closes Order Detail Modal ──────────────────────────────────
  useEffect(() => {
    if (!selectedOrder) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedOrder(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedOrder]);

  // ── Toggle kitchen pause ──────────────────────────────────────────────────
  async function handleTogglePause() {
    if (!kitchen || !kitchen.active) return;
    setPauseLoading(true);
    setActionError(null);
    const newPaused = !Boolean(kitchen.paused);

    try {
      const res = await fetch(
        `/api/admin/kitchens/${encodeURIComponent(String(kitchen.id))}?paused=${newPaused}`,
        {
          method: "PATCH",
          headers: getOpsAuthHeaders(),
        }
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        setActionError(
          resolveErrorMessage(
            problem,
            "Failed to update kitchen pause status. Please try again."
          )
        );
        return;
      }
      setKitchen((k) => (k ? { ...k, paused: newPaused } : k));
    } catch {
      setActionError(
        "Network error while updating kitchen status. Please try again."
      );
    } finally {
      setPauseLoading(false);
    }
  }

  // ── Update order status (gated for viewOnly orders) ───────────────────────
  async function handleUpdateStatus(
    orderId: string | number,
    newStatus: string,
    viewOnly = false
  ) {
    if (viewOnly) return;

    setUpdatingOrderId(orderId);
    setActionError(null);

    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(String(orderId))}/status`,
        {
          method: "PUT",
          headers: getOpsAuthHeaders(),
          body: JSON.stringify({
            status: newStatus,
            reason: `OPS: ${opsUser?.username || "Operator"} set ${newStatus}`,
          }),
        }
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        setActionError(
          resolveErrorMessage(problem, "Failed to update order status.")
        );
        return;
      }

      if (selectedOrder && String(selectedOrder.order.id) === String(orderId)) {
        setSelectedOrder((prev) => {
          if (!prev) return null;
          if (prev.source === "queue") {
            return {
              source: "queue",
              order: { ...prev.order, status: newStatus },
            };
          }
          return {
            source: "history",
            order: {
              ...prev.order,
              status: newStatus as Order["status"],
            },
          };
        });
      }

      await activePolling.refresh({ force: true });
    } catch {
      setActionError(
        "Network error while updating order status. Please try again."
      );
    } finally {
      setUpdatingOrderId(null);
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const nextTab: OpsTab = activeTab === "queue" ? "history" : "queue";
      setActiveTab(nextTab);
      (nextTab === "queue" ? queueTabRef : historyTabRef).current?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveTab("queue");
      queueTabRef.current?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveTab("history");
      historyTabRef.current?.focus();
    }
  }

  function handleSignOut() {
    localStorage.removeItem("ops_token");
    localStorage.removeItem("ops_user");
    router.push("/mshsuper");
  }

  // ── Derived KPIs & Filtered History ───────────────────────────────────────
  const confirmedCount = queueOrders.filter(
    (o) => o.status === "CONFIRMED"
  ).length;
  const preparingCount = queueOrders.filter(
    (o) => o.status === "PREPARING"
  ).length;
  const scheduledCount = queueOrders.filter(
    (o) => o.status === "SCHEDULED" || Boolean(o.viewOnly)
  ).length;

  const filteredHistory =
    historyFilter === "ALL"
      ? historyOrders
      : historyOrders.filter((o) => o.status === historyFilter);

  // ── Initial Auth Gate Loading ─────────────────────────────────────────────
  if (!authReady || (kitchenLoading && !kitchen && !kitchenError)) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 border-4 border-amber-500/30 border-t-amber-500 rounded-full animate-spin mx-auto" />
          <p className="text-slate-400 text-sm">
            Loading your kitchen dashboard…
          </p>
        </div>
      </div>
    );
  }

  if (!opsUser?.kitchenId) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="text-center space-y-4 max-w-sm">
          <AlertCircle
            className="w-12 h-12 text-amber-400 mx-auto"
            aria-hidden="true"
          />
          <h2 className="text-xl font-black text-white">No Kitchen Assigned</h2>
          <p className="text-slate-400 text-sm">
            Your account hasn&apos;t been assigned to a kitchen yet. Please
            contact your Super Admin.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-bold rounded-xl transition-colors"
          >
            Back to Login
          </button>
        </div>
      </div>
    );
  }

  const kitchenTimezone = kitchen?.timezone || "Africa/Lagos";

  return (
    <div className="min-h-screen bg-slate-950">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 bg-slate-950/95 backdrop-blur-md border-b border-slate-800">
        <div className="max-w-screen-lg mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image
              src="/images/logo.png"
              alt="Meeshaai"
              width={32}
              height={32}
              className="w-8 h-8 rounded-lg object-cover"
            />
            <div>
              <p className="text-sm font-black text-white leading-none">
                Kitchen Dashboard
              </p>
              <p className="text-[10px] text-slate-500 leading-none mt-0.5">
                {opsUser.username || opsUser.email}
              </p>
            </div>
          </div>

          {/* Kitchen status pill */}
          {kitchen && (
            <div
              className={`hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold ${
                !kitchen.active
                  ? "bg-red-500/15 text-red-400 border-red-500/30"
                  : kitchen.paused
                    ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                    : "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  !kitchen.active
                    ? "bg-red-400"
                    : kitchen.paused
                      ? "bg-amber-400"
                      : "bg-emerald-400"
                }`}
              />
              {!kitchen.active ? "Inactive" : kitchen.paused ? "Paused" : "Open"}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignOut}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl border border-slate-700 transition-colors"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-screen-lg mx-auto px-4 sm:px-6 py-8 pb-16 space-y-6">
        {/* ── Kitchen Load Error Banner ───────────────────────────────────── */}
        {kitchenError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle
                className="w-4 h-4 text-red-400 shrink-0"
                aria-hidden="true"
              />
              <span>{kitchenError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setKitchenError(null);
                void loadKitchen(opsUser.kitchenId!);
              }}
              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 font-bold transition-colors shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* ── Kitchen Control Card ─────────────────────────────────────────── */}
        {kitchen && (
          <div
            className={`rounded-2xl border-2 p-6 transition-all ${
              kitchen.paused
                ? "bg-amber-500/5 border-amber-500/30"
                : "bg-slate-900 border-slate-800"
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-black text-white">
                    {kitchen.name}
                  </h1>
                  {kitchen.code && (
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-800 text-amber-300 border border-slate-700">
                      {kitchen.code}
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-400">
                  Hours: {kitchen.openTime?.slice(0, 5)} –{" "}
                  {kitchen.closeTime?.slice(0, 5)}
                  &nbsp;·&nbsp;Radius: {kitchen.radiusKm} km &nbsp;·&nbsp;
                  {kitchen.timezone}
                </p>
                <p className="text-xs text-slate-500 font-mono">
                  {Number.isFinite(kitchen.latitude)
                    ? kitchen.latitude.toFixed(4)
                    : "—"}
                  ,{" "}
                  {Number.isFinite(kitchen.longitude)
                    ? kitchen.longitude.toFixed(4)
                    : "—"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleTogglePause()}
                disabled={pauseLoading || !kitchen.active}
                className={`px-6 py-3 rounded-xl font-black text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 ${
                  kitchen.paused
                    ? "bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/25"
                    : "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/25"
                }`}
              >
                {pauseLoading ? (
                  <Loader2
                    className="w-4 h-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : kitchen.paused ? (
                  <PlayCircle className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <PauseCircle className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {kitchen.paused ? "Resume Kitchen" : "Pause Kitchen"}
                </span>
              </button>
            </div>

            {kitchen.paused && (
              <div className="mt-4 p-3 bg-amber-500/10 rounded-xl border border-amber-500/20">
                <p className="text-xs text-amber-400 font-semibold">
                  Kitchen is paused — new orders are not being accepted. Resume
                  when ready.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Closed-Hours Next Opening Banner (when nextOpeningAt is present) ─ */}
        {nextOpeningAt && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 px-5 py-4 text-sm text-indigo-200"
          >
            <CalendarClock
              className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-bold text-indigo-200">
                Kitchen is currently in closed hours
              </p>
              <p className="text-xs text-indigo-300/90">
                Next opening:{" "}
                <span className="font-semibold text-white">
                  {formatInKitchenTimezone(nextOpeningAt, kitchenTimezone)}
                </span>{" "}
                <span className="text-indigo-400 font-mono">
                  ({kitchenTimezone})
                </span>
                . Scheduled pre-orders below remain view-only until opening.
              </p>
            </div>
          </div>
        )}

        {/* ── Live Queue KPI Stats Row ─────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            {
              label: "In Queue",
              value: String(queueOrders.length),
              Icon: Flame,
              color: "text-orange-400",
            },
            {
              label: "Confirmed",
              value: String(confirmedCount),
              Icon: Clock,
              color: "text-violet-400",
            },
            {
              label: "Preparing",
              value: String(preparingCount),
              Icon: Utensils,
              color: "text-amber-400",
            },
            {
              label: "Scheduled Pre-Orders",
              value: String(scheduledCount),
              Icon: CalendarClock,
              color: "text-indigo-400",
            },
          ].map(({ label, value, Icon, color }) => (
            <div
              key={label}
              className="rounded-2xl bg-slate-900 border border-slate-800 p-4"
            >
              <Icon className={`w-5 h-5 ${color}`} aria-hidden="true" />
              <p className={`text-2xl font-black mt-2 ${color}`}>{value}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{label}</p>
            </div>
          ))}
        </div>

        {/* ── Non-blocking Action Error Banner ────────────────────────────── */}
        {actionError && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start justify-between gap-3 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="w-4 h-4 text-red-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss action error"
              className="text-red-300 hover:text-white p-0.5 rounded transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* ── Tabs Header + Polling Status & Manual Refresh ───────────────── */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Accessible role="tablist" */}
            <div
              role="tablist"
              aria-label="Kitchen orders view"
              onKeyDown={handleTabKeyDown}
              className="inline-flex items-center p-1 rounded-xl bg-slate-900 border border-slate-800 self-start"
            >
              <button
                ref={queueTabRef}
                type="button"
                id="tab-live-queue"
                role="tab"
                aria-selected={activeTab === "queue"}
                aria-controls="panel-live-queue"
                tabIndex={activeTab === "queue" ? 0 : -1}
                onClick={() => setActiveTab("queue")}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-2 ${
                  activeTab === "queue"
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Live Queue</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    activeTab === "queue"
                      ? "bg-slate-950/20 text-slate-950"
                      : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {queueOrders.length}
                </span>
              </button>

              <button
                ref={historyTabRef}
                type="button"
                id="tab-order-history"
                role="tab"
                aria-selected={activeTab === "history"}
                aria-controls="panel-order-history"
                tabIndex={activeTab === "history" ? 0 : -1}
                onClick={() => setActiveTab("history")}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-2 ${
                  activeTab === "history"
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Order History</span>
                {historyInitialized && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      activeTab === "history"
                        ? "bg-slate-950/20 text-slate-950"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {historyOrders.length}
                  </span>
                )}
              </button>
            </div>

            {/* Last-updated timestamp & manual refresh */}
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="font-mono text-[11px] text-slate-500">
                Updated: {formatLastUpdated(activePolling.lastUpdatedAt)}
                {" · "}
                {activeTab === "queue" ? "30s" : "60s"} poll
              </span>
              <button
                type="button"
                onClick={() => void activePolling.refresh({ force: true })}
                disabled={activePolling.isRefreshing}
                aria-label={
                  activeTab === "queue"
                    ? "Refresh live queue"
                    : "Refresh order history"
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white font-semibold transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    activePolling.isRefreshing ? "animate-spin" : ""
                  }`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* ── Polling Error Banner with Retry ───────────────────────────── */}
          {activePolling.error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle
                  className="w-4 h-4 text-red-400 shrink-0"
                  aria-hidden="true"
                />
                <span>{activePolling.error}</span>
              </div>
              <button
                type="button"
                onClick={() => void activePolling.refresh({ force: true })}
                className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 font-bold transition-colors shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* ── TAB PANEL: LIVE QUEUE ─────────────────────────────────────── */}
          {activeTab === "queue" && (
            <div
              id="panel-live-queue"
              role="tabpanel"
              aria-labelledby="tab-live-queue"
              className="space-y-3"
            >
              <LiveQueueTable
                orders={queueOrders}
                kitchenTimezone={kitchenTimezone}
                loading={!queueInitialized && !queuePolling.error}
                hasError={Boolean(queuePolling.error)}
                updatingOrderId={updatingOrderId}
                onSelectOrder={(order) =>
                  setSelectedOrder({ source: "queue", order })
                }
                onUpdateStatus={(orderId, nextStatus) =>
                  void handleUpdateStatus(orderId, nextStatus, false)
                }
              />
            </div>
          )}

          {/* ── TAB PANEL: ORDER HISTORY ──────────────────────────────────── */}
          {activeTab === "history" && (
            <div
              id="panel-order-history"
              role="tabpanel"
              aria-labelledby="tab-order-history"
              className="space-y-4"
            >
              {/* History status filter pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {(["ALL", ...HISTORY_STATUSES] as const).map((status) => {
                  const count =
                    status === "ALL"
                      ? historyOrders.length
                      : historyOrders.filter((o) => o.status === status).length;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setHistoryFilter(status)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
                        historyFilter === status
                          ? "bg-amber-500 text-slate-950"
                          : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                      }`}
                    >
                      {status === "ALL" ? "All" : status.replace(/_/g, " ")}
                      <span className="ml-1 opacity-75">({count})</span>
                    </button>
                  );
                })}
              </div>

              {/* History table */}
              <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800">
                      <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                        <th className="px-4 py-3 font-semibold">Code</th>
                        <th className="px-4 py-3 font-semibold">Customer</th>
                        <th className="px-4 py-3 font-semibold">Address</th>
                        <th className="px-4 py-3 font-semibold">Total</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Time</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {!historyInitialized && !historyPolling.error ? (
                        Array.from({ length: 4 }).map((_, idx) => (
                          <tr key={idx} className="animate-pulse">
                            <td colSpan={7} className="px-4 py-4">
                              <div className="h-4 bg-slate-800 rounded w-full" />
                            </td>
                          </tr>
                        ))
                      ) : filteredHistory.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-12 text-center text-slate-500 italic"
                          >
                            {historyPolling.error
                              ? "Unable to load orders. Click Retry above to try again."
                              : "No orders found in order history."}
                          </td>
                        </tr>
                      ) : (
                        filteredHistory.map((order) => {
                          const canDeliver =
                            order.status === "OUT_FOR_DELIVERY";
                          const isUpdating = updatingOrderId === order.id;

                          return (
                            <tr
                              key={order.id}
                              onClick={() =>
                                setSelectedOrder({ source: "history", order })
                              }
                              className="hover:bg-slate-800/40 transition-colors cursor-pointer"
                            >
                              <td className="px-4 py-3 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedOrder({
                                      source: "history",
                                      order,
                                    });
                                  }}
                                  className="font-mono font-bold text-amber-400 hover:text-amber-300 underline-offset-2 hover:underline text-left"
                                >
                                  {order.code}
                                </button>
                              </td>
                              <td className="px-4 py-3 text-slate-300 font-mono whitespace-nowrap">
                                {order.phone || "—"}
                              </td>
                              <td className="px-4 py-3 text-slate-400 max-w-[180px] truncate">
                                {order.location?.address || "—"}
                              </td>
                              <td className="px-4 py-3 font-bold text-white whitespace-nowrap">
                                {formatNGN(order.totalKobo || 0)}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(
                                    order.status
                                  )}`}
                                >
                                  {order.status.replace(/_/g, " ")}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                {formatInKitchenTimezone(
                                  order.createdAt,
                                  kitchenTimezone
                                )}
                              </td>
                              <td
                                className="px-4 py-3 whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {canDeliver ? (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void handleUpdateStatus(
                                        order.id,
                                        "DELIVERED",
                                        false
                                      )
                                    }
                                    className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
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
                                        : "Mark Delivered"}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-600 italic">
                                    —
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
            </div>
          )}
        </div>
      </main>

      {/* ── Order Detail Modal ──────────────────────────────────────────────── */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ops-order-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-5 border-b border-slate-800 sticky top-0 bg-slate-900">
              <div className="space-y-1">
                <h3
                  id="ops-order-modal-title"
                  className="font-black text-white"
                >
                  Order {selectedOrder.order.code}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(
                      selectedOrder.order.status
                    )}`}
                  >
                    {selectedOrder.order.status.replace(/_/g, " ")}
                  </span>
                  {selectedOrder.source === "queue" && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-sky-500/15 text-sky-300 border-sky-500/35">
                      {selectedOrder.order.deliveryMode === "PRE_ORDER"
                        ? "PRE-ORDER"
                        : "NOW"}
                    </span>
                  )}
                  {selectedOrder.source === "queue" &&
                    selectedOrder.order.viewOnly && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35">
                        <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Pre-Order (View Only)</span>
                      </span>
                    )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Close order details"
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {selectedOrder.source === "queue" ? (
                <>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="bg-slate-800 rounded-xl p-3">
                      <p className="text-slate-500 mb-1">
                        {selectedOrder.order.customerPhone
                          ? "Customer"
                          : selectedOrder.order.confirmedAt
                            ? "Confirmed At"
                            : "Kitchen"}
                      </p>
                      <p className="font-mono font-bold text-white truncate">
                        {selectedOrder.order.customerPhone
                          ? selectedOrder.order.customerPhone
                          : selectedOrder.order.confirmedAt
                            ? formatInKitchenTimezone(
                                selectedOrder.order.confirmedAt,
                                kitchenTimezone
                              )
                            : selectedOrder.order.kitchenName ||
                              kitchen?.name ||
                              "—"}
                      </p>
                    </div>
                    <div className="bg-slate-800 rounded-xl p-3">
                      <p className="text-slate-500 mb-1">Items Subtotal</p>
                      <p className="font-bold text-amber-400">
                        {formatOrderSubtotal(selectedOrder.order)}
                      </p>
                    </div>
                  </div>

                  {selectedOrder.order.scheduledFor && (
                    <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-xl p-3 text-xs">
                      <p className="text-indigo-300 font-semibold mb-0.5">
                        Scheduled For ({kitchenTimezone})
                      </p>
                      <p className="text-white font-mono">
                        {formatInKitchenTimezone(
                          selectedOrder.order.scheduledFor,
                          kitchenTimezone
                        )}
                      </p>
                    </div>
                  )}

                  {selectedOrder.order.deliveryAddress && (
                    <div className="bg-slate-800 rounded-xl p-3 text-xs">
                      <p className="text-slate-500 mb-1">Delivery Address</p>
                      <p className="text-slate-200">
                        {selectedOrder.order.deliveryAddress}
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="bg-slate-800 rounded-xl p-3">
                      <p className="text-slate-500 mb-1">Customer</p>
                      <p className="font-mono font-bold text-white">
                        {selectedOrder.order.phone || "—"}
                      </p>
                    </div>
                    <div className="bg-slate-800 rounded-xl p-3">
                      <p className="text-slate-500 mb-1">Total</p>
                      <p className="font-bold text-amber-400">
                        {formatNGN(selectedOrder.order.totalKobo || 0)}
                      </p>
                    </div>
                  </div>

                  <div className="bg-slate-800 rounded-xl p-3 text-xs">
                    <p className="text-slate-500 mb-1">Delivery Address</p>
                    <p className="text-slate-200">
                      {selectedOrder.order.location?.address || "—"}
                    </p>
                  </div>
                </>
              )}

              {selectedOrder.source === "queue" &&
                selectedOrder.order.items.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Items
                    </p>
                    {selectedOrder.order.items.map((item, idx) => (
                      <div
                        key={`${item.presetId}-${idx}`}
                        className="flex items-center justify-between bg-slate-800 rounded-xl p-3 text-xs"
                      >
                        <div>
                          <p className="font-bold text-white">
                            {item.presetName}
                          </p>
                          <p className="text-slate-500">Qty: {item.quantity}</p>
                        </div>
                        <p className="font-mono font-bold text-slate-300">
                          {item.subtotal?.formatted ||
                            formatNGN(item.subtotal?.amountMinor ?? 0)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

              {selectedOrder.source === "history" &&
                selectedOrder.order.items.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Items
                    </p>
                    {selectedOrder.order.items.map((item, idx) => (
                      <div
                        key={`${item.presetId}-${idx}`}
                        className="flex items-center justify-between bg-slate-800 rounded-xl p-3 text-xs"
                      >
                        <div>
                          <p className="font-bold text-white">
                            {item.presetName}
                          </p>
                          <p className="text-slate-500">Qty: {item.qty}</p>
                        </div>
                        <p className="font-mono font-bold text-slate-300">
                          {formatNGN(item.totalKobo || 0)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

              {/* View-only lock notice OR status transition button */}
              {selectedOrder.source === "queue" &&
              selectedOrder.order.viewOnly ? (
                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-300">
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    This pre-order is view-only and cannot be transitioned until
                    the kitchen opens.
                  </span>
                </div>
              ) : STATUS_NEXT[selectedOrder.order.status] ? (
                <button
                  type="button"
                  disabled={updatingOrderId === selectedOrder.order.id}
                  onClick={() =>
                    void handleUpdateStatus(
                      selectedOrder.order.id,
                      STATUS_NEXT[selectedOrder.order.status],
                      false
                    )
                  }
                  className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-sm rounded-xl transition-all inline-flex items-center justify-center gap-2"
                >
                  {updatingOrderId === selectedOrder.order.id && (
                    <Loader2
                      className="w-4 h-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {updatingOrderId === selectedOrder.order.id
                      ? "Updating…"
                      : `→ ${STATUS_LABELS[selectedOrder.order.status]}`}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
