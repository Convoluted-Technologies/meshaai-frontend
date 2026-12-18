"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type { AdminExchangeRate } from "@/lib/types";

const QUICK_CURRENCIES: ReadonlyArray<{ code: string; name: string }> = [
  { code: "USD", name: "US Dollar" },
  { code: "GBP", name: "British Pound" },
  { code: "EUR", name: "Euro" },
  { code: "CAD", name: "Canadian Dollar" },
  { code: "GHS", name: "Ghanaian Cedi" },
  { code: "KES", name: "Kenyan Shilling" },
] as const;

const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;
const DECIMAL_RATE_REGEX = /^\d{1,11}(\.\d{1,8})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function parseRateRecord(raw: unknown): AdminExchangeRate | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "number" ? raw.id : Number(raw.id);
  const baseCurrency =
    typeof raw.baseCurrency === "string" ? raw.baseCurrency.toUpperCase() : "";
  const quoteCurrency =
    typeof raw.quoteCurrency === "string"
      ? raw.quoteCurrency.toUpperCase()
      : "";
  const rate = typeof raw.rate === "number" ? raw.rate : Number(raw.rate);
  if (
    !Number.isFinite(id) ||
    !baseCurrency ||
    !quoteCurrency ||
    !Number.isFinite(rate)
  ) {
    return null;
  }
  return {
    id,
    baseCurrency,
    quoteCurrency,
    rate,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : "SYSTEM",
  };
}

function formatMultiplier(rate: number): string {
  if (!Number.isFinite(rate)) return "—";
  return rate.toFixed(8);
}

function formatInverseNgn(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "—";
  const inverse = 1 / rate;
  return `₦${inverse.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatThousandPreview(rate: number, quoteCurrency: string): string {
  if (!Number.isFinite(rate) || rate <= 0) return "—";
  const amount = 1000 * rate;
  return `${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${quoteCurrency}`;
}

function formatTimestamp(iso: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function validateRateInput(raw: string): { value: number | null; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, error: "Enter an exchange rate multiplier." };
  }
  if (!DECIMAL_RATE_REGEX.test(trimmed)) {
    return {
      value: null,
      error: "Use a positive decimal with up to 8 decimal places (e.g. 0.00065000).",
    };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { value: null, error: "Rate must be strictly greater than zero." };
  }
  return { value: num, error: "" };
}

/**
 * Super Admin Exchange Rates management panel (`components/admin/ExchangeRatesSection.tsx`).
 * Backed by `GET /api/admin/exchange-rates` and `PUT /api/admin/exchange-rates/[currency]`.
 * Supports inline rate updates, adding new ISO-4217 currencies, and live NGN-to-quote previews.
 */
export function ExchangeRatesSection() {
  const [rates, setRates] = useState<AdminExchangeRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Add / upsert form state
  const [formCurrency, setFormCurrency] = useState("USD");
  const [formRate, setFormRate] = useState("");
  const [formNgnPerUnit, setFormNgnPerUnit] = useState("");
  const [formSaving, setFormSaving] = useState(false);

  // Inline table row edit state
  const [editingCurrency, setEditingCurrency] = useState<string | null>(null);
  const [editRateInput, setEditRateInput] = useState("");
  const [editNgnPerUnitInput, setEditNgnPerUnitInput] = useState("");
  const [rowSavingCurrency, setRowSavingCurrency] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const fetchRates = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setLoading(true);
    setError(null);

    try {
      const res = await adminFetch("/api/admin/exchange-rates", {
        method: "GET",
        signal: controller.signal,
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (seq !== seqRef.current) return;

      if (!res.ok) {
        setError(
          resolveErrorMessage(
            isRecord(data) ? data : null,
            "Unable to load exchange rates."
          )
        );
        return;
      }

      const rawList = Array.isArray(data)
        ? data
        : isRecord(data) && Array.isArray(data.rates)
          ? data.rates
          : [];

      const parsed = rawList
        .map(parseRateRecord)
        .filter((r): r is AdminExchangeRate => r !== null)
        .sort((a, b) => {
          if (a.quoteCurrency === a.baseCurrency) return -1;
          if (b.quoteCurrency === b.baseCurrency) return 1;
          return a.quoteCurrency.localeCompare(b.quoteCurrency);
        });

      setRates(parsed);
    } catch (err: unknown) {
      if (isAbortError(err) || seq !== seqRef.current) return;
      setError("Network error while loading exchange rates.");
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchRates();
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchRates]);

  function handleFormRateChange(val: string) {
    setFormRate(val);
    setActionError(null);
    const num = Number(val.trim());
    if (Number.isFinite(num) && num > 0) {
      setFormNgnPerUnit((1 / num).toFixed(2));
    } else {
      setFormNgnPerUnit("");
    }
  }

  function handleFormNgnPerUnitChange(val: string) {
    setFormNgnPerUnit(val);
    setActionError(null);
    const num = Number(val.trim());
    if (Number.isFinite(num) && num > 0) {
      const computed = 1 / num;
      // Clamp to 8 decimal places matching backend DECIMAL(19,8)
      setFormRate(computed.toFixed(8));
    } else {
      setFormRate("");
    }
  }

  function handleSelectQuickCurrency(code: string) {
    setFormCurrency(code);
    setActionError(null);
    const existing = rates.find((r) => r.quoteCurrency === code);
    if (existing) {
      setFormRate(existing.rate.toFixed(8));
      setFormNgnPerUnit(
        existing.rate > 0 ? (1 / existing.rate).toFixed(2) : ""
      );
    } else {
      setFormRate("");
      setFormNgnPerUnit("");
    }
  }

  function startInlineEdit(row: AdminExchangeRate) {
    setEditingCurrency(row.quoteCurrency);
    setEditRateInput(row.rate.toFixed(8));
    setEditNgnPerUnitInput(row.rate > 0 ? (1 / row.rate).toFixed(2) : "");
    setActionError(null);
    setSuccessMsg(null);
  }

  function cancelInlineEdit() {
    setEditingCurrency(null);
    setEditRateInput("");
    setEditNgnPerUnitInput("");
  }

  function handleEditRateChange(val: string) {
    setEditRateInput(val);
    const num = Number(val.trim());
    if (Number.isFinite(num) && num > 0) {
      setEditNgnPerUnitInput((1 / num).toFixed(2));
    } else {
      setEditNgnPerUnitInput("");
    }
  }

  function handleEditNgnPerUnitChange(val: string) {
    setEditNgnPerUnitInput(val);
    const num = Number(val.trim());
    if (Number.isFinite(num) && num > 0) {
      setEditRateInput((1 / num).toFixed(8));
    } else {
      setEditRateInput("");
    }
  }

  async function saveExchangeRate(
    currencyCode: string,
    rawRate: string,
    source: "form" | "row"
  ) {
    const normalized = currencyCode.trim().toUpperCase();
    if (!ISO_CURRENCY_REGEX.test(normalized)) {
      setActionError("Currency must be a valid 3-letter ISO-4217 code (e.g. USD).");
      return;
    }

    const { value: rateNum, error: rateErr } = validateRateInput(rawRate);
    if (rateErr || rateNum === null) {
      setActionError(rateErr);
      return;
    }

    setActionError(null);
    setSuccessMsg(null);
    if (source === "form") {
      setFormSaving(true);
    } else {
      setRowSavingCurrency(normalized);
    }

    try {
      const res = await adminFetch(
        `/api/admin/exchange-rates/${encodeURIComponent(normalized)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rate: rateNum }),
        }
      );
      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        setActionError(
          resolveErrorMessage(
            isRecord(data) ? data : null,
            `Unable to update exchange rate for ${normalized}.`
          )
        );
        return;
      }

      const rawUpdated =
        isRecord(data) && isRecord(data.exchangeRate)
          ? data.exchangeRate
          : data;
      const parsedUpdated = parseRateRecord(rawUpdated);

      if (parsedUpdated) {
        setRates((prev) => {
          const exists = prev.some(
            (r) => r.quoteCurrency === parsedUpdated.quoteCurrency
          );
          const next = exists
            ? prev.map((r) =>
                r.quoteCurrency === parsedUpdated.quoteCurrency
                  ? parsedUpdated
                  : r
              )
            : [...prev, parsedUpdated];
          return next.sort((a, b) => {
            if (a.quoteCurrency === a.baseCurrency) return -1;
            if (b.quoteCurrency === b.baseCurrency) return 1;
            return a.quoteCurrency.localeCompare(b.quoteCurrency);
          });
        });
      } else {
        void fetchRates();
      }

      setSuccessMsg(
        `Saved ${normalized} rate (${formatMultiplier(rateNum)} · 1 ${normalized} ≈ ${formatInverseNgn(rateNum)}). Storefront pricing cache refreshed.`
      );
      if (source === "row") {
        cancelInlineEdit();
      } else {
        setFormRate("");
        setFormNgnPerUnit("");
      }
    } catch {
      setActionError(`Network error while saving ${normalized} exchange rate.`);
    } finally {
      if (source === "form") {
        setFormSaving(false);
      } else {
        setRowSavingCurrency(null);
      }
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void saveExchangeRate(formCurrency, formRate, "form");
  }

  const parsedFormRate = Number(formRate.trim());
  const normalizedFormCurrency = formCurrency.trim().toUpperCase();
  const hasValidFormPreview =
    ISO_CURRENCY_REGEX.test(normalizedFormCurrency) &&
    Number.isFinite(parsedFormRate) &&
    parsedFormRate > 0;

  return (
    <div className="space-y-5">
      {/* Feedback banners */}
      {successMsg && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/35 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2
              className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-950 dark:text-emerald-300 dark:hover:text-white font-bold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-4 py-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0"
              aria-hidden="true"
            />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-700 hover:text-red-950 dark:text-red-300 dark:hover:text-white font-bold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Add / Update Currency Rate Card */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ArrowLeftRight
                className="w-4 h-4 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <span>Set or Update Exchange Rate</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Rates convert base NGN prices to storefront currencies (1 NGN = rate × quote). Saving immediately evicts the backend pricing cache.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchRates()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-bold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 self-start sm:self-auto transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Quick-select storefront currencies */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 mr-1">
            Quick select:
          </span>
          {QUICK_CURRENCIES.map((c) => {
            const selected = normalizedFormCurrency === c.code;
            return (
              <button
                key={c.code}
                type="button"
                onClick={() => handleSelectQuickCurrency(c.code)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                  selected
                    ? "bg-amber-500 text-slate-950 border-amber-500"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100 dark:bg-slate-950 dark:text-slate-300 dark:border-slate-800 dark:hover:border-slate-600 dark:hover:bg-slate-900"
                }`}
              >
                {c.code}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <div className="space-y-1">
            <label
              htmlFor="fx-currency-code"
              className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 block"
            >
              Quote Currency (ISO-4217) *
            </label>
            <input
              id="fx-currency-code"
              type="text"
              required
              maxLength={3}
              placeholder="USD"
              value={formCurrency}
              onChange={(e) => {
                setFormCurrency(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase());
                setActionError(null);
              }}
              className="w-full rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="fx-ngn-per-unit"
              className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 block"
            >
              Helper: ₦ per 1 {normalizedFormCurrency || "Unit"}
            </label>
            <input
              id="fx-ngn-per-unit"
              type="number"
              step="any"
              min="0"
              placeholder="e.g. 1550"
              value={formNgnPerUnit}
              onChange={(e) => handleFormNgnPerUnitChange(e.target.value)}
              className="w-full rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="fx-rate-multiplier"
              className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 block"
            >
              Rate Multiplier (1 NGN =) *
            </label>
            <input
              id="fx-rate-multiplier"
              type="text"
              inputMode="decimal"
              required
              placeholder="e.g. 0.00065000"
              value={formRate}
              onChange={(e) => handleFormRateChange(e.target.value)}
              className="w-full rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={formSaving}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs px-4 py-3 transition-colors"
          >
            {formSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{formSaving ? "Saving…" : "Save Rate"}</span>
          </button>
        </form>

        {hasValidFormPreview && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-x-6 gap-y-1">
            <span>
              Preview:{" "}
              <strong className="text-amber-700 dark:text-amber-400 font-mono">
                1 {normalizedFormCurrency} ≈ {formatInverseNgn(parsedFormRate)}
              </strong>
            </span>
            <span>
              ₦1,000 meal ≈{" "}
              <strong className="text-slate-900 dark:text-white font-mono">
                {formatThousandPreview(parsedFormRate, normalizedFormCurrency)}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* Exchange Rates Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {error ? (
          <div className="p-8 text-center space-y-3">
            <AlertCircle
              className="w-7 h-7 text-red-600 dark:text-red-400 mx-auto"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-red-800 dark:text-red-200">{error}</p>
            <button
              type="button"
              onClick={() => void fetchRates()}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
            >
              Try Again
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3 font-semibold">Pair</th>
                  <th className="px-4 py-3 font-semibold">
                    Rate (1 NGN = …)
                  </th>
                  <th className="px-4 py-3 font-semibold">1 Unit in NGN</th>
                  <th className="px-4 py-3 font-semibold">₦1,000 Preview</th>
                  <th className="px-4 py-3 font-semibold">Updated By</th>
                  <th className="px-4 py-3 font-semibold">Last Updated</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                {loading && rates.length === 0 ? (
                  [1, 2, 3, 4].map((idx) => (
                    <tr key={idx}>
                      <td colSpan={7} className="px-4 py-4">
                        <div className="h-5 rounded bg-slate-200 dark:bg-slate-800/70 animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : rates.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-10 text-center text-slate-500 italic"
                    >
                      No exchange rates configured yet. Add one above to enable multi-currency pricing.
                    </td>
                  </tr>
                ) : (
                  rates.map((row) => {
                    const isBase = row.quoteCurrency === row.baseCurrency;
                    const isEditing = editingCurrency === row.quoteCurrency;
                    const isSavingRow = rowSavingCurrency === row.quoteCurrency;
                    const previewEditNum = Number(editRateInput.trim());

                    return (
                      <tr
                        key={row.id || `${row.baseCurrency}-${row.quoteCurrency}`}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {row.baseCurrency} → {row.quoteCurrency}
                            </span>
                            {isBase && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                                Base
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono text-amber-700 dark:text-amber-400 font-bold">
                          {isEditing ? (
                            <div className="flex flex-col gap-1.5 min-w-[190px]">
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Rate multiplier for ${row.quoteCurrency}`}
                                value={editRateInput}
                                onChange={(e) =>
                                  handleEditRateChange(e.target.value)
                                }
                                disabled={isSavingRow}
                                className="w-full rounded-lg bg-white dark:bg-slate-950 border border-amber-500/80 dark:border-amber-500/60 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white outline-none"
                              />
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                                <span>₦ / 1 {row.quoteCurrency}:</span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  aria-label={`Naira per 1 ${row.quoteCurrency}`}
                                  value={editNgnPerUnitInput}
                                  onChange={(e) =>
                                    handleEditNgnPerUnitChange(e.target.value)
                                  }
                                  disabled={isSavingRow}
                                  className="w-24 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-200 outline-none"
                                />
                              </div>
                            </div>
                          ) : (
                            formatMultiplier(row.rate)
                          )}
                        </td>

                        <td className="px-4 py-3.5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {isEditing &&
                          Number.isFinite(previewEditNum) &&
                          previewEditNum > 0
                            ? formatInverseNgn(previewEditNum)
                            : formatInverseNgn(row.rate)}
                        </td>

                        <td className="px-4 py-3.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {isEditing &&
                          Number.isFinite(previewEditNum) &&
                          previewEditNum > 0
                            ? formatThousandPreview(
                                previewEditNum,
                                row.quoteCurrency
                              )
                            : formatThousandPreview(
                                row.rate,
                                row.quoteCurrency
                              )}
                        </td>

                        <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                          {row.updatedBy}
                        </td>

                        <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(row.updatedAt)}
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          {isBase ? (
                            <span className="text-[11px] text-slate-500">
                              Fixed 1:1
                            </span>
                          ) : isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSavingRow}
                                onClick={() =>
                                  void saveExchangeRate(
                                    row.quoteCurrency,
                                    editRateInput,
                                    "row"
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] transition-colors"
                              >
                                {isSavingRow ? (
                                  <Loader2
                                    className="w-3 h-3 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                disabled={isSavingRow}
                                onClick={cancelInlineEdit}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 font-bold text-[11px] border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700 transition-colors"
                              >
                                <X className="w-3 h-3" aria-hidden="true" />
                                <span>Cancel</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => startInlineEdit(row)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
