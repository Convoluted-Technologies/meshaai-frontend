"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bike,
  CalendarClock,
  Clock,
  Flame,
  History,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Utensils,
  X,
} from "lucide-react";
import { usePolling } from "@/hooks/usePolling";
import { useSlaClock } from "@/hooks/useSlaClock";
import { getMaxSlaCapMs } from "@/lib/slaTimer";
import {
  PortalThemeProvider,
  PortalThemeToggle,
} from "@/components/admin/PortalThemeProvider";
import { RidersSection } from "@/components/admin/RidersSection";
import {
  LiveQueueTable,
  formatInKitchenTimezone,
} from "@/components/ops/LiveQueueTable";
import {
  OrderPrepModal,
  type PrepModalOrder,
} from "@/components/ops/OrderPrepModal";
import {
  adminFetch,
  LEGACY_OPS_TOKEN_KEY,
  logoutAdminSession,
  OPS_USER_STORAGE_KEY,
  sanitizeAdminSessionUser,
} from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  formatOrderStatus,
  getOrderStatusBadgeClass,
} from "@/lib/orderStatus";
import type {
  AdminSessionUser,
  Kitchen,
  Order,
  OrderStatus,
  QueueOrder,
  QueueResponse,
} from "@/lib/types";

type OpsTab = "queue" | "history" | "riders";
type HistoryStatusFilter = "ALL" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

const OPS_TABS: readonly OpsTab[] = ["queue", "history", "riders"] as const;
const LIVE_QUEUE_POLL_MS = 10_000;
const ORDER_HISTORY_POLL_MS = 60_000;

const HISTORY_STATUSES: ReadonlyArray<Exclude<HistoryStatusFilter, "ALL">> = [
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
];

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

export default function OpsDashboard() {
  return (
    <PortalThemeProvider storageKey="meeshaai_ops_theme">
      <OpsDashboardContent />
    </PortalThemeProvider>
  );
}

function OpsDashboardContent() {
  const router = useRouter();

  // ── Session & Kitchen State ───────────────────────────────────────────────
  const [opsUser, setOpsUser] = useState<AdminSessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [kitchen, setKitchen] = useState<Kitchen | null>(null);
  const [kitchenLoading, setKitchenLoading] = useState(true);
  const [kitchenError, setKitchenError] = useState<string | null>(null);
  const [pauseLoading, setPauseLoading] = useState(false);

  // ── Tabs & Order Data ─────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<OpsTab>("queue");
  const queueTabRef = useRef<HTMLButtonElement>(null);
  const historyTabRef = useRef<HTMLButtonElement>(null);
  const ridersTabRef = useRef<HTMLButtonElement>(null);

  const [queueOrders, setQueueOrders] = useState<QueueOrder[]>([]);
  const [nextOpeningAt, setNextOpeningAt] = useState<string | null>(null);
  const [queueInitialized, setQueueInitialized] = useState(false);

  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [historyInitialized, setHistoryInitialized] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryStatusFilter>("ALL");

  // ── Detail Modal & Action Feedback ────────────────────────────────────────
  const [selectedOrder, setSelectedOrder] = useState<PrepModalOrder | null>(
    null
  );
  const [updatingOrderId, setUpdatingOrderId] = useState<string | number | null>(
    null
  );
  const inFlightTransitionRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // ── Load non-sensitive OPS metadata from localStorage (JWTs live in httpOnly cookies) ──
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        // Purge any legacy raw JWT key from pre-cookie sessions
        localStorage.removeItem(LEGACY_OPS_TOKEN_KEY);
        const stored = localStorage.getItem(OPS_USER_STORAGE_KEY);
        if (!stored) {
          router.replace("/mshsuper");
          return;
        }
        const parsed: unknown = JSON.parse(stored);
        const user = sanitizeAdminSessionUser(parsed);
        if (!user || user.role !== "OPS") {
          router.replace("/mshsuper");
          return;
        }
        // Strip any legacy `token` field persisted inside `ops_user`
        if (isRecord(parsed) && "token" in parsed) {
          localStorage.setItem(OPS_USER_STORAGE_KEY, JSON.stringify(user));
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

  // ── Fetch assigned kitchen details (abort-safe, cookie-authenticated) ─────
  const loadKitchen = useCallback(
    async (kitchenId: number, signal?: AbortSignal) => {
      try {
        const res = await adminFetch(
          `/api/admin/kitchens/${encodeURIComponent(String(kitchenId))}`,
          {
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

  // ── Live Queue fetcher (10s polling while open; sleeps until nextOpeningAt when closed) ──
  const fetchLiveQueue = useCallback(
    async (signal: AbortSignal) => {
      const kitchenId = opsUser?.kitchenId;
      if (!kitchenId) return;

      const res = await adminFetch(
        `/api/admin/orders/queue?kitchenId=${encodeURIComponent(String(kitchenId))}`,
        {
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
    pauseUntil: nextOpeningAt,
  });

  // ── Order History fetcher (60s polling, lazy while History tab is active) ─
  const fetchOrderHistory = useCallback(
    async (signal: AbortSignal) => {
      const kitchenId = opsUser?.kitchenId;
      if (!kitchenId) return;

      const res = await adminFetch(
        `/api/admin/orders?kitchenId=${encodeURIComponent(String(kitchenId))}`,
        {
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

  const activePolling =
    activeTab === "queue"
      ? queuePolling
      : activeTab === "history"
        ? historyPolling
        : null;

  // ── Toggle kitchen pause ──────────────────────────────────────────────────
  async function handleTogglePause() {
    if (!kitchen || !kitchen.active) return;
    setPauseLoading(true);
    setActionError(null);
    const newPaused = !Boolean(kitchen.paused);

    try {
      const res = await adminFetch(
        `/api/admin/kitchens/${encodeURIComponent(String(kitchen.id))}?paused=${newPaused}`,
        {
          method: "PATCH",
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

      // Reconcile kitchen state directly from the live KitchenDto returned by the backend
      const returnedKitchen =
        isRecord(data) && ("id" in data || "name" in data || "paused" in data)
          ? (data as Partial<Kitchen>)
          : isRecord(data) && isRecord(data.kitchen)
            ? (data.kitchen as Partial<Kitchen>)
            : null;

      setKitchen((prev) => {
        if (
          returnedKitchen &&
          "id" in returnedKitchen &&
          "name" in returnedKitchen
        ) {
          return { ...(prev ?? ({} as Kitchen)), ...returnedKitchen } as Kitchen;
        }
        if (prev && returnedKitchen) {
          return { ...prev, ...returnedKitchen };
        }
        return prev ? { ...prev, paused: newPaused } : prev;
      });
    } catch {
      setActionError(
        "Network error while updating kitchen status. Please try again."
      );
    } finally {
      setPauseLoading(false);
    }
  }

  // ── Update order status (double-click locked & gated for viewOnly orders) ─
  async function handleUpdateStatus(
    orderId: string | number,
    newStatus: OrderStatus,
    options?: { viewOnly?: boolean; fromModal?: boolean }
  ) {
    const viewOnly = Boolean(options?.viewOnly);
    const fromModal = Boolean(options?.fromModal);
    if (viewOnly || inFlightTransitionRef.current) return;

    inFlightTransitionRef.current = true;
    setUpdatingOrderId(orderId);
    if (fromModal) {
      setModalError(null);
    } else {
      setActionError(null);
    }

    try {
      const res = await adminFetch(
        `/api/admin/orders/${encodeURIComponent(String(orderId))}/status`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: newStatus,
            reason: `OPS: ${opsUser?.username || "Operator"} set ${newStatus}`,
          }),
        }
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        const message = resolveErrorMessage(
          problem,
          "Failed to update order status."
        );
        if (fromModal) {
          setModalError(message);
        } else {
          setActionError(message);
        }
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
              status: newStatus,
            },
          };
        });
      }

      if (activePolling) {
        await activePolling.refresh({ force: true });
      }
    } catch {
      const message =
        "Network error while updating order status. Please try again.";
      if (fromModal) {
        setModalError(message);
      } else {
        setActionError(message);
      }
    } finally {
      inFlightTransitionRef.current = false;
      setUpdatingOrderId(null);
    }
  }

  function focusTab(tab: OpsTab) {
    setActiveTab(tab);
    if (tab === "queue") {
      queueTabRef.current?.focus();
    } else if (tab === "history") {
      historyTabRef.current?.focus();
    } else {
      ridersTabRef.current?.focus();
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = OPS_TABS.indexOf(activeTab);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTab(OPS_TABS[(currentIndex + 1) % OPS_TABS.length]);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTab(OPS_TABS[(currentIndex - 1 + OPS_TABS.length) % OPS_TABS.length]);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab("queue");
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab("riders");
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutAdminSession();
      setOpsUser(null);
      setAuthReady(false);
      router.replace("/mshsuper");
    } finally {
      setSigningOut(false);
    }
  }

  // ── Derived KPIs & Filtered History ───────────────────────────────────────
  const visibleQueueSlaOrders: QueueOrder[] =
    activeTab === "queue"
      ? queueOrders
      : selectedOrder?.source === "queue"
        ? [selectedOrder.order]
        : [];
  const queueSlaCapMs = getMaxSlaCapMs(visibleQueueSlaOrders);
  // Single shared 1-second clock for the entire /ops portal (table + prep modal).
  const slaNowMs = useSlaClock(queueSlaCapMs !== null, queueSlaCapMs);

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
      <div className="min-h-screen bg-slate-100/90 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 border-4 border-amber-500/30 border-t-amber-500 rounded-full animate-spin mx-auto" />
          <p className="text-slate-600 dark:text-slate-400 text-sm">
            Loading your kitchen dashboard…
          </p>
        </div>
      </div>
    );
  }

  if (!opsUser?.kitchenId) {
    return (
      <div className="min-h-screen bg-slate-100/90 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex items-center justify-center p-4">
        <div className="text-center space-y-4 max-w-sm">
          <AlertCircle
            className="w-12 h-12 text-amber-600 dark:text-amber-400 mx-auto"
            aria-hidden="true"
          />
          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            No Kitchen Assigned
          </h2>
          <p className="text-slate-600 dark:text-slate-400 text-sm">
            Your account hasn&apos;t been assigned to a kitchen yet. Please
            contact your Super Admin.
          </p>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 shadow-xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 disabled:opacity-50 text-sm font-bold rounded-xl transition-colors"
          >
            {signingOut ? "Signing Out…" : "Back to Login"}
          </button>
        </div>
      </div>
    );
  }

  const kitchenTimezone = kitchen?.timezone || "Africa/Lagos";

  return (
    <div className="min-h-screen bg-slate-100/90 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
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
              <p className="text-sm font-black text-slate-900 dark:text-white leading-none">
                Kitchen Dashboard
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-none mt-0.5">
                {opsUser.username || opsUser.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Kitchen status pill */}
            {kitchen && (
              <div
                className={`hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold ${
                  !kitchen.active
                    ? "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30"
                    : kitchen.paused
                      ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30"
                      : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    !kitchen.active
                      ? "bg-red-500 dark:bg-red-400"
                      : kitchen.paused
                        ? "bg-amber-500 dark:bg-amber-400"
                        : "bg-emerald-500 dark:bg-emerald-400"
                  }`}
                />
                {!kitchen.active ? "Inactive" : kitchen.paused ? "Paused" : "Open"}
              </div>
            )}

            <PortalThemeToggle />

            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 shadow-2xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 disabled:opacity-50 text-xs font-semibold rounded-xl transition-colors"
            >
              {signingOut ? "Signing Out…" : "Sign Out"}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-screen-lg mx-auto px-4 sm:px-6 py-8 pb-16 space-y-6">
        {/* ── Kitchen Load Error Banner ───────────────────────────────────── */}
        {kitchenError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 px-4 py-3 text-xs"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle
                className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0"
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
              className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-200 font-bold transition-colors shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* ── Kitchen Control Card ─────────────────────────────────────────── */}
        {kitchen && (
          <div
            className={`rounded-2xl border-2 p-6 transition-all shadow-xs ${
              kitchen.paused
                ? "bg-amber-50/70 border-amber-300 dark:bg-amber-500/5 dark:border-amber-500/30"
                : "bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800"
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-black text-slate-900 dark:text-white">
                    {kitchen.name}
                  </h1>
                  {kitchen.code && (
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-slate-800 dark:text-amber-300 dark:border-slate-700">
                      {kitchen.code}
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Hours: {kitchen.openTime?.slice(0, 5)} –{" "}
                  {kitchen.closeTime?.slice(0, 5)}
                  &nbsp;·&nbsp;Radius: {kitchen.radiusKm} km &nbsp;·&nbsp;
                  {kitchen.timezone}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-500 font-mono">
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
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25"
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
              <div className="mt-4 p-3 bg-amber-50 rounded-xl border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/20">
                <p className="text-xs text-amber-800 dark:text-amber-400 font-semibold">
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
            className="flex items-start gap-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-800 dark:bg-indigo-500/10 dark:border-indigo-500/30 dark:text-indigo-200 px-5 py-4 text-sm"
          >
            <CalendarClock
              className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-bold text-indigo-900 dark:text-indigo-200">
                Kitchen is currently in closed hours
              </p>
              <p className="text-xs text-indigo-800 dark:text-indigo-300/90">
                Next opening:{" "}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatInKitchenTimezone(nextOpeningAt, kitchenTimezone)}
                </span>{" "}
                <span className="text-indigo-700 dark:text-indigo-400 font-mono">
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
              color: "text-orange-700 dark:text-orange-400",
            },
            {
              label: "Confirmed",
              value: String(confirmedCount),
              Icon: Clock,
              color: "text-violet-700 dark:text-violet-400",
            },
            {
              label: "Preparing",
              value: String(preparingCount),
              Icon: Utensils,
              color: "text-amber-700 dark:text-amber-400",
            },
            {
              label: "Scheduled Pre-Orders",
              value: String(scheduledCount),
              Icon: CalendarClock,
              color: "text-indigo-700 dark:text-indigo-400",
            },
          ].map(({ label, value, Icon, color }) => (
            <div
              key={label}
              className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 p-4"
            >
              <Icon className={`w-5 h-5 ${color}`} aria-hidden="true" />
              <p className={`text-2xl font-black mt-2 ${color}`}>{value}</p>
              <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5">
                {label}
              </p>
            </div>
          ))}
        </div>

        {/* ── Non-blocking Action Error Banner ────────────────────────────── */}
        {actionError && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start justify-between gap-3 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 px-4 py-3 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss action error"
              className="text-red-600 hover:text-red-900 dark:text-red-300 dark:hover:text-white p-0.5 rounded transition-colors shrink-0"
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
              aria-label="Kitchen operations views"
              onKeyDown={handleTabKeyDown}
              className="inline-flex items-center p-1 rounded-xl bg-white border border-slate-200 shadow-2xs dark:bg-slate-900 dark:border-slate-800 self-start"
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
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Live Queue</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    activeTab === "queue"
                      ? "bg-slate-950/20 text-slate-950"
                      : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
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
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Order History</span>
                {historyInitialized && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      activeTab === "history"
                        ? "bg-slate-950/20 text-slate-950"
                        : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {historyOrders.length}
                  </span>
                )}
              </button>

              <button
                ref={ridersTabRef}
                type="button"
                id="tab-riders"
                role="tab"
                aria-selected={activeTab === "riders"}
                aria-controls="panel-riders"
                tabIndex={activeTab === "riders" ? 0 : -1}
                onClick={() => setActiveTab("riders")}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-2 ${
                  activeTab === "riders"
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                <Bike className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Riders</span>
              </button>
            </div>

            {/* Last-updated timestamp & manual refresh (Queue & History tabs) */}
            {activePolling && (
              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Updated: {formatLastUpdated(activePolling.lastUpdatedAt)}
                  {" · "}
                  {activeTab === "queue"
                    ? nextOpeningAt
                      ? "Paused until opening"
                      : "10s poll"
                    : "60s poll"}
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white font-semibold transition-colors disabled:opacity-50"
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
            )}
          </div>

          {/* ── Polling Error Banner with Retry ───────────────────────────── */}
          {activePolling?.error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 px-4 py-3 text-xs"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle
                  className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0"
                  aria-hidden="true"
                />
                <span>{activePolling.error}</span>
              </div>
              <button
                type="button"
                onClick={() => void activePolling.refresh({ force: true })}
                className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-200 font-bold transition-colors shrink-0"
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
                nowMs={slaNowMs}
                loading={!queueInitialized && !queuePolling.error}
                hasError={Boolean(queuePolling.error)}
                updatingOrderId={updatingOrderId}
                onSelectOrder={(order) => {
                  setModalError(null);
                  setSelectedOrder({ source: "queue", order });
                }}
                onUpdateStatus={(orderId, nextStatus) =>
                  void handleUpdateStatus(orderId, nextStatus, {
                    viewOnly: false,
                    fromModal: false,
                  })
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
                          : "bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-2xs dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:border-slate-700"
                      }`}
                    >
                      {status === "ALL" ? "All" : status.replace(/_/g, " ")}
                      <span className="ml-1 opacity-75">({count})</span>
                    </button>
                  );
                })}
              </div>

              {/* History table */}
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-950/60 dark:border-slate-800">
                      <tr className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="px-4 py-3 font-semibold">Code</th>
                        <th className="px-4 py-3 font-semibold">Customer</th>
                        <th className="px-4 py-3 font-semibold">Address</th>
                        <th className="px-4 py-3 font-semibold">Total</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Time</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                      {!historyInitialized && !historyPolling.error ? (
                        Array.from({ length: 4 }).map((_, idx) => (
                          <tr key={idx} className="animate-pulse">
                            <td colSpan={7} className="px-4 py-4">
                              <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                            </td>
                          </tr>
                        ))
                      ) : filteredHistory.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-12 text-center text-slate-500 dark:text-slate-400 italic"
                          >
                            {historyPolling.error
                              ? "Unable to load orders. Click Retry above to try again."
                              : "No orders found in order history."}
                          </td>
                        </tr>
                      ) : (
                        filteredHistory.map((order) => {
                          return (
                            <tr
                              key={order.id}
                              onClick={() => {
                                setModalError(null);
                                setSelectedOrder({ source: "history", order });
                              }}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                            >
                              <td className="px-4 py-3 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setModalError(null);
                                    setSelectedOrder({
                                      source: "history",
                                      order,
                                    });
                                  }}
                                  aria-label={`Inspect prep details for order ${order.code}`}
                                  className="font-mono font-bold text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 underline-offset-2 hover:underline text-left"
                                >
                                  {order.code}
                                </button>
                              </td>
                              <td className="px-4 py-3 text-slate-700 dark:text-slate-300 font-mono whitespace-nowrap">
                                {order.phone || "—"}
                              </td>
                              <td className="px-4 py-3 text-slate-600 dark:text-slate-400 max-w-[180px] truncate">
                                {order.location?.address || "—"}
                              </td>
                              <td className="px-4 py-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                {formatNGN(order.totalKobo || 0)}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getOrderStatusBadgeClass(
                                    order.status
                                  )}`}
                                >
                                  {formatOrderStatus(order.status)}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {formatInKitchenTimezone(
                                  order.createdAt,
                                  kitchenTimezone
                                )}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                {order.status === "OUT_FOR_DELIVERY" ? (
                                  <span className="text-[11px] text-cyan-700 dark:text-cyan-300/90 font-medium">
                                    With rider
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-500 italic">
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

          {/* ── TAB PANEL: RIDERS ─────────────────────────────────────────── */}
          {activeTab === "riders" && (
            <div
              id="panel-riders"
              role="tabpanel"
              aria-labelledby="tab-riders"
            >
              <RidersSection mode="ops" opsKitchen={kitchen} />
            </div>
          )}
        </div>
      </main>

      {/* ── Order Prep Detail Modal ─────────────────────────────────────────── */}
      {selectedOrder && (
        <OrderPrepModal
          selected={selectedOrder}
          kitchenTimezone={kitchenTimezone}
          kitchenName={kitchen?.name}
          nowMs={slaNowMs}
          updating={
            updatingOrderId !== null &&
            String(updatingOrderId) === String(selectedOrder.order.id)
          }
          error={modalError}
          onClose={() => {
            setSelectedOrder(null);
            setModalError(null);
          }}
          onClearError={() => setModalError(null)}
          onTransition={(orderId, nextStatus) =>
            handleUpdateStatus(orderId, nextStatus, {
              viewOnly:
                selectedOrder.source === "queue" &&
                Boolean(selectedOrder.order.viewOnly),
              fromModal: true,
            })
          }
        />
      )}
    </div>
  );
}
