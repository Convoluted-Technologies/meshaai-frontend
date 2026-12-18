"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  Loader2,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import type { Kitchen, RiderCreatePayload } from "@/lib/types";

export interface RiderOnboardDrawerProps {
  mode: "super_admin" | "ops";
  kitchens?: Kitchen[];
  opsKitchen?: Kitchen | null;
  /** Optional pre-selected kitchen ID when opening from a filtered Super Admin view. */
  defaultKitchenId?: number | null;
  /** Current active rider count per kitchenId for soft capacity hints (never hard-blocks submit). */
  activeCountByKitchen?: Record<number, number>;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (payload: RiderCreatePayload) => Promise<void>;
}

interface RiderFormState {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  nin: string;
  kitchenId: string;
  guarantorFullName: string;
  guarantorPhone: string;
  guarantorNin: string;
}

const DOB_ISO_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ELEVEN_DIGIT_NIN_REGEX = /^\d{11}$/;
const DEFAULT_MAX_RIDERS = 5;

/**
 * Computes today's date minus 18 years in `YYYY-MM-DD` format for the date input's
 * `max` hint (exact calendar eligibility is also enforced on form submission).
 */
function getMaxDobForAdult(): string {
  const now = new Date();
  const year = now.getFullYear() - 18;
  const month = now.getMonth() + 1;
  const day = now.getDate();
  // Clamp Feb 29 on leap years when year - 18 is not a leap year
  const maxDayInMonth = new Date(year, month, 0).getDate();
  const safeDay = Math.min(day, maxDayInMonth);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(safeDay)}`;
}

/**
 * Performs an exact calendar check verifying that `dobValue` (`YYYY-MM-DD`) is a
 * valid real calendar date and that the rider is at least 18 years old today.
 */
function validateAdultDateOfBirth(
  dobValue: string
): { valid: true; normalized: string } | { valid: false; message: string } {
  const trimmed = dobValue.trim();
  const match = DOB_ISO_REGEX.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      message: "Date of birth is required in YYYY-MM-DD format.",
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // Verify the calendar date actually exists (rejects e.g. 2000-02-30)
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return {
      valid: false,
      message: "Please enter a valid calendar date of birth.",
    };
  }

  const now = new Date();
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth() + 1;
  const todayDay = now.getDate();

  if (
    year > todayYear ||
    (year === todayYear && month > todayMonth) ||
    (year === todayYear && month === todayMonth && day > todayDay)
  ) {
    return {
      valid: false,
      message: "Date of birth cannot be in the future.",
    };
  }

  const yearsDiff = todayYear - year;
  const isAtLeast18 =
    yearsDiff > 18 ||
    (yearsDiff === 18 &&
      (todayMonth > month || (todayMonth === month && todayDay >= day)));

  if (!isAtLeast18) {
    return {
      valid: false,
      message: "Rider must be at least 18 years old to be onboarded.",
    };
  }

  return { valid: true, normalized: trimmed };
}

function getNumericKitchenId(kitchen: Kitchen): number | null {
  const numeric = Number(kitchen.id);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

export function RiderOnboardDrawer({
  mode,
  kitchens = [],
  opsKitchen = null,
  defaultKitchenId = null,
  activeCountByKitchen = {},
  saving,
  error,
  onClose,
  onSubmit,
}: RiderOnboardDrawerProps) {
  const [form, setForm] = useState<RiderFormState>(() => ({
    firstName: "",
    lastName: "",
    dateOfBirth: "",
    phone: "",
    email: "",
    nin: "",
    kitchenId:
      mode === "super_admin" &&
      typeof defaultKitchenId === "number" &&
      Number.isInteger(defaultKitchenId) &&
      defaultKitchenId > 0
        ? String(defaultKitchenId)
        : "",
    guarantorFullName: "",
    guarantorPhone: "",
    guarantorNin: "",
  }));

  const [kitchenQuery, setKitchenQuery] = useState("");
  const [kitchenDropdownOpen, setKitchenDropdownOpen] = useState(false);
  const [highlightedKitchenIdx, setHighlightedKitchenIdx] = useState(0);
  const [validationError, setValidationError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const kitchenComboboxRef = useRef<HTMLDivElement>(null);

  const maxDob = useMemo(() => getMaxDobForAdult(), []);

  const selectedSuperKitchen = useMemo(() => {
    if (mode !== "super_admin" || !form.kitchenId) return null;
    return (
      kitchens.find((k) => String(k.id) === form.kitchenId) ?? null
    );
  }, [mode, form.kitchenId, kitchens]);

  const filteredKitchens = useMemo(() => {
    const q = kitchenQuery.trim().toLowerCase();
    if (!q) return kitchens;
    return kitchens.filter(
      (k) =>
        k.name.toLowerCase().includes(q) ||
        (k.code && k.code.toLowerCase().includes(q)) ||
        String(k.id).includes(q)
    );
  }, [kitchens, kitchenQuery]);

  // Focus drawer on mount and restore focus to the trigger button on close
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

  // Close dropdown first on Escape, otherwise close drawer unless saving
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (kitchenDropdownOpen) {
        event.stopPropagation();
        setKitchenDropdownOpen(false);
        return;
      }
      if (!saving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [kitchenDropdownOpen, saving, onClose]);

  // Close searchable kitchen dropdown on outside pointer interaction
  useEffect(() => {
    if (!kitchenDropdownOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        kitchenComboboxRef.current &&
        !kitchenComboboxRef.current.contains(event.target as Node)
      ) {
        setKitchenDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [kitchenDropdownOpen]);

  function updateField<K extends keyof RiderFormState>(
    key: K,
    value: RiderFormState[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (validationError) setValidationError(null);
  }

  function handleNinInput(key: "nin" | "guarantorNin", rawValue: string) {
    // Strip non-digits and cap at 11 characters without ever logging raw NIN values
    const digitsOnly = rawValue.replace(/\D/g, "").slice(0, 11);
    updateField(key, digitsOnly);
  }

  function handleSelectKitchen(kitchen: Kitchen) {
    updateField("kitchenId", String(kitchen.id));
    setKitchenQuery("");
    setHighlightedKitchenIdx(0);
    setKitchenDropdownOpen(false);
  }

  function handleKitchenSearchKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>
  ) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!kitchenDropdownOpen) {
        setKitchenDropdownOpen(true);
        setHighlightedKitchenIdx(0);
      } else if (filteredKitchens.length > 0) {
        setHighlightedKitchenIdx((prev) => (prev + 1) % filteredKitchens.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!kitchenDropdownOpen) {
        setKitchenDropdownOpen(true);
        setHighlightedKitchenIdx(Math.max(0, filteredKitchens.length - 1));
      } else if (filteredKitchens.length > 0) {
        setHighlightedKitchenIdx(
          (prev) => (prev - 1 + filteredKitchens.length) % filteredKitchens.length
        );
      }
    } else if (event.key === "Enter" && kitchenDropdownOpen) {
      if (filteredKitchens.length > 0) {
        event.preventDefault();
        const safeIdx = Math.min(highlightedKitchenIdx, filteredKitchens.length - 1);
        handleSelectKitchen(filteredKitchens[safeIdx]);
      }
    }
  }

  async function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || submittingRef.current) return;
    setValidationError(null);

    const firstName = form.firstName.trim();
    if (!firstName) {
      setValidationError("Rider first name is required.");
      return;
    }

    const lastName = form.lastName.trim();
    if (!lastName) {
      setValidationError("Rider last name is required.");
      return;
    }

    const dobCheck = validateAdultDateOfBirth(form.dateOfBirth);
    if (!dobCheck.valid) {
      setValidationError(dobCheck.message);
      return;
    }

    const phone = form.phone.trim();
    if (!phone) {
      setValidationError("Rider phone number is required.");
      return;
    }

    const email = form.email.trim();
    if (!email || !EMAIL_REGEX.test(email)) {
      setValidationError("Please enter a valid rider email address.");
      return;
    }

    const nin = form.nin.trim();
    if (!ELEVEN_DIGIT_NIN_REGEX.test(nin)) {
      setValidationError("Rider NIN must be exactly 11 digits.");
      return;
    }

    let parsedKitchenId: number | undefined;
    if (mode === "super_admin") {
      const numericId = form.kitchenId ? Number(form.kitchenId) : NaN;
      if (!Number.isInteger(numericId) || numericId <= 0) {
        setValidationError("Please select a kitchen for this rider.");
        return;
      }
      parsedKitchenId = numericId;
    }

    const guarantorFullName = form.guarantorFullName.trim();
    if (!guarantorFullName) {
      setValidationError("Guarantor full name is required.");
      return;
    }

    const guarantorPhone = form.guarantorPhone.trim();
    if (!guarantorPhone) {
      setValidationError("Guarantor phone number is required.");
      return;
    }

    const guarantorNin = form.guarantorNin.trim();
    if (!ELEVEN_DIGIT_NIN_REGEX.test(guarantorNin)) {
      setValidationError("Guarantor NIN must be exactly 11 digits.");
      return;
    }

    // OPS intentionally omits `kitchenId` so the backend derives scope from the session
    const payload: RiderCreatePayload = {
      firstName,
      lastName,
      dateOfBirth: dobCheck.normalized,
      phone,
      email,
      ...(mode === "super_admin" && parsedKitchenId !== undefined
        ? { kitchenId: parsedKitchenId }
        : {}),
      nin,
      guarantor: {
        fullName: guarantorFullName,
        phone: guarantorPhone,
        nin: guarantorNin,
      },
    };

    submittingRef.current = true;
    try {
      await onSubmit(payload);
    } finally {
      submittingRef.current = false;
    }
  }

  // Soft capacity hint for the currently targeted kitchen (informational only)
  const targetKitchen =
    mode === "ops" ? opsKitchen : selectedSuperKitchen;
  const targetKitchenId = targetKitchen
    ? getNumericKitchenId(targetKitchen)
    : null;
  const targetActiveCount =
    targetKitchenId !== null ? (activeCountByKitchen[targetKitchenId] ?? 0) : null;
  const targetMaxRiders = targetKitchen?.maxRiders ?? DEFAULT_MAX_RIDERS;
  const atSoftCapacity =
    targetActiveCount !== null && targetActiveCount >= targetMaxRiders;

  const activeError = validationError || error;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/65 backdrop-blur-sm"
        onClick={() => {
          if (!saving) onClose();
        }}
      />

      {/* Slide-over Drawer */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rider-onboard-drawer-title"
        tabIndex={-1}
        className="fixed inset-y-0 right-0 z-50 w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col outline-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="rider-onboard-drawer-title"
                className="font-black text-slate-900 dark:text-white text-base leading-tight"
              >
                Onboard Delivery Rider
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                NINs are encrypted at rest and never stored in browser storage.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close rider onboarding drawer"
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-500 hover:text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleFormSubmit}
          noValidate
          className="flex-1 flex flex-col overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Inline Validation / API Error Banner */}
            {activeError && (
              <div
                role="alert"
                aria-live="polite"
                className="flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-3.5 py-3 text-xs text-red-800 dark:text-red-200"
              >
                <AlertCircle
                  className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span className="leading-relaxed">{activeError}</span>
              </div>
            )}

            {/* Kitchen Scope Context (Searchable Dropdown for SUPER_ADMIN, Read-only for OPS) */}
            {mode === "super_admin" ? (
              <div ref={kitchenComboboxRef} className="space-y-1.5 relative">
                <label
                  htmlFor="rider-kitchen-search"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-400 uppercase tracking-wider block"
                >
                  Assigned Kitchen *
                </label>

                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="rider-kitchen-search"
                    type="text"
                    role="combobox"
                    aria-expanded={kitchenDropdownOpen}
                    aria-controls="rider-kitchen-listbox"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      kitchenDropdownOpen && filteredKitchens.length > 0
                        ? `rider-kitchen-option-${
                            filteredKitchens[
                              Math.min(
                                highlightedKitchenIdx,
                                filteredKitchens.length - 1
                              )
                            ].id
                          }`
                        : undefined
                    }
                    autoComplete="off"
                    disabled={saving}
                    placeholder={
                      selectedSuperKitchen
                        ? `${selectedSuperKitchen.name}${
                            selectedSuperKitchen.code
                              ? ` (${selectedSuperKitchen.code})`
                              : ""
                          }`
                        : "Search kitchens by name or code…"
                    }
                    value={kitchenQuery}
                    onFocus={() => {
                      setKitchenDropdownOpen(true);
                      setHighlightedKitchenIdx(0);
                    }}
                    onKeyDown={handleKitchenSearchKeyDown}
                    onChange={(e) => {
                      setKitchenQuery(e.target.value);
                      setHighlightedKitchenIdx(0);
                      setKitchenDropdownOpen(true);
                    }}
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl pl-9 pr-9 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-300 outline-none transition-all disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    aria-label="Toggle kitchen list"
                    onClick={() => setKitchenDropdownOpen((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                  >
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        kitchenDropdownOpen ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </div>

                {selectedSuperKitchen && !kitchenDropdownOpen && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 pt-0.5">
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-medium truncate">
                      <Building2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{selectedSuperKitchen.name}</span>
                    </span>
                    {targetActiveCount !== null && (
                      <span
                        className={`shrink-0 font-mono text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          atSoftCapacity
                            ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35"
                            : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                        }`}
                      >
                        {targetActiveCount} / {targetMaxRiders} active riders
                      </span>
                    )}
                  </div>
                )}

                {kitchenDropdownOpen && (
                  <ul
                    id="rider-kitchen-listbox"
                    role="listbox"
                    aria-label="Available kitchens"
                    className="absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 shadow-2xl divide-y divide-slate-200 dark:divide-slate-800/70"
                  >
                    {filteredKitchens.length === 0 ? (
                      <li className="px-3.5 py-3 text-xs text-slate-500 italic">
                        {kitchens.length === 0
                          ? "No kitchens loaded."
                          : "No kitchens match your search."}
                      </li>
                    ) : (
                      filteredKitchens.map((kitchen, idx) => {
                        const kid = getNumericKitchenId(kitchen);
                        const isSelected = String(kitchen.id) === form.kitchenId;
                        const isHighlighted =
                          idx ===
                          Math.min(
                            highlightedKitchenIdx,
                            filteredKitchens.length - 1
                          );
                        const activeCount =
                          kid !== null ? (activeCountByKitchen[kid] ?? 0) : 0;
                        const cap = kitchen.maxRiders ?? DEFAULT_MAX_RIDERS;
                        return (
                          <li
                            key={kitchen.id}
                            id={`rider-kitchen-option-${kitchen.id}`}
                            role="option"
                            aria-selected={isSelected}
                          >
                            <button
                              type="button"
                              onMouseEnter={() => setHighlightedKitchenIdx(idx)}
                              onClick={() => handleSelectKitchen(kitchen)}
                              className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                                isSelected
                                  ? "bg-amber-50 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
                                  : isHighlighted
                                    ? "bg-slate-100 text-slate-900 dark:bg-slate-800/80 dark:text-white"
                                    : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/80"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-semibold truncate">
                                  {kitchen.name}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                  {kitchen.code || `Kitchen #${kitchen.id}`} ·{" "}
                                  {activeCount} / {cap} active
                                </p>
                              </div>
                              {isSelected && (
                                <Check
                                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Assigned Kitchen (Read-only)
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                    {opsKitchen?.name || "Your Assigned Kitchen"}
                  </p>
                  {opsKitchen?.code && (
                    <p className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                      {opsKitchen.code}
                    </p>
                  )}
                </div>
                {targetActiveCount !== null && (
                  <span
                    className={`shrink-0 font-mono text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                      atSoftCapacity
                        ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35"
                        : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                    }`}
                  >
                    {targetActiveCount} / {targetMaxRiders} active
                  </span>
                )}
              </div>
            )}

            {/* Section 1: Rider Details */}
            <fieldset className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
              <legend className="text-xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 px-0">
                1. Rider Details
              </legend>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="rider-first-name"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    First Name *
                  </label>
                  <input
                    id="rider-first-name"
                    type="text"
                    required
                    disabled={saving}
                    placeholder="e.g. Musa"
                    value={form.firstName}
                    onChange={(e) => updateField("firstName", e.target.value)}
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="rider-last-name"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    Last Name *
                  </label>
                  <input
                    id="rider-last-name"
                    type="text"
                    required
                    disabled={saving}
                    placeholder="e.g. Ibrahim"
                    value={form.lastName}
                    onChange={(e) => updateField("lastName", e.target.value)}
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="rider-dob"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    Date of Birth (18+) *
                  </label>
                  <input
                    id="rider-dob"
                    type="date"
                    required
                    max={maxDob}
                    disabled={saving}
                    value={form.dateOfBirth}
                    onChange={(e) => updateField("dateOfBirth", e.target.value)}
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 font-mono outline-none transition-all disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="rider-phone"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    Phone Number *
                  </label>
                  <input
                    id="rider-phone"
                    type="tel"
                    required
                    disabled={saving}
                    placeholder="+2348012345678"
                    value={form.phone}
                    onChange={(e) => updateField("phone", e.target.value)}
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rider-email"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                >
                  Email Address *
                </label>
                <input
                  id="rider-email"
                  type="email"
                  required
                  disabled={saving}
                  placeholder="musa.rider@meeshaai.com"
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="rider-nin"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    National Identification Number (NIN) *
                  </label>
                  <span
                    className={`text-[10px] font-mono font-bold ${
                      form.nin.length === 11
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-slate-500"
                    }`}
                  >
                    {form.nin.length}/11 digits
                  </span>
                </div>
                <input
                  id="rider-nin"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={11}
                  required
                  disabled={saving}
                  placeholder="11-digit NIN"
                  value={form.nin}
                  onChange={(e) => handleNinInput("nin", e.target.value)}
                  className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono tracking-wider outline-none transition-all disabled:opacity-60"
                />
              </div>
            </fieldset>

            {/* Section 2: Guarantor Details */}
            <fieldset className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
              <legend className="text-xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 px-0 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>2. Guarantor Details</span>
              </legend>

              <div className="space-y-1.5">
                <label
                  htmlFor="guarantor-full-name"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                >
                  Guarantor Full Name *
                </label>
                <input
                  id="guarantor-full-name"
                  type="text"
                  required
                  disabled={saving}
                  placeholder="e.g. Amina Bello"
                  value={form.guarantorFullName}
                  onChange={(e) =>
                    updateField("guarantorFullName", e.target.value)
                  }
                  className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="guarantor-phone"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                  >
                    Guarantor Phone *
                  </label>
                  <input
                    id="guarantor-phone"
                    type="tel"
                    required
                    disabled={saving}
                    placeholder="+2348098765432"
                    value={form.guarantorPhone}
                    onChange={(e) =>
                      updateField("guarantorPhone", e.target.value)
                    }
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="guarantor-nin"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-400 block"
                    >
                      Guarantor NIN *
                    </label>
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        form.guarantorNin.length === 11
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-slate-500"
                      }`}
                    >
                      {form.guarantorNin.length}/11
                    </span>
                  </div>
                  <input
                    id="guarantor-nin"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={11}
                    required
                    disabled={saving}
                    placeholder="11-digit NIN"
                    value={form.guarantorNin}
                    onChange={(e) =>
                      handleNinInput("guarantorNin", e.target.value)
                    }
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono tracking-wider outline-none transition-all disabled:opacity-60"
                  />
                </div>
              </div>
            </fieldset>
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 text-xs font-bold transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-black transition-all shadow-lg shadow-amber-500/20 inline-flex items-center gap-2"
            >
              {saving && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              )}
              <span>{saving ? "Onboarding…" : "Onboard Rider"}</span>
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
