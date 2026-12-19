"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bike,
  CheckCircle2,
  ExternalLink,
  LogOut,
  Moon,
  Navigation,
  Package,
  RefreshCw,
  X,
} from "lucide-react";
import { useSlaClock } from "@/hooks/useSlaClock";
import { resolveErrorMessage } from "@/lib/errorCodes";
import { getMaxSlaCapMs } from "@/lib/slaTimer";
import {
  clearClientRiderSession,
  getStoredRiderProfile,
  logoutRiderSession,
  refreshRiderSession,
  riderFetch,
} from "@/lib/riderFetch";
import type {
  RiderPoolOrder,
  RiderPoolResponse,
  RiderPoolTab,
  RiderProfile,
} from "@/lib/types";
import {
  RiderOrderCard,
  buildGoogleMapsUrl,
  type RiderCardBusyAction,
} from "@/components/rider/RiderOrderCard";
import { RiderCancelModal } from "@/components/rider/RiderCancelModal";

export interface RiderShellClientProps {
  /** Initial selected delivery tab (defaults to `active`). */
  initialTab?: RiderPoolTab;
}

interface TabConfig {
  id: RiderPoolTab;
  label: string;
}

interface ToastState {
  id: number;
  tone: "success" | "info" | "warning" | "error";
  message: string;
}

interface MapsFallbackState {
  orderId: number;
  orderCode: string;
  url: string;
}

const RIDER_TABS: readonly TabConfig[] = [
  { id: "active", label: "Active" },
  { id: "transit", label: "On Transit" },
  { id: "completed", label: "Completed" },
] as const;

const TOAST_AUTO_DISMISS_MS = 6_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatSyncTime(date: Date | null): string {
  if (!date) return "Waiting to sync";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatOpeningTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString([], {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseFutureIso(iso?: string | null): string | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed <= Date.now()) {
    return null;
  }
  return trimmed;
}

function extractOrderFromResponse(data: unknown): RiderPoolOrder | null {
  if (!isRecord(data)) return null;
  if (isRecord(data.order) && typeof data.order.id === "number") {
    return data.order as unknown as RiderPoolOrder;
  }
  if (typeof data.id === "number" && typeof data.code === "string") {
    return data as unknown as RiderPoolOrder;
  }
  return null;
}

/**
 * Performs a single one-time high-accuracy GPS position lookup (zero background tracking).
 */
function requestSingleGpsFix(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (
      typeof navigator === "undefined" ||
      !("geolocation" in navigator) ||
      !navigator.geolocation
    ) {
      reject(
        new Error(
          "Location services are not available in this browser. Open Meeshaai in Chrome or Safari with GPS enabled and try again."
        )
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          reject(
            new Error(
              "Could not read valid GPS coordinates. Step into an open area and try again."
            )
          );
          return;
        }
        resolve({ latitude, longitude });
      },
      (geoErr) => {
        switch (geoErr.code) {
          case geoErr.PERMISSION_DENIED:
            reject(
              new Error(
                "Location permission is blocked. Allow location access for Meeshaai in your browser settings, then tap Mark Delivered again."
              )
            );
            return;
          case geoErr.POSITION_UNAVAILABLE:
            reject(
              new Error(
                "Could not get a GPS fix right now. Turn on device Location/GPS, step outdoors if indoors, and try again."
              )
            );
            return;
          case geoErr.TIMEOUT:
            reject(
              new Error(
                "GPS check timed out. Move to an open area with clearer signal and tap Try Again."
              )
            );
            return;
          default:
            reject(
              new Error(
                "Unable to read your current location. Check that Location/GPS is turned on and try again."
              )
            );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12_000,
        maximumAge: 5_000,
      }
    );
  });
}

/**
 * Minimalist, thumb-friendly mobile rider workspace (`/rider`).
 *
 * Architectural notes:
 * - Fetches ONLY the currently selected tab (`GET /api/rider/pool?tab={activeTab}`)
 *   on demand: once on initial mount/hydration, when switching tabs, after order
 *   actions (GO / Delivered / Cancel), and whenever the rider taps the Reload icon.
 * - Zero background interval polling or `visibilitychange` auto-fetches.
 * - Recovers `rider_profile` silently via single-flight `POST /api/rider/auth/refresh`
 *   when `httpOnly` cookies exist without cached localStorage metadata.
 */
export function RiderShellClient({
  initialTab = "active",
}: RiderShellClientProps) {
  const router = useRouter();

  // ── Session hydration state ────────────────────────────────────────────────
  const [rider, setRider] = useState<RiderProfile | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);

  // ── Tab & pool state (caches visited tabs for badge counts; fetches active tab on demand) ──
  const [activeTab, setActiveTab] = useState<RiderPoolTab>(initialTab);
  const activeTabRef = useRef<RiderPoolTab>(initialTab);

  const [ordersByTab, setOrdersByTab] = useState<
    Record<RiderPoolTab, RiderPoolOrder[]>
  >({
    active: [],
    transit: [],
    completed: [],
  });
  const [loadedTabs, setLoadedTabs] = useState<Record<RiderPoolTab, boolean>>({
    active: false,
    transit: false,
    completed: false,
  });
  const loadedTabsRef = useRef<Record<RiderPoolTab, boolean>>({
    active: false,
    transit: false,
    completed: false,
  });
  const [nextOpeningAt, setNextOpeningAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const fetchSeqRef = useRef(0);

  // ── Per-order action locks, inline card errors, Maps fallback, modal & toast ──
  const [busyByOrderId, setBusyByOrderId] = useState<
    Record<number, RiderCardBusyAction>
  >({});
  const inFlightOrdersRef = useRef<Set<number>>(new Set());
  const [cardErrors, setCardErrors] = useState<Record<number, string>>({});
  const [mapsFallback, setMapsFallback] = useState<MapsFallbackState | null>(
    null
  );

  const [cancelTarget, setCancelTarget] = useState<RiderPoolOrder | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const tabRefs = useRef<Record<RiderPoolTab, HTMLButtonElement | null>>({
    active: null,
    transit: null,
    completed: null,
  });

  const showToast = useCallback(
    (tone: ToastState["tone"], message: string) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const nextId = ++toastSeqRef.current;
      setToast({ id: nextId, tone, message });
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((current) => (current?.id === nextId ? null : current));
      }, TOAST_AUTO_DISMISS_MS);
    },
    []
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Hydrate cached non-sensitive rider metadata, or silently refresh from httpOnly cookies
  useEffect(() => {
    let active = true;

    queueMicrotask(() => {
      if (!active) return;

      const cached = getStoredRiderProfile();
      if (cached) {
        setRider(cached);
        setHydrating(false);
        return;
      }

      void refreshRiderSession().then((result) => {
        if (!active) return;

        if (result.ok) {
          setRider(result.rider);
          setBootError(null);
          setHydrating(false);
          return;
        }

        if (result.deactivated) {
          clearClientRiderSession();
          router.replace("/rider/login?deactivated=1");
          return;
        }

        if (result.expired) {
          clearClientRiderSession();
          router.replace("/rider/login?expired=1");
          return;
        }

        // Transient 5xx / offline wakeup: preserve cookies & show calm retry banner
        setBootError(
          "Connection is a bit slow right now. Tap refresh to sync your shift."
        );
        setHydrating(false);
      });
    });

    return () => {
      active = false;
    };
  }, [router]);

  // ── On-demand single-tab pool fetcher (initial load, tab switch, actions, manual reload) ──
  const refreshPool = useCallback(async () => {
    const requestedTab = activeTabRef.current;

    fetchControllerRef.current?.abort();
    const controller = new AbortController();
    fetchControllerRef.current = controller;
    const seq = ++fetchSeqRef.current;

    setIsRefreshing(true);

    try {
      let res: Response;
      try {
        res = await riderFetch(
          `/api/rider/pool?tab=${encodeURIComponent(requestedTab)}`,
          {
            method: "GET",
            signal: controller.signal,
          }
        );
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        if (seq === fetchSeqRef.current) {
          setPoolError(
            "Unable to reach Meeshaai right now. Check your signal and tap retry."
          );
        }
        return;
      }

      const data: unknown = await res.json().catch(() => ({}));
      if (controller.signal.aborted || seq !== fetchSeqRef.current) return;

      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        setPoolError(
          resolveErrorMessage(
            problem,
            "Unable to load deliveries right now. Tap refresh to retry."
          )
        );
        return;
      }

      const payload = isRecord(data) ? (data as Partial<RiderPoolResponse>) : {};
      const nextOrders = Array.isArray(payload.orders) ? payload.orders : [];
      const futureOpening = parseFutureIso(payload.nextOpeningAt);

      setOrdersByTab((prev) => ({
        ...prev,
        [requestedTab]: nextOrders,
      }));
      loadedTabsRef.current[requestedTab] = true;
      setLoadedTabs((prev) =>
        prev[requestedTab] ? prev : { ...prev, [requestedTab]: true }
      );
      setNextOpeningAt(futureOpening);
      setPoolError(null);
      setLastUpdatedAt(new Date());
    } finally {
      if (seq === fetchSeqRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  const poolReady = !hydrating && Boolean(rider) && !signingOut;

  // Trigger a single initial load once the rider session is hydrated (no background polling)
  useEffect(() => {
    if (!poolReady) return;
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void refreshPool();
      }
    });
    return () => {
      active = false;
      fetchControllerRef.current?.abort();
    };
  }, [poolReady, refreshPool]);

  // ── Explicit tab switch (loads the newly selected tab on demand) ───────────
  const selectTab = useCallback(
    (nextTab: RiderPoolTab) => {
      if (nextTab === activeTabRef.current) return;
      activeTabRef.current = nextTab;
      setActiveTab(nextTab);
      setPoolError(null);
      if (poolReady) {
        void refreshPool();
      }
    },
    [poolReady, refreshPool]
  );

  // ── Manual Refresh button ──────────────────────────────────────────────────
  const handleManualRefresh = useCallback(async () => {
    if (signingOut) return;

    if (!rider) {
      setBootError(null);
      const result = await refreshRiderSession();
      if (result.ok) {
        setRider(result.rider);
        return;
      }
      if (result.deactivated) {
        clearClientRiderSession();
        router.replace("/rider/login?deactivated=1");
        return;
      }
      if (result.expired) {
        clearClientRiderSession();
        router.replace("/rider/login?expired=1");
        return;
      }
      setBootError(
        "Still unable to reach Meeshaai. Check your signal and try again."
      );
      return;
    }

    await refreshPool();
  }, [refreshPool, rider, router, signingOut]);

  const handleSignOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);

    try {
      await logoutRiderSession();
    } finally {
      router.replace("/rider/login");
    }
  }, [router]);

  // ── Order lock helpers ─────────────────────────────────────────────────────
  const setOrderBusy = useCallback(
    (orderId: number, action: RiderCardBusyAction | null) => {
      setBusyByOrderId((prev) => {
        if (action === null) {
          if (!(orderId in prev)) return prev;
          const next = { ...prev };
          delete next[orderId];
          return next;
        }
        return { ...prev, [orderId]: action };
      });
    },
    []
  );

  const setCardError = useCallback((orderId: number, message: string | null) => {
    setCardErrors((prev) => {
      if (message === null) {
        if (!(orderId in prev)) return prev;
        const next = { ...prev };
        delete next[orderId];
        return next;
      }
      return { ...prev, [orderId]: message };
    });
  }, []);

  const dismissCardError = useCallback(
    (orderId: number) => {
      setCardError(orderId, null);
    },
    [setCardError]
  );

  // ── GO + Google Maps Navigation Flow ───────────────────────────────────────
  const handleGoOrder = useCallback(
    async (order: RiderPoolOrder) => {
      if (inFlightOrdersRef.current.has(order.id)) return;
      inFlightOrdersRef.current.add(order.id);
      setOrderBusy(order.id, "go");
      setCardError(order.id, null);

      try {
        const res = await riderFetch(
          `/api/rider/orders/${encodeURIComponent(String(order.id))}/go`,
          {
            method: "POST",
          }
        );

        const data: unknown = await res.json().catch(() => ({}));

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          const errorCode =
            problem && typeof problem.code === "string"
              ? problem.code
              : undefined;

          if (res.status === 409 || errorCode === "ORDER_TAKEN") {
            showToast(
              "info",
              resolveErrorMessage(
                problem,
                "Another rider just picked up this order."
              )
            );
            void refreshPool();
            return;
          }

          setCardError(
            order.id,
            resolveErrorMessage(
              problem,
              "Unable to claim this order right now. Please try again."
            )
          );
          return;
        }

        const claimedOrder = extractOrderFromResponse(data) ?? {
          ...order,
          status: "OUT_FOR_DELIVERY" as const,
        };

        const mapsUrl = buildGoogleMapsUrl(claimedOrder);
        if (mapsUrl) {
          const opened = window.open(mapsUrl, "_blank", "noopener,noreferrer");
          if (!opened) {
            setMapsFallback({
              orderId: claimedOrder.id,
              orderCode: claimedOrder.code,
              url: mapsUrl,
            });
          } else {
            setMapsFallback(null);
          }
        } else {
          setMapsFallback(null);
        }

        // Optimistically move the claimed order from Active to On Transit before reconciling
        setOrdersByTab((prev) => ({
          ...prev,
          active: prev.active.filter((o) => o.id !== order.id),
          transit: [
            claimedOrder,
            ...prev.transit.filter((o) => o.id !== claimedOrder.id),
          ],
        }));
        loadedTabsRef.current.transit = true;
        setLoadedTabs((prev) => ({ ...prev, transit: true }));

        showToast(
          "success",
          `Order ${claimedOrder.code} claimed. Safe ride!`
        );

        activeTabRef.current = "transit";
        setActiveTab("transit");
        setPoolError(null);
        void refreshPool();
      } catch {
        setCardError(
          order.id,
          "Network error while claiming order. Check your connection and try again."
        );
      } finally {
        inFlightOrdersRef.current.delete(order.id);
        setOrderBusy(order.id, null);
      }
    },
    [refreshPool, setCardError, setOrderBusy, showToast]
  );

  // ── GPS-Verified Mark Delivered Flow (100 m Check) ─────────────────────────
  const handleMarkDelivered = useCallback(
    async (order: RiderPoolOrder) => {
      if (inFlightOrdersRef.current.has(order.id)) return;
      inFlightOrdersRef.current.add(order.id);
      setCardError(order.id, null);
      setOrderBusy(order.id, "gps");

      try {
        const coords = await requestSingleGpsFix();
        setOrderBusy(order.id, "deliver");

        const res = await riderFetch(
          `/api/rider/orders/${encodeURIComponent(String(order.id))}/delivered`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              latitude: coords.latitude,
              longitude: coords.longitude,
            }),
          }
        );

        const data: unknown = await res.json().catch(() => ({}));

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          const errorCode =
            problem && typeof problem.code === "string"
              ? problem.code
              : undefined;

          if (errorCode === "NOT_AT_CUSTOMER_LOCATION") {
            setCardError(
              order.id,
              "You appear to be more than 100m from the delivery pin. Move closer and try again."
            );
            return;
          }

          setCardError(
            order.id,
            resolveErrorMessage(
              problem,
              "Could not confirm delivery right now. Please try again."
            )
          );
          return;
        }

        const deliveredOrder = extractOrderFromResponse(data) ?? {
          ...order,
          status: "DELIVERED" as const,
        };

        setCardError(order.id, null);
        setMapsFallback((current) =>
          current?.orderId === order.id ? null : current
        );

        setOrdersByTab((prev) => ({
          ...prev,
          transit: prev.transit.filter((o) => o.id !== order.id),
          completed: [
            deliveredOrder,
            ...prev.completed.filter((o) => o.id !== deliveredOrder.id),
          ],
        }));
        loadedTabsRef.current.completed = true;
        setLoadedTabs((prev) => ({ ...prev, completed: true }));

        showToast("success", "Order delivered! Customer notified by SMS.");
        void refreshPool();
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Unable to verify your location. Please check GPS and try again.";
        setCardError(order.id, message);
      } finally {
        inFlightOrdersRef.current.delete(order.id);
        setOrderBusy(order.id, null);
      }
    },
    [refreshPool, setCardError, setOrderBusy, showToast]
  );

  // ── Cancel / Release After GO Flow ─────────────────────────────────────────
  const handleOpenCancelModal = useCallback((order: RiderPoolOrder) => {
    setCancelError(null);
    setCancelTarget(order);
  }, []);

  const handleCloseCancelModal = useCallback(() => {
    if (cancelSubmitting) return;
    setCancelTarget(null);
    setCancelError(null);
  }, [cancelSubmitting]);

  const handleConfirmCancel = useCallback(
    async (order: RiderPoolOrder, reason: string) => {
      if (inFlightOrdersRef.current.has(order.id)) return;
      inFlightOrdersRef.current.add(order.id);
      setCancelSubmitting(true);
      setCancelError(null);
      setOrderBusy(order.id, "cancel");

      try {
        const res = await riderFetch(
          `/api/rider/orders/${encodeURIComponent(String(order.id))}/cancel`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason }),
          }
        );

        const data: unknown = await res.json().catch(() => ({}));

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setCancelError(
            resolveErrorMessage(
              problem,
              "Unable to release this order right now. Please try again."
            )
          );
          return;
        }

        const releasedOrder = extractOrderFromResponse(data) ?? {
          ...order,
          status: "OUT_FOR_DELIVERY" as const,
        };

        setCancelTarget(null);
        setCancelError(null);
        setCardError(order.id, null);
        setMapsFallback((current) =>
          current?.orderId === order.id ? null : current
        );

        setOrdersByTab((prev) => ({
          ...prev,
          transit: prev.transit.filter((o) => o.id !== order.id),
          ...(loadedTabsRef.current.active
            ? {
                active: [
                  releasedOrder,
                  ...prev.active.filter((o) => o.id !== releasedOrder.id),
                ],
              }
            : {}),
        }));

        showToast(
          "info",
          "Order returned to the Active pool for another rider."
        );
        void refreshPool();
      } catch {
        setCancelError(
          "Network error while releasing delivery. Check your signal and try again."
        );
      } finally {
        inFlightOrdersRef.current.delete(order.id);
        setOrderBusy(order.id, null);
        setCancelSubmitting(false);
      }
    },
    [refreshPool, setCardError, setOrderBusy, showToast]
  );

  // ── Accessible roving keyboard tab navigation ──────────────────────────────
  function handleTabKeyDown(
    currentIndex: number,
    e: KeyboardEvent<HTMLButtonElement>
  ) {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % RIDER_TABS.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + RIDER_TABS.length) % RIDER_TABS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = RIDER_TABS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = RIDER_TABS[nextIndex].id;
      selectTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  }

  const displayFirstName = rider?.firstName?.trim() || "Rider";
  const isClosedHours = Boolean(nextOpeningAt);
  const currentOrders = ordersByTab[activeTab];
  const riderSlaCapMs =
    activeTab === "completed" ? null : getMaxSlaCapMs(currentOrders);
  // Single shared 1-second clock for Active & On Transit cards (disabled on Completed tab).
  const slaNowMs = useSlaClock(riderSlaCapMs !== null, riderSlaCapMs);
  const isTabInitialLoading =
    !loadedTabs[activeTab] && (isRefreshing || !poolError);

  const statusPill = isRefreshing
    ? {
        label: "Syncing…",
        dotClass: "bg-amber-500 animate-pulse",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      }
    : bootError || poolError
      ? {
          label: "Offline",
          dotClass: "bg-slate-400",
          badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
        }
      : isClosedHours
        ? {
            label: "Closed",
            dotClass: "bg-indigo-500",
            badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
          }
        : {
            label: "Online",
            dotClass: "bg-emerald-500",
            badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
          };

  return (
    <div className="flex flex-1 flex-col">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Image
              src="/images/logo.png"
              alt="Meeshaai"
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-xl border border-slate-200 object-cover"
              priority
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-extrabold tracking-tight text-slate-900">
                  Hi, {displayFirstName}
                </h1>
                <span
                  aria-live="polite"
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold ${statusPill.badgeClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${statusPill.dotClass}`}
                    aria-hidden="true"
                  />
                  {statusPill.label}
                </span>
              </div>
              <p className="truncate text-[11px] font-medium text-slate-500">
                Updated · {formatSyncTime(lastUpdatedAt)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={isRefreshing || signingOut}
              aria-label="Refresh deliveries"
              title="Refresh"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 active:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{signingOut ? "Signing out…" : "Sign Out"}</span>
            </button>
          </div>
        </div>

        {/* 3-Tab Thumb-Friendly Navigation with Active + Cached Tab Counts */}
        <nav aria-label="Delivery queues" className="px-4 pb-3">
          <div
            role="tablist"
            aria-label="Rider delivery views"
            className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1"
          >
            {RIDER_TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              const showCount = loadedTabs[tab.id];
              const count = ordersByTab[tab.id].length;

              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={`rider-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`rider-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(index, e)}
                  className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-1 sm:text-sm ${
                    selected
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="truncate">{tab.label}</span>
                  {showCount && (
                    <span
                      className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                        selected
                          ? "bg-slate-900 text-white"
                          : "bg-slate-200/90 text-slate-700"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Content Area — Renders ONLY the Selected Tab */}
      <div className="flex flex-1 flex-col gap-3 px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Transient Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start justify-between gap-2.5 rounded-2xl border px-4 py-3 text-xs font-bold shadow-xs ${
              toast.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : toast.tone === "warning"
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : toast.tone === "error"
                    ? "border-red-200 bg-red-50 text-red-900"
                    : "border-slate-200 bg-slate-100 text-slate-800"
            }`}
          >
            <div className="flex items-start gap-2">
              {toast.tone === "success" ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-current opacity-80"
                  aria-hidden="true"
                />
              )}
              <p className="leading-snug">{toast.message}</p>
            </div>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification"
              className="rounded-lg p-1 opacity-70 transition-opacity hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Popup-Blocker Fallback Banner for Google Maps after GO */}
        {mapsFallback && (
          <div
            role="region"
            aria-label="Google Maps navigation link"
            className="rounded-2xl border border-slate-900 bg-slate-900 p-3.5 text-white shadow-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold">
                  Order {mapsFallback.orderCode} claimed!
                </p>
                <p className="mt-0.5 text-[11px] text-slate-300">
                  Didn&apos;t switch to Google Maps automatically? Tap below to
                  open directions right away.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMapsFallback(null)}
                aria-label="Dismiss Google Maps banner"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <a
              href={mapsFallback.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMapsFallback(null)}
              className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-xs font-extrabold text-slate-900 transition-colors hover:bg-slate-100"
            >
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Order claimed! Tap to open Google Maps</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        )}

        {/* Closed-Hours Banner */}
        {nextOpeningAt && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/90 px-4 py-3 text-xs text-indigo-950"
          >
            <Moon
              className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600"
              aria-hidden="true"
            />
            <div className="leading-snug">
              <p className="font-extrabold">Kitchen is closed right now</p>
              <p className="mt-0.5 text-indigo-800">
                The kitchen reopens at{" "}
                <span className="font-bold">
                  {formatOpeningTime(nextOpeningAt)}
                </span>
                . You can still switch tabs or tap reload anytime.
              </p>
            </div>
          </div>
        )}

        {/* Session Boot or Pool Fetch Error Banner */}
        {(bootError || poolError) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
          >
            <div className="flex items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <p className="font-semibold leading-snug">
                {bootError || poolError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={isRefreshing}
              className="shrink-0 rounded-xl bg-amber-600 px-3 py-2 text-[11px] font-extrabold text-white transition-colors hover:bg-amber-700 disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        )}

        {/* Hydration or Initial Tab Loading Skeleton */}
        {hydrating || (Boolean(rider) && isTabInitialLoading) ? (
          <div
            aria-busy="true"
            aria-label="Loading delivery orders"
            className="space-y-3"
          >
            <div className="h-44 animate-pulse rounded-3xl border border-slate-200 bg-slate-100/80" />
            <div className="h-44 animate-pulse rounded-3xl border border-slate-200 bg-slate-100/80" />
          </div>
        ) : (
          <section
            id={`rider-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`rider-tab-${activeTab}`}
            className="flex flex-1 flex-col gap-3"
          >
            {!loadedTabs[activeTab] && poolError ? null : currentOrders.length === 0 ? (
              <EmptyTabState tab={activeTab} isClosedHours={isClosedHours} />
            ) : (
              currentOrders.map((order) => (
                <RiderOrderCard
                  key={order.id}
                  order={order}
                  variant={activeTab}
                  nowMs={slaNowMs}
                  busyAction={busyByOrderId[order.id] ?? null}
                  errorMessage={cardErrors[order.id] ?? null}
                  onDismissError={dismissCardError}
                  onGo={activeTab === "active" ? handleGoOrder : undefined}
                  onMarkDelivered={
                    activeTab === "transit" ? handleMarkDelivered : undefined
                  }
                  onRequestCancel={
                    activeTab === "transit" ? handleOpenCancelModal : undefined
                  }
                />
              ))
            )}
          </section>
        )}
      </div>

      {/* Accessible Cancel / Release Delivery Reason Modal */}
      <RiderCancelModal
        order={cancelTarget}
        submitting={cancelSubmitting}
        errorMessage={cancelError}
        onClose={handleCloseCancelModal}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
}

function EmptyTabState({
  tab,
  isClosedHours,
}: {
  tab: RiderPoolTab;
  isClosedHours: boolean;
}) {
  if (tab === "active") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
          <Package className="h-7 w-7" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold text-slate-900">
          {isClosedHours ? "Kitchen is closed for now" : "No orders waiting"}
        </h2>
        <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
          {isClosedHours
            ? "New pickup orders will appear here once the kitchen reopens. Tap the reload icon above to check again."
            : "Orders confirmed or cooking in your kitchen will appear here. Tap the reload icon above to check for new orders."}
        </p>
      </div>
    );
  }

  if (tab === "transit") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
          <Bike className="h-7 w-7" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold text-slate-900">
          No deliveries on the road
        </h2>
        <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
          Tap <span className="font-bold text-slate-800">GO</span> on a ready
          order in Active to claim it and launch Google Maps navigation.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
        <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-extrabold text-slate-900">
        No completed drop-offs yet
      </h2>
      <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
        Finished deliveries will appear here once you confirm drop-off at the
        customer&apos;s location.
      </p>
    </div>
  );
}
