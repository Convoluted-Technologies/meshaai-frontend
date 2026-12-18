"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  BellRing,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type {
  Kitchen,
  KitchenCreatePayload,
  KitchenUpdatePayload,
  RFCViolation,
} from "@/lib/types";
import { KitchenDrawer } from "@/components/admin/KitchenDrawer";

export interface KitchensTabProps {
  kitchens: Kitchen[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
}

type DrawerState =
  | { open: false }
  | { open: true; mode: "create"; kitchen: null }
  | { open: true; mode: "edit"; kitchen: Kitchen };

interface ApiErrorShape {
  code?: string;
  errorCode?: string;
  detail?: string;
  message?: string;
  title?: string;
  violations?: RFCViolation[];
  errors?: Record<string, string[]> | RFCViolation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Formats an RFC 7807 backend error payload into an actionable user message
 * via `resolveErrorMessage`, appending any field-level violations if present.
 */
function formatApiError(data: unknown, fallback: string): string {
  const payload: ApiErrorShape | null = isRecord(data)
    ? (data as ApiErrorShape)
    : null;
  const baseMessage = resolveErrorMessage(payload, fallback);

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

export function KitchensTab({
  kitchens,
  loading,
  error,
  onRefresh,
}: KitchensTabProps) {
  const [drawerState, setDrawerState] = useState<DrawerState>({ open: false });
  const [saving, setSaving] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [togglingId, setTogglingId] = useState<number | string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [deactivateTarget, setDeactivateTarget] = useState<Kitchen | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  // Allow dismissing the deactivation confirmation modal with Escape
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

  const activeCount = kitchens.filter((k) => k.active).length;
  const pausedCount = kitchens.filter((k) => k.active && k.paused).length;
  const bannerError = actionError || error;

  async function handleSaveKitchen(
    payload: KitchenCreatePayload | KitchenUpdatePayload,
    kitchenId?: number | string
  ) {
    setSaving(true);
    setDrawerError(null);
    const isEdit = kitchenId !== undefined;

    try {
      const res = await adminFetch(
        isEdit
          ? `/api/admin/kitchens/${encodeURIComponent(String(kitchenId))}`
          : "/api/admin/kitchens",
        {
          method: isEdit ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerError(
          formatApiError(
            data,
            isEdit ? "Failed to update kitchen." : "Failed to create kitchen."
          )
        );
        return;
      }

      await onRefresh();
      setDrawerState({ open: false });
      setDrawerError(null);
    } catch {
      setDrawerError("Network error while saving kitchen. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  /**
   * Toggles temporary intake pause (`k.paused`) via
   * `PATCH /api/admin/kitchens/{id}?paused={!k.paused}`.
   * Disabled for inactive kitchens since routing is already off.
   */
  async function handleTogglePause(kitchen: Kitchen) {
    if (!kitchen.active) return;

    const currentPaused = Boolean(kitchen.paused);
    const nextPaused = !currentPaused;

    setTogglingId(kitchen.id);
    setActionError(null);

    try {
      const res = await adminFetch(
        `/api/admin/kitchens/${encodeURIComponent(String(kitchen.id))}?paused=${nextPaused}`,
        {
          method: "PATCH",
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(
          formatApiError(
            data,
            nextPaused
              ? "Failed to pause kitchen intake."
              : "Failed to resume kitchen intake."
          )
        );
        return;
      }

      await onRefresh();
    } catch {
      setActionError(
        "Network error while updating kitchen intake status. Please try again."
      );
    } finally {
      setTogglingId(null);
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget) return;

    setDeactivating(true);
    setDeactivateError(null);

    try {
      const res = await adminFetch(
        `/api/admin/kitchens/${encodeURIComponent(String(deactivateTarget.id))}`,
        {
          method: "DELETE",
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeactivateError(
          formatApiError(data, "Failed to deactivate kitchen.")
        );
        return;
      }

      await onRefresh();
      setDeactivateTarget(null);
      setDeactivateError(null);
    } catch {
      setDeactivateError(
        "Network error while deactivating kitchen. Please try again."
      );
    } finally {
      setDeactivating(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">
            Kitchens
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {kitchens.length} kitchen{kitchens.length !== 1 ? "s" : ""}{" "}
            configured · {activeCount} active
            {pausedCount > 0 ? ` · ${pausedCount} paused` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              void onRefresh();
            }}
            disabled={loading}
            aria-label="Refresh kitchens list"
            className="px-3.5 py-2.5 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-sm font-bold rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs dark:shadow-none transition-colors inline-flex items-center gap-2"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawerError(null);
              setDrawerState({ open: true, mode: "create", kitchen: null });
            }}
            className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-xl transition-colors inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Kitchen</span>
          </button>
        </div>
      </div>

      {/* Non-blocking RFC 7807 / Action Error Banner */}
      {bannerError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-4 py-3 text-xs text-red-800 dark:text-red-300"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span className="leading-relaxed">{bannerError}</span>
          </div>
          {actionError && (
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-900 dark:text-red-300 dark:hover:text-white p-0.5 rounded transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
              <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3 font-semibold">Code</th>
                <th className="px-4 py-3 font-semibold">Kitchen Name</th>
                <th className="px-4 py-3 font-semibold">Location</th>
                <th className="px-4 py-3 font-semibold">Hours</th>
                <th className="px-4 py-3 font-semibold">Radius</th>
                <th className="px-4 py-3 font-semibold">Operator</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Intake</th>
                <th className="px-4 py-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {loading && kitchens.length === 0 ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="px-4 py-3.5" colSpan={9}>
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : kitchens.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-10 text-center text-slate-500 italic"
                  >
                    {error
                      ? "Unable to load kitchens. Check your session or click Refresh to retry."
                      : "No kitchens configured yet. Click Add Kitchen to create your first one."}
                  </td>
                </tr>
              ) : (
                kitchens.map((k) => {
                  const isPaused = Boolean(k.paused);
                  const isToggling = togglingId === k.id;
                  const latLabel = Number.isFinite(k.latitude)
                    ? k.latitude.toFixed(4)
                    : "—";
                  const lngLabel = Number.isFinite(k.longitude)
                    ? k.longitude.toFixed(4)
                    : "—";

                  return (
                    <tr
                      key={k.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                        !k.active ? "opacity-75" : ""
                      }`}
                    >
                      {/* Code */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-slate-800 dark:text-amber-300 dark:border-slate-700">
                          {k.code || `#${k.id}`}
                        </span>
                      </td>

                      {/* Name + optional webhook badge */}
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {k.name}
                        </div>
                        {k.alarmWebhookConfigured && (
                          <div className="inline-flex items-center gap-1 mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            <BellRing className="w-3 h-3" aria-hidden="true" />
                            <span>Alarm webhook active</span>
                          </div>
                        )}
                      </td>

                      {/* Location */}
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <div className="font-mono text-[11px]">
                          {latLabel}, {lngLabel}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {k.timezone}
                        </div>
                      </td>

                      {/* Hours */}
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 font-mono text-[11px] whitespace-nowrap">
                        {k.openTime} – {k.closeTime}
                      </td>

                      {/* Radius */}
                      <td className="px-4 py-3 font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {k.radiusKm} km
                      </td>

                      {/* Operator */}
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        <div className="text-slate-900 dark:text-white font-medium">
                          {k.operatorName}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {k.operatorPhone}
                        </div>
                      </td>

                      {/* Active / Inactive routing status (k.active) */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                            k.active
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                              : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-700/40 dark:text-slate-400 dark:border-slate-600/50"
                          }`}
                        >
                          {k.active ? "Active" : "Inactive"}
                        </span>
                      </td>

                      {/* Open / Paused intake toggle (k.paused) */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleTogglePause(k)}
                          disabled={!k.active || isToggling}
                          title={
                            !k.active
                              ? "Activate this kitchen via Edit before changing pause state"
                              : isPaused
                                ? "Click to resume order intake"
                                : "Click to temporarily pause order intake"
                          }
                          aria-label={
                            !k.active
                              ? `${k.name} is inactive; intake toggle disabled`
                              : isPaused
                                ? `Resume order intake for ${k.name}`
                                : `Pause order intake for ${k.name}`
                          }
                          className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                            !k.active
                              ? "bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-500 dark:border-slate-700"
                              : isPaused
                                ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/35 dark:hover:bg-amber-500/25"
                                : "bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/35 dark:hover:bg-sky-500/25"
                          }`}
                        >
                          {isToggling ? (
                            <Loader2
                              className="w-3 h-3 animate-spin"
                              aria-hidden="true"
                            />
                          ) : isPaused ? (
                            <PauseCircle
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <PlayCircle
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                          )}
                          <span>{isPaused ? "Paused" : "Open"}</span>
                        </button>
                      </td>

                      {/* Row Actions */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerError(null);
                              setDrawerState({
                                open: true,
                                mode: "edit",
                                kitchen: k,
                              });
                            }}
                            className="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25 dark:hover:bg-blue-500/20 transition-colors"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={!k.active}
                            title={
                              k.active
                                ? "Deactivate this kitchen"
                                : "Kitchen is already inactive — use Edit to re-activate"
                            }
                            onClick={() => {
                              setDeactivateError(null);
                              setDeactivateTarget(k);
                            }}
                            className="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 disabled:hover:bg-red-50 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed dark:disabled:hover:bg-red-500/10 transition-colors"
                          >
                            Deactivate
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Kitchen Drawer */}
      {drawerState.open && (
        <KitchenDrawer
          key={
            drawerState.mode === "edit"
              ? `edit-${drawerState.kitchen.id}`
              : "create"
          }
          mode={drawerState.mode}
          kitchen={drawerState.kitchen}
          saving={saving}
          error={drawerError}
          onClose={() => {
            if (!saving) {
              setDrawerState({ open: false });
              setDrawerError(null);
            }
          }}
          onSubmit={handleSaveKitchen}
        />
      )}

      {/* Deactivate Confirmation Modal */}
      {deactivateTarget !== null && (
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
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-kitchen-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-5"
          >
            <div>
              <h3
                id="deactivate-kitchen-title"
                className="font-black text-slate-900 dark:text-white text-lg"
              >
                Deactivate Kitchen?
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
                Deactivating{" "}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {deactivateTarget.name}
                </span>{" "}
                marks it inactive and stops order routing to this location. You
                can re-activate it later via Edit.
              </p>
            </div>

            {deactivateError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300"
              >
                <AlertCircle
                  className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{deactivateError}</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                disabled={deactivating}
                onClick={() => {
                  setDeactivateTarget(null);
                  setDeactivateError(null);
                }}
                className="flex-1 py-3 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deactivating}
                onClick={() => void handleConfirmDeactivate()}
                className="flex-1 py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-black text-sm rounded-xl shadow-lg shadow-red-600/20 dark:shadow-red-500/25 transition-all inline-flex items-center justify-center gap-2"
              >
                {deactivating && (
                  <Loader2
                    className="w-4 h-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>{deactivating ? "Deactivating…" : "Deactivate"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
