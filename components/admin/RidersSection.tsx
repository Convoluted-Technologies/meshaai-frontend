"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bike,
  Building2,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  Search,
  Shield,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type {
  Kitchen,
  RFCViolation,
  Rider,
  RiderCreatePayload,
  RiderWithGeneratedPin,
} from "@/lib/types";
import { RiderOnboardDrawer } from "@/components/admin/RiderOnboardDrawer";
import { RiderPinRevealModal } from "@/components/admin/RiderPinRevealModal";

export interface RidersSectionProps {
  mode: "super_admin" | "ops";
  /** Kitchen list for Super Admin filtering & searchable onboarding dropdown. */
  kitchens?: Kitchen[];
  /** Assigned kitchen context when mounted inside `/ops`. */
  opsKitchen?: Kitchen | null;
}

type StatusFilter = "ALL" | "ACTIVE" | "INACTIVE";

interface ApiErrorShape {
  code?: string;
  errorCode?: string;
  detail?: string;
  message?: string;
  title?: string;
  violations?: RFCViolation[];
  errors?: Record<string, string[]> | RFCViolation[];
}

const DEFAULT_MAX_RIDERS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/**
 * Resolves an RFC 7807 backend error via `resolveErrorMessage` (curated code copy,
 * never raw backend codes) and appends field-level violations when present.
 */
function formatApiError(data: unknown, fallback: string): string {
  const payload: ApiErrorShape | null = isRecord(data)
    ? (data as ApiErrorShape)
    : null;
  const baseMessage = resolveErrorMessage(payload, fallback);

  // When a curated domain code matches (e.g. RIDER_LIMIT_REACHED, RIDER_ON_TRANSIT),
  // return the exact humanized copy directly.
  const code = payload?.code || payload?.errorCode;
  if (code === "RIDER_INACTIVE") {
    return "This rider is inactive.";
  }
  if (
    code === "RIDER_LIMIT_REACHED" ||
    code === "RIDER_ON_TRANSIT" ||
    code === "RIDER_UNDERAGE" ||
    code === "INVALID_NIN" ||
    code === "RIDER_PHONE_ALREADY_EXISTS" ||
    code === "ORDER_TAKEN" ||
    code === "NOT_AT_CUSTOMER_LOCATION"
  ) {
    return baseMessage;
  }

  const violations = Array.isArray(payload?.violations)
    ? payload.violations
    : Array.isArray(payload?.errors)
      ? payload.errors
      : null;

  if (violations && violations.length > 0) {
    const details = violations
      .map((v) => {
        const field = v.field || v.pointer;
        const msg = v.message || v.defaultMessage;
        if (field && msg) return `${field}: ${msg}`;
        return msg || field || "";
      })
      .filter(Boolean);
    if (details.length > 0) {
      return `${baseMessage} (${details.join("; ")})`;
    }
  }

  if (payload && isRecord(payload.errors)) {
    const details = Object.entries(payload.errors)
      .flatMap(([field, msgs]) =>
        Array.isArray(msgs) ? msgs.map((m) => `${field}: ${String(m)}`) : []
      )
      .filter(Boolean);
    if (details.length > 0) {
      return `${baseMessage} (${details.join("; ")})`;
    }
  }

  return baseMessage;
}

/**
 * Verifies a payload contains a full `Rider` DTO (`id`, `firstName`, `active`)
 * so partial mutation responses (e.g. `{ id, generatedPin }`) never overwrite
 * an existing table row with missing fields.
 */
function isCompleteRiderRecord(value: unknown): value is RiderWithGeneratedPin {
  return (
    isRecord(value) &&
    "id" in value &&
    typeof value.firstName === "string" &&
    typeof value.active === "boolean"
  );
}

function extractReturnedRider(data: unknown): RiderWithGeneratedPin | null {
  if (!isRecord(data)) return null;
  if (isCompleteRiderRecord(data.rider)) {
    return data.rider;
  }
  if (isCompleteRiderRecord(data)) {
    return data;
  }
  return null;
}

/**
 * Extracts the one-time `generatedPin` strictly as a string (preserving leading zeros
 * such as `"0042"`) from onboarding or Reset PIN responses.
 */
function extractGeneratedPin(data: unknown): string | null {
  if (!isRecord(data)) return null;
  if (typeof data.generatedPin === "string" && data.generatedPin.length > 0) {
    return data.generatedPin;
  }
  if (
    isRecord(data.rider) &&
    typeof data.rider.generatedPin === "string" &&
    data.rider.generatedPin.length > 0
  ) {
    return data.rider.generatedPin;
  }
  return null;
}

/**
 * Strips any transient `generatedPin` before persisting a rider record into the
 * table state so plaintext PINs never linger in React state after modal close.
 */
function stripGeneratedPin(rider: RiderWithGeneratedPin): Rider {
  const { generatedPin: _discarded, ...clean } = rider;
  void _discarded;
  return clean;
}

function extractApiErrorCode(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined;
  if (typeof data.code === "string" && data.code.trim()) {
    return data.code.trim();
  }
  if (typeof data.errorCode === "string" && data.errorCode.trim()) {
    return data.errorCode.trim();
  }
  return undefined;
}

function formatRiderName(rider: Rider): string {
  return `${rider.firstName || ""} ${rider.lastName || ""}`.trim() || `Rider #${rider.id}`;
}

export function RidersSection({
  mode,
  kitchens: kitchensProp,
  opsKitchen = null,
}: RidersSectionProps) {
  const [riders, setRiders] = useState<Rider[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Fallback kitchen list if mounted in `super_admin` mode without `kitchens` prop
  const [fetchedKitchens, setFetchedKitchens] = useState<Kitchen[]>([]);
  const kitchens = useMemo(
    () => (kitchensProp !== undefined ? kitchensProp : fetchedKitchens),
    [kitchensProp, fetchedKitchens]
  );

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [kitchenFilter, setKitchenFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Onboard drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSessionKey, setDrawerSessionKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // Deactivate confirmation dialog state
  const [deactivateTarget, setDeactivateTarget] = useState<Rider | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const inFlightDeactivateRef = useRef(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [deactivateBlockedInactive, setDeactivateBlockedInactive] =
    useState(false);
  const deactivateDialogRef = useRef<HTMLDivElement>(null);

  // Reset PIN confirmation dialog state
  const [resetPinTarget, setResetPinTarget] = useState<Rider | null>(null);
  const [resettingPin, setResettingPin] = useState(false);
  const inFlightResetPinRef = useRef(false);
  const [resetPinError, setResetPinError] = useState<string | null>(null);
  const [resetPinBlockedInactive, setResetPinBlockedInactive] = useState(false);
  const resetPinDialogRef = useRef<HTMLDivElement>(null);

  // Non-dismissible one-time PIN reveal modal state (onboard & reset PIN)
  const [pinReveal, setPinReveal] = useState<{
    mode: "onboard" | "reset";
    riderName: string;
    riderPhone: string;
    generatedPin: string;
  } | null>(null);

  // Inline action banner (e.g., transient success or cross-cutting errors)
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const fetchRiders = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await adminFetch("/api/admin/riders", { signal });
      const data: unknown = await res.json().catch(() => ({}));
      if (signal?.aborted) return;

      if (!res.ok) {
        setLoadError(formatApiError(data, "Failed to load delivery riders."));
        return;
      }

      setLoadError(null);
      const list =
        isRecord(data) && Array.isArray(data.riders)
          ? (data.riders as Rider[])
          : Array.isArray(data)
            ? (data as Rider[])
            : [];
      setRiders(list);
    } catch (err: unknown) {
      if (signal?.aborted || isAbortError(err)) return;
      setLoadError("Network error while loading delivery riders.");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  // Load riders on mount (deferred via queueMicrotask for React 19 StrictMode hygiene)
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void fetchRiders(controller.signal);
      }
    });
    return () => controller.abort();
  }, [fetchRiders]);

  // If mounted standalone in `super_admin` mode without kitchens prop, load kitchens from BFF
  useEffect(() => {
    if (mode !== "super_admin" || kitchensProp !== undefined) return;
    const controller = new AbortController();
    queueMicrotask(async () => {
      try {
        const res = await adminFetch("/api/admin/kitchens", {
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted || !res.ok) return;
        if (isRecord(data) && Array.isArray(data.kitchens)) {
          setFetchedKitchens(data.kitchens as Kitchen[]);
        }
      } catch {
        // Non-blocking fallback
      }
    });
    return () => controller.abort();
  }, [mode, kitchensProp]);

  // Focus deactivate dialog on open and restore focus to trigger button on close
  useEffect(() => {
    if (!deactivateTarget) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    deactivateDialogRef.current?.focus();
    return () => {
      previouslyFocused?.focus();
    };
  }, [deactivateTarget]);

  // Dismiss deactivate dialog on Escape unless request is in flight
  useEffect(() => {
    if (!deactivateTarget) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !deactivating) {
        setDeactivateTarget(null);
        setDeactivateError(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deactivateTarget, deactivating]);

  // Focus Reset PIN dialog on open and restore focus on close
  useEffect(() => {
    if (!resetPinTarget) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    resetPinDialogRef.current?.focus();
    return () => {
      previouslyFocused?.focus();
    };
  }, [resetPinTarget]);

  // Dismiss Reset PIN confirmation dialog on Escape unless request is in flight
  useEffect(() => {
    if (!resetPinTarget) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !resettingPin) {
        setResetPinTarget(null);
        setResetPinError(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [resetPinTarget, resettingPin]);

  const kitchenById = useMemo(() => {
    const map = new Map<number, Kitchen>();
    for (const k of kitchens) {
      const numeric = Number(k.id);
      if (Number.isInteger(numeric) && numeric > 0) {
        map.set(numeric, k);
      }
    }
    if (opsKitchen) {
      const numeric = Number(opsKitchen.id);
      if (Number.isInteger(numeric) && numeric > 0) {
        map.set(numeric, opsKitchen);
      }
    }
    return map;
  }, [kitchens, opsKitchen]);

  const activeCountByKitchen = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const rider of riders) {
      if (rider.active && Number.isFinite(rider.kitchenId)) {
        counts[rider.kitchenId] = (counts[rider.kitchenId] ?? 0) + 1;
      }
    }
    return counts;
  }, [riders]);

  const totalActiveCount = useMemo(
    () => riders.filter((r) => r.active).length,
    [riders]
  );

  // Soft capacity hint calculation (never hard-disables onboarding)
  const capacityHint = useMemo(() => {
    if (mode === "ops") {
      const cap = opsKitchen?.maxRiders ?? DEFAULT_MAX_RIDERS;
      return {
        label: `${totalActiveCount} / ${cap} active riders`,
        atLimit: totalActiveCount >= cap,
      };
    }

    if (kitchenFilter !== "ALL") {
      const kid = Number(kitchenFilter);
      const selectedKitchen = Number.isInteger(kid)
        ? kitchenById.get(kid)
        : undefined;
      const activeInKitchen = Number.isInteger(kid)
        ? (activeCountByKitchen[kid] ?? 0)
        : 0;
      const cap = selectedKitchen?.maxRiders ?? DEFAULT_MAX_RIDERS;
      return {
        label: `${activeInKitchen} / ${cap} active riders`,
        atLimit: activeInKitchen >= cap,
      };
    }

    return {
      label: `${totalActiveCount} active · ${riders.length - totalActiveCount} inactive`,
      atLimit: false,
    };
  }, [
    mode,
    opsKitchen,
    totalActiveCount,
    kitchenFilter,
    kitchenById,
    activeCountByKitchen,
    riders.length,
  ]);

  const filteredRiders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return riders.filter((rider) => {
      if (statusFilter === "ACTIVE" && !rider.active) return false;
      if (statusFilter === "INACTIVE" && rider.active) return false;
      if (
        mode === "super_admin" &&
        kitchenFilter !== "ALL" &&
        String(rider.kitchenId) !== kitchenFilter
      ) {
        return false;
      }
      if (q) {
        const fullName = formatRiderName(rider).toLowerCase();
        const guarantorName = (rider.guarantor?.fullName || "").toLowerCase();
        return (
          fullName.includes(q) ||
          (rider.phone || "").toLowerCase().includes(q) ||
          (rider.email || "").toLowerCase().includes(q) ||
          guarantorName.includes(q)
        );
      }
      return true;
    });
  }, [riders, statusFilter, mode, kitchenFilter, searchQuery]);

  function openOnboardDrawer() {
    setDrawerError(null);
    setNotice(null);
    setDrawerSessionKey((k) => k + 1);
    setDrawerOpen(true);
  }

  async function handleOnboardSubmit(payload: RiderCreatePayload) {
    setSaving(true);
    setDrawerError(null);
    try {
      const res = await adminFetch("/api/admin/riders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        setDrawerError(
          formatApiError(data, "Unable to onboard rider. Please try again.")
        );
        return;
      }

      const created = extractReturnedRider(data);
      const generatedPin = extractGeneratedPin(data);
      if (created) {
        const cleanRider = stripGeneratedPin(created);
        setRiders((prev) => [
          cleanRider,
          ...prev.filter((r) => r.id !== cleanRider.id),
        ]);
      } else {
        await fetchRiders();
      }

      const riderFullName = created
        ? formatRiderName(created)
        : `${payload.firstName} ${payload.lastName}`.trim();
      const riderPhone = created?.phone || payload.phone;

      setDrawerOpen(false);
      setNotice({
        tone: "success",
        text: `${riderFullName} has been onboarded.`,
      });

      if (generatedPin) {
        setPinReveal({
          mode: "onboard",
          riderName: riderFullName,
          riderPhone,
          generatedPin,
        });
      }
    } catch {
      setDrawerError("Network error while onboarding rider. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmResetPin() {
    if (!resetPinTarget || resettingPin || inFlightResetPinRef.current) return;
    inFlightResetPinRef.current = true;
    setResettingPin(true);
    setResetPinError(null);

    const targetRider = resetPinTarget;

    try {
      const res = await adminFetch(
        `/api/admin/riders/${encodeURIComponent(String(targetRider.id))}/reset-pin`,
        {
          method: "POST",
        }
      );
      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        const code = extractApiErrorCode(data);
        if (res.status === 409 && code === "RIDER_INACTIVE") {
          setRiders((prev) =>
            prev.map((r) =>
              r.id === targetRider.id ? { ...r, active: false } : r
            )
          );
          setResetPinBlockedInactive(true);
          setResetPinError("This rider is inactive; their PIN can't be reset.");
          return;
        }
        const fallback =
          res.status === 404
            ? "Rider not found or not assigned to your kitchen."
            : "Unable to reset rider PIN. Please try again.";
        setResetPinError(formatApiError(data, fallback));
        return;
      }

      const updated = extractReturnedRider(data);
      const generatedPin = extractGeneratedPin(data);

      if (updated) {
        const cleanRider = stripGeneratedPin(updated);
        setRiders((prev) =>
          prev.map((r) => (r.id === cleanRider.id ? cleanRider : r))
        );
      }

      const riderFullName = updated
        ? formatRiderName(updated)
        : formatRiderName(targetRider);
      const riderPhone = updated?.phone || targetRider.phone || "";

      setResetPinTarget(null);
      setResetPinError(null);

      if (generatedPin) {
        setPinReveal({
          mode: "reset",
          riderName: riderFullName,
          riderPhone,
          generatedPin,
        });
      } else {
        setNotice({
          tone: "error",
          text: "PIN was reset, but no replacement PIN was returned by the server.",
        });
      }
    } catch {
      setResetPinError(
        "Network error while resetting rider PIN. Please try again."
      );
    } finally {
      inFlightResetPinRef.current = false;
      setResettingPin(false);
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget || deactivating || inFlightDeactivateRef.current) return;
    inFlightDeactivateRef.current = true;
    setDeactivating(true);
    setDeactivateError(null);

    try {
      const res = await adminFetch(
        `/api/admin/riders/${encodeURIComponent(String(deactivateTarget.id))}/deactivate`,
        {
          method: "PUT",
        }
      );
      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        const code = extractApiErrorCode(data);
        if (res.status === 409 && code === "RIDER_INACTIVE") {
          setRiders((prev) =>
            prev.map((r) =>
              r.id === deactivateTarget.id ? { ...r, active: false } : r
            )
          );
          setDeactivateBlockedInactive(true);
          setDeactivateError("This rider has already been deactivated.");
          return;
        }
        const fallback =
          res.status === 404
            ? "Rider not found or not assigned to your kitchen."
            : "Unable to deactivate rider. Please try again.";
        setDeactivateError(formatApiError(data, fallback));
        return;
      }

      const updated = extractReturnedRider(data);
      if (updated) {
        const cleanRider = stripGeneratedPin(updated);
        setRiders((prev) =>
          prev.map((r) => (r.id === cleanRider.id ? cleanRider : r))
        );
      } else {
        setRiders((prev) =>
          prev.map((r) =>
            r.id === deactivateTarget.id ? { ...r, active: false } : r
          )
        );
      }

      const deactivatedName = formatRiderName(deactivateTarget);
      setDeactivateTarget(null);
      setDeactivateError(null);
      setNotice({
        tone: "success",
        text: `${deactivatedName} has been deactivated and their slot has been freed.`,
      });
    } catch {
      setDeactivateError(
        "Network error while deactivating rider. Please try again."
      );
    } finally {
      inFlightDeactivateRef.current = false;
      setDeactivating(false);
    }
  }

  const defaultDrawerKitchenId =
    mode === "super_admin" && kitchenFilter !== "ALL"
      ? Number(kitchenFilter)
      : null;

  const colSpan = mode === "super_admin" ? 7 : 6;

  return (
    <section className="space-y-5" aria-label="Delivery riders management">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2">
              <Bike className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Delivery Riders</span>
            </h2>
            <span
              className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                capacityHint.atLimit
                  ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35"
                  : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
              }`}
            >
              {capacityHint.label}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {mode === "ops"
              ? `Manage riders assigned to ${opsKitchen?.name || "your kitchen"}.`
              : "Onboard, inspect, and deactivate kitchen-scoped delivery riders."}
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void fetchRiders()}
            disabled={loading}
            aria-label="Refresh riders list"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 hover:text-slate-900 dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {/* Soft capacity hint only: never hard-disable onboarding on the client */}
          <button
            type="button"
            onClick={openOnboardDrawer}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg shadow-amber-500/20 transition-all"
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" />
            <span>Onboard Rider</span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          className={`flex items-start justify-between gap-3 rounded-xl px-4 py-3 text-xs border ${
            notice.tone === "error"
              ? "bg-red-50 border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200"
              : "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-200"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="text-current opacity-75 hover:opacity-100 p-0.5 rounded transition-opacity shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-4 py-3 text-xs text-red-800 dark:text-red-300"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0"
              aria-hidden="true"
            />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchRiders()}
            className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-200 font-bold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div
          role="group"
          aria-label="Filter riders by status"
          className="inline-flex items-center gap-1.5 self-start"
        >
          {(
            [
              { id: "ALL", label: "All" },
              { id: "ACTIVE", label: "Active" },
              { id: "INACTIVE", label: "Inactive" },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={statusFilter === id}
              onClick={() => setStatusFilter(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                statusFilter === id
                  ? "bg-amber-500 text-slate-950 border-amber-500"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:border-slate-600 dark:hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "super_admin" && (
          <div className="flex items-center gap-2">
            <label htmlFor="riders-kitchen-filter" className="sr-only">
              Filter by kitchen
            </label>
            <select
              id="riders-kitchen-filter"
              value={kitchenFilter}
              onChange={(e) => setKitchenFilter(e.target.value)}
              className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none transition-colors"
            >
              <option value="ALL">All Kitchens</option>
              {kitchens.map((k) => (
                <option key={k.id} value={String(k.id)}>
                  {k.name}
                  {k.code ? ` (${k.code})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="relative sm:ml-auto w-full sm:w-64">
          <Search
            className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="riders-search-input" className="sr-only">
            Search riders
          </label>
          <input
            id="riders-search-input"
            type="text"
            placeholder="Search name, phone, email…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl pl-8 pr-3.5 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all"
          />
        </div>
      </div>

      {/* Riders Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
              <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3 font-semibold">Rider</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                {mode === "super_admin" && (
                  <th className="px-4 py-3 font-semibold">Kitchen</th>
                )}
                <th className="px-4 py-3 font-semibold">Rider NIN</th>
                <th className="px-4 py-3 font-semibold">Guarantor</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {loading && riders.length === 0 ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={colSpan} className="px-4 py-4">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : filteredRiders.length === 0 ? (
                <tr>
                  <td
                    colSpan={colSpan}
                    className="px-4 py-12 text-center text-slate-500 italic"
                  >
                    {loadError
                      ? "Unable to load riders. Click Retry above."
                      : riders.length === 0
                        ? "No delivery riders onboarded yet. Click Onboard Rider to add your first rider."
                        : "No riders match the current filters."}
                  </td>
                </tr>
              ) : (
                filteredRiders.map((rider) => {
                  const fullName = formatRiderName(rider);
                  const kitchen = kitchenById.get(rider.kitchenId);
                  const kitchenLabel =
                    rider.kitchenName ||
                    kitchen?.name ||
                    `Kitchen #${rider.kitchenId}`;

                  return (
                    <tr
                      key={rider.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {/* Full Name */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <p className="font-bold text-slate-900 dark:text-white">{fullName}</p>
                        {rider.dateOfBirth && (
                          <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                            DOB: {rider.dateOfBirth}
                          </p>
                        )}
                      </td>

                      {/* Phone (tel:) & Email */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap space-y-1">
                        {rider.phone ? (
                          <a
                            href={`tel:${rider.phone.replace(/\s+/g, "")}`}
                            className="inline-flex items-center gap-1.5 font-mono text-amber-700 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-300 hover:underline"
                          >
                            <Phone className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{rider.phone}</span>
                          </a>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        )}
                        {rider.email && (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                            <Mail className="w-3 h-3 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                            <span>{rider.email}</span>
                          </div>
                        )}
                      </td>

                      {/* Kitchen Badge (SUPER_ADMIN only) */}
                      {mode === "super_admin" && (
                        <td className="px-4 py-3.5 align-top whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">
                            <Building2
                              className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{kitchenLabel}</span>
                          </span>
                        </td>
                      )}

                      {/* Masked Rider NIN */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700 bg-slate-100 border border-slate-200 dark:text-slate-300 dark:bg-slate-800/80 dark:border-slate-700/80 px-2 py-0.5 rounded-md">
                          <Shield
                            className="w-3 h-3 text-slate-500 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{rider.nin || "—"}</span>
                        </span>
                      </td>

                      {/* Guarantor Summary */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {rider.guarantor ? (
                          <div className="space-y-0.5">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">
                              {rider.guarantor.fullName || "—"}
                            </p>
                            {rider.guarantor.phone && (
                              <a
                                href={`tel:${rider.guarantor.phone.replace(/\s+/g, "")}`}
                                className="block font-mono text-[11px] text-slate-600 hover:text-amber-700 dark:text-slate-400 dark:hover:text-amber-300 hover:underline"
                              >
                                {rider.guarantor.phone}
                              </a>
                            )}
                            {rider.guarantor.nin && (
                              <p className="font-mono text-[10px] text-slate-500">
                                NIN: {rider.guarantor.nin}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500 italic">—</span>
                        )}
                      </td>

                      {/* Active / Inactive Status */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                            rider.active
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                              : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-700/40 dark:text-slate-400 dark:border-slate-600/50"
                          }`}
                        >
                          {rider.active ? "Active" : "Inactive"}
                        </span>
                      </td>

                      {/* Action */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {rider.active ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setResetPinError(null);
                                setResetPinBlockedInactive(false);
                                setResetPinTarget(rider);
                              }}
                              aria-label={`Reset PIN for rider ${fullName}`}
                              className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30 dark:hover:bg-amber-500/20 transition-colors"
                            >
                              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Reset PIN</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeactivateError(null);
                                setDeactivateBlockedInactive(false);
                                setDeactivateTarget(rider);
                              }}
                              aria-label={`Deactivate rider ${fullName}`}
                              className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20 transition-colors"
                            >
                              <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Deactivate</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500 dark:text-slate-600 italic">
                            Deactivated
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

      {/* Onboard Rider Drawer */}
      {drawerOpen && (
        <RiderOnboardDrawer
          key={drawerSessionKey}
          mode={mode}
          kitchens={kitchens}
          opsKitchen={opsKitchen}
          defaultKitchenId={defaultDrawerKitchenId}
          activeCountByKitchen={activeCountByKitchen}
          saving={saving}
          error={drawerError}
          onClose={() => {
            if (!saving) {
              setDrawerOpen(false);
              setDrawerError(null);
            }
          }}
          onSubmit={handleOnboardSubmit}
        />
      )}

      {/* Accessible Deactivate Confirmation Dialog */}
      {deactivateTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!deactivating) {
              setDeactivateTarget(null);
              setDeactivateError(null);
            }
          }}
        >
          <div
            ref={deactivateDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-rider-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden outline-none"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3
                id="deactivate-rider-title"
                className="font-black text-slate-900 dark:text-white text-base"
              >
                Deactivate Rider
              </h3>
              <button
                type="button"
                disabled={deactivating}
                onClick={() => {
                  setDeactivateTarget(null);
                  setDeactivateError(null);
                }}
                aria-label="Close deactivate rider dialog"
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-500 hover:text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-600 dark:text-slate-300">
              <p className="leading-relaxed">
                Deactivate{" "}
                <span className="font-bold text-slate-900 dark:text-white">
                  {formatRiderName(deactivateTarget)}
                </span>
                ? This immediately revokes their active rider sessions and frees
                their kitchen rider slot.
              </p>

              {deactivateError && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-3.5 py-3 text-xs text-red-800 dark:text-red-200"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed">{deactivateError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={deactivating}
                  onClick={() => {
                    setDeactivateTarget(null);
                    setDeactivateError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 font-bold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deactivating || deactivateBlockedInactive}
                  onClick={() => void handleConfirmDeactivate()}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black transition-colors inline-flex items-center gap-2"
                >
                  {deactivating && (
                    <Loader2
                      className="w-3.5 h-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  <span>{deactivating ? "Deactivating…" : "Deactivate Rider"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Accessible Reset PIN Confirmation Dialog */}
      {resetPinTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!resettingPin) {
              setResetPinTarget(null);
              setResetPinError(null);
            }
          }}
        >
          <div
            ref={resetPinDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-pin-rider-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden outline-none"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <h3
                  id="reset-pin-rider-title"
                  className="font-black text-slate-900 dark:text-white text-base"
                >
                  Reset Rider PIN
                </h3>
              </div>
              <button
                type="button"
                disabled={resettingPin}
                onClick={() => {
                  setResetPinTarget(null);
                  setResetPinError(null);
                }}
                aria-label="Close reset rider PIN dialog"
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-500 hover:text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-600 dark:text-slate-300">
              <p className="leading-relaxed">
                Generate a new 4-digit PIN for{" "}
                <span className="font-bold text-slate-900 dark:text-white">
                  {formatRiderName(resetPinTarget)}
                </span>
                ? This immediately signs them out of all active devices and
                unlocks their account if locked after failed PIN attempts.
              </p>

              {resetPinError && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-3.5 py-3 text-xs text-red-800 dark:text-red-200"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed">{resetPinError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={resettingPin}
                  onClick={() => {
                    setResetPinTarget(null);
                    setResetPinError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 font-bold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={resettingPin || resetPinBlockedInactive}
                  onClick={() => void handleConfirmResetPin()}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black transition-colors inline-flex items-center gap-2"
                >
                  {resettingPin && (
                    <Loader2
                      className="w-3.5 h-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  <span>{resettingPin ? "Resetting PIN…" : "Reset PIN"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Non-dismissible One-Time Rider PIN Reveal Modal */}
      {pinReveal && (
        <RiderPinRevealModal
          mode={pinReveal.mode}
          riderName={pinReveal.riderName}
          riderPhone={pinReveal.riderPhone}
          generatedPin={pinReveal.generatedPin}
          onDone={() => {
            const completedMode = pinReveal.mode;
            const completedName = pinReveal.riderName;
            setPinReveal(null);
            if (completedMode === "reset") {
              setNotice({
                tone: "success",
                text: `A new PIN was issued for ${completedName} and prior sessions were signed out.`,
              });
            }
          }}
        />
      )}
    </section>
  );
}
