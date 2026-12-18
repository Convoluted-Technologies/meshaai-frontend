"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Route,
  X,
  XCircle,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type {
  DeliveryFeeRule,
  DeliveryFeeRuleCreatePayload,
  DeliveryFeeRuleType,
  DeliveryFeeRuleUpdatePayload,
  Kitchen,
  RFCViolation,
} from "@/lib/types";
import { DeliveryFeeRuleDrawer } from "@/components/admin/DeliveryFeeRuleDrawer";

export interface DeliveryFeeRulesSectionProps {
  kitchens: Kitchen[];
}

type DrawerState =
  | { open: false }
  | { open: true; mode: "create"; rule: null }
  | { open: true; mode: "edit"; rule: DeliveryFeeRule };

type RuleTypeFilter = "ALL" | DeliveryFeeRuleType;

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

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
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

/**
 * Formats minor currency units (e.g., `50000` NGN → `₦500` or `₦500.50`).
 */
function formatMinorCurrency(
  amountMinor: number | null | undefined,
  currency: string
): string {
  const safeMinor =
    typeof amountMinor === "number" && Number.isFinite(amountMinor)
      ? amountMinor
      : 0;
  const major = safeMinor / 100;
  const code = (currency || "NGN").toUpperCase();
  const hasFraction = safeMinor % 100 !== 0;

  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: code,
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${code} ${major.toLocaleString(undefined, {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    })}`;
  }
}

/**
 * Formats a `FREE_WINDOW` UTC interval concisely in UTC.
 */
function formatUtcWindow(
  startTimeUtc?: string | null,
  endTimeUtc?: string | null
): string {
  if (!startTimeUtc || !endTimeUtc) return "—";
  const start = new Date(startTimeUtc);
  const end = new Date(endTimeUtc);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startTimeUtc} – ${endTimeUtc}`;
  }

  const sameUtcDay =
    start.getUTCFullYear() === end.getUTCFullYear() &&
    start.getUTCMonth() === end.getUTCMonth() &&
    start.getUTCDate() === end.getUTCDate();

  const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const timeOnlyFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (sameUtcDay) {
    return `${dateTimeFmt.format(start)} – ${timeOnlyFmt.format(end)} UTC`;
  }
  return `${dateTimeFmt.format(start)} – ${dateTimeFmt.format(end)} UTC`;
}

function extractReturnedRule(data: unknown): DeliveryFeeRule | null {
  if (!isRecord(data)) return null;
  if (isRecord(data.rule) && "id" in data.rule) {
    return data.rule as unknown as DeliveryFeeRule;
  }
  if ("id" in data && "ruleType" in data) {
    return data as unknown as DeliveryFeeRule;
  }
  return null;
}

export function DeliveryFeeRulesSection({
  kitchens,
}: DeliveryFeeRulesSectionProps) {
  const [rules, setRules] = useState<DeliveryFeeRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [kitchenFilter, setKitchenFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<RuleTypeFilter>("ALL");

  const [drawerState, setDrawerState] = useState<DrawerState>({ open: false });
  const [saving, setSaving] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [togglingIds, setTogglingIds] = useState<Set<number>>(() => new Set());
  const inFlightToggleIdsRef = useRef<Set<number>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  const [deactivateTarget, setDeactivateTarget] =
    useState<DeliveryFeeRule | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const deactivateDialogRef = useRef<HTMLDivElement>(null);

  const fetchRules = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await adminFetch("/api/admin/delivery-fee-rules", { signal });
      const data: unknown = await res.json().catch(() => ({}));
      if (signal?.aborted) return;

      if (!res.ok) {
        setLoadError(
          formatApiError(data, "Failed to load delivery fee rules.")
        );
        return;
      }

      setLoadError(null);
      const list =
        isRecord(data) && Array.isArray(data.rules)
          ? (data.rules as DeliveryFeeRule[])
          : Array.isArray(data)
            ? (data as DeliveryFeeRule[])
            : [];
      setRules(list);
    } catch (err: unknown) {
      if (signal?.aborted || isAbortError(err)) return;
      setLoadError("Network error while loading delivery fee rules.");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  // Load rules on mount (deferred via queueMicrotask for React 19 StrictMode hygiene)
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void fetchRules(controller.signal);
      }
    });
    return () => controller.abort();
  }, [fetchRules]);

  // Focus deactivation confirmation modal on open and restore focus to trigger on close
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

  // Allow dismissing deactivation confirmation modal with Escape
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

  const kitchenById = useMemo(() => {
    const map = new Map<number, Kitchen>();
    for (const k of kitchens) {
      const numericId = Number(k.id);
      if (Number.isFinite(numericId)) {
        map.set(numericId, k);
      }
    }
    return map;
  }, [kitchens]);

  const filteredRules = useMemo(() => {
    return rules
      .filter((rule) => {
        if (typeFilter !== "ALL" && rule.ruleType !== typeFilter) {
          return false;
        }
        if (kitchenFilter === "ALL") return true;
        if (kitchenFilter === "GLOBAL") {
          return rule.kitchenId === null || rule.kitchenId === undefined;
        }
        return String(rule.kitchenId ?? "") === kitchenFilter;
      })
      .sort((a, b) => {
        // Higher priority wins per backend evaluation contract
        if (b.priority !== a.priority) return b.priority - a.priority;
        if (a.active !== b.active) return a.active ? -1 : 1;
        const aMin = a.minDistanceKm ?? Number.POSITIVE_INFINITY;
        const bMin = b.minDistanceKm ?? Number.POSITIVE_INFINITY;
        if (aMin !== bMin) return aMin - bMin;
        return a.id - b.id;
      });
  }, [rules, kitchenFilter, typeFilter]);

  const activeCount = rules.filter((r) => r.active).length;
  const globalCount = rules.filter(
    (r) => r.kitchenId === null || r.kitchenId === undefined
  ).length;
  const bannerError = actionError || loadError;

  // Pre-fill kitchen scope when creating while filtered to a specific kitchen
  const defaultCreateKitchenId =
    kitchenFilter !== "ALL" && kitchenFilter !== "GLOBAL"
      ? Number(kitchenFilter)
      : null;

  async function handleSaveRule(
    payload: DeliveryFeeRuleCreatePayload | DeliveryFeeRuleUpdatePayload,
    ruleId?: number
  ) {
    setSaving(true);
    setDrawerError(null);
    const isEdit = ruleId !== undefined;

    try {
      const res = await adminFetch(
        isEdit
          ? `/api/admin/delivery-fee-rules/${encodeURIComponent(String(ruleId))}`
          : "/api/admin/delivery-fee-rules",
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
            isEdit
              ? "Failed to update delivery fee rule."
              : "Failed to create delivery fee rule."
          )
        );
        return;
      }

      await fetchRules();
      setDrawerState({ open: false });
      setDrawerError(null);
    } catch {
      setDrawerError(
        "Network error while saving delivery fee rule. Please try again."
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * Toggles rule active state via
   * `PATCH /api/admin/delivery-fee-rules/{id}?active={!rule.active}` →
   * `PUT /api/v1/admin/delivery-fee-rules/{id}/active?active={!rule.active}`.
   */
  async function handleToggleActive(rule: DeliveryFeeRule) {
    if (inFlightToggleIdsRef.current.has(rule.id)) return;

    const nextActive = !rule.active;
    inFlightToggleIdsRef.current.add(rule.id);
    setTogglingIds((prev) => {
      const next = new Set(prev);
      next.add(rule.id);
      return next;
    });
    setActionError(null);

    try {
      const res = await adminFetch(
        `/api/admin/delivery-fee-rules/${encodeURIComponent(
          String(rule.id)
        )}?active=${nextActive}`,
        {
          method: "PATCH",
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(
          formatApiError(
            data,
            nextActive
              ? "Failed to activate delivery fee rule."
              : "Failed to disable delivery fee rule."
          )
        );
        return;
      }

      const updated = extractReturnedRule(data);
      if (updated) {
        setRules((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      } else {
        await fetchRules();
      }
    } catch {
      setActionError(
        "Network error while updating rule status. Please try again."
      );
    } finally {
      inFlightToggleIdsRef.current.delete(rule.id);
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(rule.id);
        return next;
      });
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget) return;

    setDeactivating(true);
    setDeactivateError(null);

    try {
      const res = await adminFetch(
        `/api/admin/delivery-fee-rules/${encodeURIComponent(
          String(deactivateTarget.id)
        )}`,
        {
          method: "DELETE",
        }
      );

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeactivateError(
          formatApiError(data, "Failed to deactivate delivery fee rule.")
        );
        return;
      }

      const updated = extractReturnedRule(data);
      if (updated) {
        setRules((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      } else {
        await fetchRules();
      }

      setDeactivateTarget(null);
      setDeactivateError(null);
    } catch {
      setDeactivateError(
        "Network error while deactivating delivery fee rule. Please try again."
      );
    } finally {
      setDeactivating(false);
    }
  }

  return (
    <section
      aria-labelledby="delivery-fee-rules-heading"
      className="space-y-5 pt-8 border-t border-slate-200 dark:border-slate-800/80"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2
            id="delivery-fee-rules-heading"
            className="text-xl font-black text-slate-900 dark:text-white"
          >
            Delivery Fee Rules
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {rules.length} rule{rules.length !== 1 ? "s" : ""} configured ·{" "}
            {activeCount} active · {globalCount} global
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              void fetchRules();
            }}
            disabled={loading}
            aria-label="Refresh delivery fee rules"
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
              setDrawerState({ open: true, mode: "create", rule: null });
            }}
            className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-xl transition-colors inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Fee Rule</span>
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor="fee-rules-kitchen-filter"
              className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 block mb-1"
            >
              Kitchen Scope
            </label>
            <select
              id="fee-rules-kitchen-filter"
              value={kitchenFilter}
              onChange={(e) => setKitchenFilter(e.target.value)}
              className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2 text-slate-900 dark:text-slate-200 outline-none"
            >
              <option value="ALL">All Scopes ({rules.length})</option>
              <option value="GLOBAL">
                Global — All Kitchens ({globalCount})
              </option>
              {kitchens.map((k) => {
                const count = rules.filter(
                  (r) => String(r.kitchenId ?? "") === String(k.id)
                ).length;
                return (
                  <option key={k.id} value={String(k.id)}>
                    {k.name}
                    {k.code ? ` (${k.code})` : ""} ({count})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "ALL", label: "All Types" },
                { id: "DISTANCE_BAND", label: "Distance Band" },
                { id: "FREE_WINDOW", label: "Free Window" },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={typeFilter === id}
                onClick={() => setTypeFilter(id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors ${
                  typeFilter === id
                    ? "bg-amber-500 text-slate-950"
                    : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          Sorted by evaluation priority (highest integer wins).
        </p>
      </div>

      {/* Inline RFC 7807 / Action Error Banner */}
      {bannerError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-start justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-4 py-3 text-xs text-red-800 dark:text-red-300"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span className="leading-relaxed">{bannerError}</span>
          </div>
          {actionError ? (
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss delivery fee rule error"
              className="text-red-700 hover:text-red-900 dark:text-red-300 dark:hover:text-white p-0.5 rounded transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void fetchRules()}
              className="px-3 py-1 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-200 font-bold transition-colors shrink-0"
            >
              Retry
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
                <th className="px-4 py-3 font-semibold">Rule</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold">Kitchen Scope</th>
                <th className="px-4 py-3 font-semibold">Band / Window (UTC)</th>
                <th className="px-4 py-3 font-semibold">Fee</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {loading && rules.length === 0 ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="px-4 py-3.5" colSpan={7}>
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : filteredRules.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-slate-500 italic"
                  >
                    {loadError
                      ? "Unable to load delivery fee rules. Check your session or click Retry."
                      : rules.length === 0
                        ? "No delivery fee rules configured yet. Click Add Fee Rule to create one."
                        : "No delivery fee rules match the selected kitchen or rule type filter."}
                  </td>
                </tr>
              ) : (
                filteredRules.map((rule) => {
                  const isToggling = togglingIds.has(rule.id);
                  const scopedKitchen =
                    rule.kitchenId !== null && rule.kitchenId !== undefined
                      ? kitchenById.get(rule.kitchenId)
                      : undefined;
                  const isDistanceBand = rule.ruleType === "DISTANCE_BAND";

                  return (
                    <tr
                      key={rule.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                        !rule.active ? "opacity-70" : ""
                      }`}
                    >
                      {/* Rule Name + Priority */}
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {rule.name}
                        </div>
                        <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 dark:bg-slate-800 dark:border-slate-700 dark:text-amber-300 font-bold">
                            P{rule.priority}
                          </span>
                          <span>#{rule.id}</span>
                        </div>
                      </td>

                      {/* Rule Type */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isDistanceBand ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full border bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/30">
                            <Route className="w-3 h-3" aria-hidden="true" />
                            <span>DISTANCE BAND</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full border bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            <span>FREE WINDOW</span>
                          </span>
                        )}
                      </td>

                      {/* Kitchen Scope */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {rule.kitchenId === null ||
                        rule.kitchenId === undefined ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-violet-50 text-violet-800 border border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30">
                            <Globe className="w-3 h-3" aria-hidden="true" />
                            <span>All Kitchens</span>
                          </span>
                        ) : scopedKitchen ? (
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {scopedKitchen.name}
                            </div>
                            {scopedKitchen.code && (
                              <div className="text-[10px] font-mono text-slate-500">
                                {scopedKitchen.code}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            Kitchen #{rule.kitchenId}
                          </span>
                        )}
                      </td>

                      {/* Distance Band or Promotional UTC Window */}
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap font-mono text-[11px]">
                        {isDistanceBand ? (
                          <span>
                            {rule.minDistanceKm ?? 0} –{" "}
                            {rule.maxDistanceKm ?? "—"} km
                          </span>
                        ) : (
                          <span>
                            {formatUtcWindow(
                              rule.startTimeUtc,
                              rule.endTimeUtc
                            )}
                          </span>
                        )}
                      </td>

                      {/* Fee Amount */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!isDistanceBand || (rule.amountMinor ?? 0) === 0 ? (
                          <span className="font-bold text-emerald-700 dark:text-emerald-400">
                            Free ({formatMinorCurrency(0, rule.currency)})
                          </span>
                        ) : (
                          <span className="font-bold text-slate-900 dark:text-white">
                            {formatMinorCurrency(
                              rule.amountMinor,
                              rule.currency
                            )}
                          </span>
                        )}
                      </td>

                      {/* Active Toggle */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(rule)}
                          disabled={isToggling}
                          aria-label={
                            rule.active
                              ? `Disable delivery fee rule ${rule.name}`
                              : `Activate delivery fee rule ${rule.name}`
                          }
                          title={
                            rule.active
                              ? "Click to disable this rule"
                              : "Click to activate this rule"
                          }
                          className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            rule.active
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/35 dark:hover:bg-emerald-500/25"
                              : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                          }`}
                        >
                          {isToggling ? (
                            <Loader2
                              className="w-3 h-3 animate-spin"
                              aria-hidden="true"
                            />
                          ) : rule.active ? (
                            <CheckCircle2
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <XCircle className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{rule.active ? "Active" : "Inactive"}</span>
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
                                rule,
                              });
                            }}
                            className="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25 dark:hover:bg-blue-500/20 transition-colors"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={!rule.active}
                            title={
                              rule.active
                                ? "Deactivate this delivery fee rule"
                                : "Rule is already inactive — toggle Active to re-enable"
                            }
                            onClick={() => {
                              setDeactivateError(null);
                              setDeactivateTarget(rule);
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

      {/* Add / Edit Fee Rule Drawer */}
      {drawerState.open && (
        <DeliveryFeeRuleDrawer
          key={
            drawerState.mode === "edit"
              ? `edit-rule-${drawerState.rule.id}`
              : `create-rule-${kitchenFilter}`
          }
          mode={drawerState.mode}
          rule={drawerState.rule}
          kitchens={kitchens}
          defaultKitchenId={defaultCreateKitchenId}
          saving={saving}
          error={drawerError}
          onClose={() => {
            if (!saving) {
              setDrawerState({ open: false });
              setDrawerError(null);
            }
          }}
          onSubmit={handleSaveRule}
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
            ref={deactivateDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-fee-rule-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-5 outline-none"
          >
            <div>
              <h3
                id="deactivate-fee-rule-title"
                className="font-black text-slate-900 dark:text-white text-lg"
              >
                Deactivate Fee Rule?
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
                Deactivating{" "}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {deactivateTarget.name}
                </span>{" "}
                removes it from live delivery fee calculations. You can
                re-activate it later at any time.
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
    </section>
  );
}
