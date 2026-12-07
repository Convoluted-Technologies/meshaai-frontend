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
  Clock,
  LogOut,
  Package,
  RefreshCw,
} from "lucide-react";
import {
  clearClientRiderSession,
  getStoredRiderProfile,
  logoutRiderSession,
  refreshRiderSession,
} from "@/lib/riderFetch";
import type { RiderProfile, RiderTab } from "@/lib/types";

export interface RiderShellClientProps {
  /** Initial selected delivery tab (defaults to `active`). */
  initialTab?: RiderTab;
}

interface TabConfig {
  id: RiderTab;
  label: string;
}

const RIDER_TABS: readonly TabConfig[] = [
  { id: "active", label: "Active" },
  { id: "transit", label: "On Transit" },
  { id: "completed", label: "Completed" },
] as const;

type SyncState = "live" | "syncing" | "offline";

function formatSyncTime(date: Date | null): string {
  if (!date) return "Just synced";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Minimalist, thumb-friendly mobile rider workspace shell (`/rider`).
 *
 * Architectural notes:
 * - Only mounts the currently active tab panel so future `RIDER-03` polling
 *   queries one tab at a time on demand (never 3 parallel tab fetches).
 * - Recovers `rider_profile` silently via single-flight `POST /api/rider/auth/refresh`
 *   when `httpOnly` cookies are present without cached localStorage metadata.
 */
export function RiderShellClient({
  initialTab = "active",
}: RiderShellClientProps) {
  const router = useRouter();

  const [rider, setRider] = useState<RiderProfile | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<RiderTab>(initialTab);
  const [syncState, setSyncState] = useState<SyncState>("live");
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  const refreshTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Record<RiderTab, HTMLButtonElement | null>>({
    active: null,
    transit: null,
    completed: null,
  });

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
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
        setLastSyncedAt(new Date());
        setHydrating(false);
        return;
      }

      // Valid httpOnly cookies exist on the server but client metadata was cleared:
      // perform one silent single-flight refresh to hydrate RiderProfile.
      setSyncState("syncing");
      void refreshRiderSession().then((result) => {
        if (!active) return;

        if (result.ok) {
          setRider(result.rider);
          setSyncState("live");
          setLastSyncedAt(new Date());
          setHydrating(false);
          return;
        }

        if (result.expired) {
          clearClientRiderSession();
          router.replace("/rider/login?expired=1");
          return;
        }

        // Transient 5xx / offline wakeup: preserve cookies & show calm retry banner
        setSyncState("offline");
        setSyncNotice(
          "Connection is a bit slow right now. Tap refresh to sync your shift."
        );
        setHydrating(false);
      });
    });

    return () => {
      active = false;
    };
  }, [router]);

  const handleManualRefresh = useCallback(async () => {
    if (syncState === "syncing") return;
    setSyncState("syncing");
    setSyncNotice(null);

    // If profile wasn't hydrated yet (e.g. after a transient offline boot), retry refresh
    if (!rider) {
      const result = await refreshRiderSession();
      if (result.ok) {
        setRider(result.rider);
        setSyncState("live");
        setLastSyncedAt(new Date());
        setRefreshTick((n) => n + 1);
        return;
      }
      if (result.expired) {
        clearClientRiderSession();
        router.replace("/rider/login?expired=1");
        return;
      }
      setSyncState("offline");
      setSyncNotice("Still unable to reach Meeshaai. Check your signal and try again.");
      return;
    }

    // Trigger active-tab slot refresh hook (consumed by RIDER-03 pool wiring)
    setRefreshTick((n) => n + 1);
    setLastSyncedAt(new Date());
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      setSyncState("live");
    }, 350);
  }, [rider, router, syncState]);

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
      setActiveTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  }

  const displayFirstName = rider?.firstName?.trim() || "Rider";

  const statusPill =
    syncState === "syncing"
      ? {
          label: "Syncing…",
          dotClass: "bg-amber-500 animate-pulse",
          badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
        }
      : syncState === "offline"
        ? {
            label: "Offline",
            dotClass: "bg-slate-400",
            badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
          }
        : {
            label: "Live",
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
                Updated · {formatSyncTime(lastSyncedAt)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={syncState === "syncing" || signingOut}
              aria-label="Refresh deliveries"
              title="Refresh"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 active:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncState === "syncing" ? "animate-spin" : ""}`}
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

        {/* 3-Tab Thumb-Friendly Navigation */}
        <nav aria-label="Delivery queues" className="px-4 pb-3">
          <div
            role="tablist"
            aria-label="Rider delivery views"
            className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1"
          >
            {RIDER_TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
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
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(index, e)}
                  className={`min-h-[48px] rounded-xl px-2 text-sm font-bold transition-all focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-1 ${
                    selected
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Content Area — Renders ONLY the Selected Tab On Demand */}
      <div className="flex flex-1 flex-col px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {syncNotice && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
              aria-hidden="true"
            />
            <p className="leading-snug">{syncNotice}</p>
          </div>
        )}

        {hydrating ? (
          <div
            aria-busy="true"
            aria-label="Loading your rider workspace"
            className="space-y-3"
          >
            <div className="h-32 animate-pulse rounded-2xl border border-slate-200 bg-slate-100/80" />
            <div className="h-32 animate-pulse rounded-2xl border border-slate-200 bg-slate-100/80" />
          </div>
        ) : (
          <section
            id={`rider-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`rider-tab-${activeTab}`}
            data-refresh-tick={refreshTick}
            className="flex flex-1 flex-col"
          >
            {activeTab === "active" && <ActiveTabSlot />}
            {activeTab === "transit" && <TransitTabSlot />}
            {activeTab === "completed" && <CompletedTabSlot />}
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * On-demand slot region for the **Active** tab (ready for `RIDER-03` live pool cards).
 */
function ActiveTabSlot() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
        <Package className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-extrabold text-slate-900">
        You&apos;re signed in and ready
      </h2>
      <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
        Kitchen orders ready for pickup will appear here as soon as they&apos;re
        fired up.
      </p>
      <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 border border-slate-200">
        <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        <span>Active pool slot</span>
      </div>
    </div>
  );
}

/**
 * On-demand slot region for the **On Transit** tab (ready for `RIDER-03` active deliveries).
 */
function TransitTabSlot() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
        <Bike className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-extrabold text-slate-900">
        No deliveries on the road
      </h2>
      <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
        Once you claim a ready order from Active, it will show up here with
        navigation and drop-off confirmation.
      </p>
      <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 border border-slate-200">
        <Bike className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        <span>On Transit slot</span>
      </div>
    </div>
  );
}

/**
 * On-demand slot region for the **Completed** tab (ready for `RIDER-03` delivered history).
 */
function CompletedTabSlot() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
        <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-extrabold text-slate-900">
        No completed drop-offs yet
      </h2>
      <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-slate-600">
        Finished deliveries from your shift will appear here for quick reference.
      </p>
      <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 border border-slate-200">
        <CheckCircle2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        <span>Completed slot</span>
      </div>
    </div>
  );
}
