"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Clock, Loader2, Route, X } from "lucide-react";
import type {
  DeliveryFeeRule,
  DeliveryFeeRuleCreatePayload,
  DeliveryFeeRuleType,
  DeliveryFeeRuleUpdatePayload,
  Kitchen,
} from "@/lib/types";

export interface DeliveryFeeRuleDrawerProps {
  mode: "create" | "edit";
  rule: DeliveryFeeRule | null;
  kitchens: Kitchen[];
  /** Optional pre-selected kitchen scope when creating from a filtered view. */
  defaultKitchenId?: number | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (
    payload: DeliveryFeeRuleCreatePayload | DeliveryFeeRuleUpdatePayload,
    ruleId?: number
  ) => Promise<void>;
}

interface DeliveryFeeRuleFormState {
  name: string;
  ruleType: DeliveryFeeRuleType;
  priority: string;
  minDistanceKm: string;
  maxDistanceKm: string;
  amountMajor: string;
  currency: string;
  startTimeUtc: string;
  endTimeUtc: string;
  kitchenId: string; // "" represents Global (null)
  active: boolean;
}

const DEFAULT_PRIORITY_BY_TYPE: Record<DeliveryFeeRuleType, string> = {
  DISTANCE_BAND: "10",
  FREE_WINDOW: "100",
};

const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;

/**
 * Formats an ISO-8601 timestamp into the `YYYY-MM-DDTHH:mm` string expected by
 * `<input type="datetime-local">`, strictly in UTC so browser local offsets
 * never skew promotional windows.
 */
function isoToUtcDatetimeLocal(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate()
  )}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/**
 * Converts a `YYYY-MM-DDTHH:mm` (or `YYYY-MM-DDTHH:mm:ss[.sss]`) input value into a
 * canonical UTC ISO-8601 string (`YYYY-MM-DDTHH:mm:ssZ`), returning `null` if invalid.
 * Any value without an explicit timezone offset (`Z` or `±HH:MM`) is treated strictly as UTC.
 */
function utcDatetimeLocalToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed}:00Z`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)
      ? `${trimmed}Z`
      : trimmed;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Formats integer minor units (e.g. `50000`) into clean major currency units
 * for `<input type="number">` (e.g. `"500"` or `"500.50"`).
 */
function minorToMajorInput(amountMinor?: number | null): string {
  if (typeof amountMinor !== "number" || !Number.isFinite(amountMinor)) {
    return "";
  }
  const major = amountMinor / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

function buildInitialForm(
  mode: "create" | "edit",
  rule: DeliveryFeeRule | null,
  defaultKitchenId?: number | null
): DeliveryFeeRuleFormState {
  if (mode === "edit" && rule) {
    return {
      name: rule.name ?? "",
      ruleType: rule.ruleType ?? "DISTANCE_BAND",
      priority: Number.isFinite(rule.priority)
        ? String(rule.priority)
        : DEFAULT_PRIORITY_BY_TYPE[rule.ruleType ?? "DISTANCE_BAND"],
      minDistanceKm:
        typeof rule.minDistanceKm === "number" &&
        Number.isFinite(rule.minDistanceKm)
          ? String(rule.minDistanceKm)
          : "",
      maxDistanceKm:
        typeof rule.maxDistanceKm === "number" &&
        Number.isFinite(rule.maxDistanceKm)
          ? String(rule.maxDistanceKm)
          : "",
      amountMajor: minorToMajorInput(rule.amountMinor),
      currency: (rule.currency || "NGN").toUpperCase(),
      startTimeUtc: isoToUtcDatetimeLocal(rule.startTimeUtc),
      endTimeUtc: isoToUtcDatetimeLocal(rule.endTimeUtc),
      kitchenId:
        typeof rule.kitchenId === "number" && Number.isFinite(rule.kitchenId)
          ? String(rule.kitchenId)
          : "",
      active: Boolean(rule.active),
    };
  }

  return {
    name: "",
    ruleType: "DISTANCE_BAND",
    priority: DEFAULT_PRIORITY_BY_TYPE.DISTANCE_BAND,
    minDistanceKm: "0",
    maxDistanceKm: "3",
    amountMajor: "500",
    currency: "NGN",
    startTimeUtc: "",
    endTimeUtc: "",
    kitchenId:
      typeof defaultKitchenId === "number" && Number.isFinite(defaultKitchenId)
        ? String(defaultKitchenId)
        : "",
    active: true,
  };
}

export function DeliveryFeeRuleDrawer({
  mode,
  rule,
  kitchens,
  defaultKitchenId,
  saving,
  error,
  onClose,
  onSubmit,
}: DeliveryFeeRuleDrawerProps) {
  const [form, setForm] = useState<DeliveryFeeRuleFormState>(() =>
    buildInitialForm(mode, rule, defaultKitchenId)
  );
  const [priorityEdited, setPriorityEdited] = useState(mode === "edit");
  const [validationError, setValidationError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Move focus into the drawer on mount and restore focus to the trigger on unmount
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialogRef.current?.focus();
    return () => {
      previouslyFocused?.focus();
    };
  }, []);

  // Close drawer on Escape unless a save request is actively in flight
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [saving, onClose]);

  function updateField<K extends keyof DeliveryFeeRuleFormState>(
    key: K,
    value: DeliveryFeeRuleFormState[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (validationError) setValidationError(null);
  }

  function handleRuleTypeChange(nextType: DeliveryFeeRuleType) {
    setForm((prev) => ({
      ...prev,
      ruleType: nextType,
      // Auto-adjust default priority in create mode unless operator manually edited it
      priority:
        !priorityEdited && mode === "create"
          ? DEFAULT_PRIORITY_BY_TYPE[nextType]
          : prev.priority,
    }));
    if (validationError) setValidationError(null);
  }

  async function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || submittingRef.current) return;
    setValidationError(null);

    const name = form.name.trim();
    if (!name) {
      setValidationError("Rule name is required.");
      return;
    }

    const priorityRaw = form.priority.trim();
    const priority = priorityRaw ? Number(priorityRaw) : NaN;
    if (!priorityRaw || !Number.isInteger(priority) || priority < 0) {
      setValidationError("Priority must be a non-negative whole number.");
      return;
    }

    const currency = form.currency.trim().toUpperCase();
    if (!ISO_CURRENCY_REGEX.test(currency)) {
      setValidationError(
        "Currency must be a valid 3-letter ISO-4217 code (e.g. NGN, USD, GBP)."
      );
      return;
    }

    const kitchenIdRaw = form.kitchenId.trim();
    const kitchenId = kitchenIdRaw ? Number(kitchenIdRaw) : null;
    if (kitchenId !== null && (!Number.isInteger(kitchenId) || kitchenId <= 0)) {
      setValidationError("Selected kitchen scope is invalid.");
      return;
    }

    if (form.ruleType === "DISTANCE_BAND") {
      const minRaw = form.minDistanceKm.trim();
      const maxRaw = form.maxDistanceKm.trim();
      const amountRaw = form.amountMajor.trim();

      const minDistanceKm = minRaw ? Number(minRaw) : NaN;
      const maxDistanceKm = maxRaw ? Number(maxRaw) : NaN;
      const amountMajor = amountRaw ? Number(amountRaw) : NaN;

      if (!minRaw || !Number.isFinite(minDistanceKm) || minDistanceKm < 0) {
        setValidationError("Minimum distance must be a number of 0 km or greater.");
        return;
      }
      if (
        !maxRaw ||
        !Number.isFinite(maxDistanceKm) ||
        maxDistanceKm <= minDistanceKm
      ) {
        setValidationError(
          "Maximum distance must be strictly greater than minimum distance."
        );
        return;
      }
      if (!amountRaw || !Number.isFinite(amountMajor) || amountMajor < 0) {
        setValidationError("Delivery fee amount must be 0 or greater.");
        return;
      }

      // Convert major currency units cleanly to integer minor units (e.g. NGN × 100)
      const amountMinor = Math.round(amountMajor * 100);

      const payload: DeliveryFeeRuleCreatePayload | DeliveryFeeRuleUpdatePayload = {
        name,
        ruleType: "DISTANCE_BAND",
        priority,
        minDistanceKm,
        maxDistanceKm,
        amountMinor,
        currency,
        startTimeUtc: null,
        endTimeUtc: null,
        kitchenId,
        active: form.active,
      };

      submittingRef.current = true;
      try {
        await onSubmit(payload, mode === "edit" && rule ? rule.id : undefined);
      } finally {
        submittingRef.current = false;
      }
      return;
    }

    // FREE_WINDOW validation
    const startIso = utcDatetimeLocalToIso(form.startTimeUtc);
    const endIso = utcDatetimeLocalToIso(form.endTimeUtc);

    if (!startIso) {
      setValidationError("Start time (UTC) is required for a free delivery window.");
      return;
    }
    if (!endIso) {
      setValidationError("End time (UTC) is required for a free delivery window.");
      return;
    }
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      setValidationError("End time (UTC) must be strictly after start time (UTC).");
      return;
    }

    const payload: DeliveryFeeRuleCreatePayload | DeliveryFeeRuleUpdatePayload = {
      name,
      ruleType: "FREE_WINDOW",
      priority,
      minDistanceKm: null,
      maxDistanceKm: null,
      amountMinor: 0,
      currency,
      startTimeUtc: startIso,
      endTimeUtc: endIso,
      kitchenId,
      active: form.active,
    };

    submittingRef.current = true;
    try {
      await onSubmit(payload, mode === "edit" && rule ? rule.id : undefined);
    } finally {
      submittingRef.current = false;
    }
  }

  // Ensure an existing rule pointing at a kitchen not in the current list remains selectable
  const selectedKitchenMissing =
    form.kitchenId !== "" &&
    !kitchens.some((k) => String(k.id) === form.kitchenId);

  // Live minor-unit conversion preview for DISTANCE_BAND
  const previewMajor = form.amountMajor.trim() ? Number(form.amountMajor) : NaN;
  const previewMinor =
    Number.isFinite(previewMajor) && previewMajor >= 0
      ? Math.round(previewMajor * 100)
      : null;

  const displayError = validationError || error;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex justify-end"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fee-rule-drawer-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl h-full overflow-y-auto p-6 space-y-6 outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="fee-rule-drawer-title"
              className="font-black text-slate-900 dark:text-white text-lg"
            >
              {mode === "edit"
                ? "Edit Delivery Fee Rule"
                : "Add Delivery Fee Rule"}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Configure distance pricing tiers or promotional free-delivery windows.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close delivery fee rule drawer"
            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white disabled:opacity-40 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Inline Validation or RFC 7807 Server Error */}
        {displayError && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-4 py-3 text-xs text-red-800 dark:text-red-300"
          >
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span className="leading-relaxed">{displayError}</span>
          </div>
        )}

        <form onSubmit={handleFormSubmit} className="space-y-4" noValidate>
          {/* Rule Name */}
          <div>
            <label
              htmlFor="fee-rule-name"
              className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
            >
              Rule Name *
            </label>
            <input
              id="fee-rule-name"
              type="text"
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              placeholder={
                form.ruleType === "DISTANCE_BAND"
                  ? "e.g. Abuja Wuse Tier 1 (0–3 km)"
                  : "e.g. Sunday Lunch Free Delivery"
              }
              required
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
            />
          </div>

          {/* Rule Type & Kitchen Scope */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="fee-rule-type"
                className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
              >
                Rule Type *
              </label>
              <select
                id="fee-rule-type"
                value={form.ruleType}
                onChange={(e) =>
                  handleRuleTypeChange(e.target.value as DeliveryFeeRuleType)
                }
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 outline-none"
              >
                <option value="DISTANCE_BAND">Distance Band</option>
                <option value="FREE_WINDOW">Free Delivery Window</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="fee-rule-kitchen"
                className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
              >
                Kitchen Scope
              </label>
              <select
                id="fee-rule-kitchen"
                value={form.kitchenId}
                onChange={(e) => updateField("kitchenId", e.target.value)}
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 outline-none"
              >
                <option value="">All Kitchens (Global)</option>
                {kitchens.map((k) => (
                  <option key={k.id} value={String(k.id)}>
                    {k.name}
                    {k.code ? ` (${k.code})` : ""}
                    {!k.active ? " [Inactive]" : ""}
                  </option>
                ))}
                {selectedKitchenMissing && (
                  <option value={form.kitchenId}>
                    Kitchen #{form.kitchenId}
                  </option>
                )}
              </select>
            </div>
          </div>

          {/* Priority & Currency */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="fee-rule-priority"
                className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
              >
                Priority *
              </label>
              <input
                id="fee-rule-priority"
                type="number"
                step="1"
                min="0"
                value={form.priority}
                onChange={(e) => {
                  setPriorityEdited(true);
                  updateField("priority", e.target.value);
                }}
                required
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 outline-none font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Higher integer takes precedence.
              </p>
            </div>

            <div>
              <label
                htmlFor="fee-rule-currency"
                className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
              >
                Currency (ISO-4217) *
              </label>
              <input
                id="fee-rule-currency"
                type="text"
                maxLength={3}
                value={form.currency}
                onChange={(e) =>
                  updateField("currency", e.target.value.toUpperCase())
                }
                placeholder="NGN"
                required
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none font-mono uppercase"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                3-letter code (e.g. NGN, GBP, USD).
              </p>
            </div>
          </div>

          {/* Strategy-Specific Fields */}
          {form.ruleType === "DISTANCE_BAND" ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-400">
                <Route className="w-4 h-4" aria-hidden="true" />
                <span>Distance Band Configuration</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="fee-rule-min-km"
                    className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
                  >
                    Min Distance (km) *
                  </label>
                  <input
                    id="fee-rule-min-km"
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.minDistanceKm}
                    onChange={(e) => updateField("minDistanceKm", e.target.value)}
                    placeholder="0.0"
                    required
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none font-mono"
                  />
                </div>
                <div>
                  <label
                    htmlFor="fee-rule-max-km"
                    className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
                  >
                    Max Distance (km) *
                  </label>
                  <input
                    id="fee-rule-max-km"
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={form.maxDistanceKm}
                    onChange={(e) => updateField("maxDistanceKm", e.target.value)}
                    placeholder="3.0"
                    required
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none font-mono"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="fee-rule-amount-major"
                  className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
                >
                  Delivery Fee ({form.currency.trim().toUpperCase() || "NGN"}) *
                </label>
                <input
                  id="fee-rule-amount-major"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.amountMajor}
                  onChange={(e) => updateField("amountMajor", e.target.value)}
                  placeholder="500"
                  required
                  className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none font-mono"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Enter major units (e.g. <span className="font-mono">500</span>{" "}
                  for ₦500.00).
                  {previewMinor !== null && (
                    <>
                      {" "}
                      Submits as{" "}
                      <span className="font-mono text-slate-800 dark:text-slate-300">
                        {previewMinor.toLocaleString()}
                      </span>{" "}
                      minor units.
                    </>
                  )}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                <Clock className="w-4 h-4" aria-hidden="true" />
                <span>Promotional Free Delivery Window (UTC)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="fee-rule-start-utc"
                    className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
                  >
                    Start Time (UTC) *
                  </label>
                  <input
                    id="fee-rule-start-utc"
                    type="datetime-local"
                    value={form.startTimeUtc}
                    onChange={(e) => updateField("startTimeUtc", e.target.value)}
                    required
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 outline-none font-mono"
                  />
                </div>
                <div>
                  <label
                    htmlFor="fee-rule-end-utc"
                    className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wider font-semibold block mb-1.5"
                  >
                    End Time (UTC) *
                  </label>
                  <input
                    id="fee-rule-end-utc"
                    type="datetime-local"
                    value={form.endTimeUtc}
                    onChange={(e) => updateField("endTimeUtc", e.target.value)}
                    required
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 outline-none font-mono"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Timestamps are submitted in UTC (<span className="font-mono">Z</span>).
                During this window, matching orders receive free delivery (
                <span className="font-mono">amountMinor = 0</span>).
              </p>
            </div>
          )}

          {/* Active Toggle */}
          <label
            htmlFor="fee-rule-active"
            className="flex items-start gap-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-4 py-3 cursor-pointer"
          >
            <input
              id="fee-rule-active"
              type="checkbox"
              checked={form.active}
              onChange={(e) => updateField("active", e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-amber-500 rounded"
            />
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-slate-200 block">
                Rule Active
              </span>
              <span className="text-[11px] text-slate-600 dark:text-slate-500">
                When enabled, this rule participates in live delivery fee quotes.
              </span>
            </div>
          </label>

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="flex-1 py-3 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all inline-flex items-center justify-center gap-2"
            >
              {saving && (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              )}
              <span>
                {saving
                  ? "Saving…"
                  : mode === "edit"
                    ? "Save Changes"
                    : "Create Rule"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
