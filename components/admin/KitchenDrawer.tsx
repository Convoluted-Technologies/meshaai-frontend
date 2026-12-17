"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LocateFixed,
  PenLine,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  Kitchen,
  KitchenCreatePayload,
  KitchenUpdatePayload,
} from "@/lib/types";

type LocationInputMode = "current" | "manual";
type GeolocationStatus =
  | "idle"
  | "requesting"
  | "captured"
  | "denied"
  | "unavailable"
  | "error";

interface GeolocationFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
}

const GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 0,
};

/**
 * Formats a GPS coordinate cleanly to 6 decimal places (~0.11m precision)
 * without trailing floating-point noise.
 */
function formatCoordinate(value: number): string {
  return String(Number(value.toFixed(6)));
}

export interface KitchenDrawerProps {
  mode: "create" | "edit";
  kitchen: Kitchen | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (
    payload: KitchenCreatePayload | KitchenUpdatePayload,
    kitchenId?: number | string
  ) => Promise<void>;
}

interface KitchenFormState {
  name: string;
  latitude: string;
  longitude: string;
  timezone: string;
  openTime: string;
  closeTime: string;
  radiusKm: string;
  operatorName: string;
  operatorPhone: string;
  active: boolean;
  paused: boolean;
  alarmWebhookUrl: string;
}

const DEFAULT_TIMEZONES = [
  "Africa/Lagos",
  "Africa/Accra",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Nairobi",
  "Europe/London",
  "UTC",
] as const;

/**
 * Ensures HTML `<input type="time" step="1">` values always conform to `HH:MM:SS`.
 */
function normalizeTimeValue(value: string): string {
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00`;
  }
  return trimmed;
}

/**
 * Builds the initial form state from either an existing `Kitchen` (edit mode)
 * or sensible Nigeria defaults (create mode). `alarmWebhookUrl` is always
 * initialized blank because it is a write-only secret.
 */
function buildInitialForm(
  mode: "create" | "edit",
  kitchen: Kitchen | null
): KitchenFormState {
  if (mode === "edit" && kitchen) {
    return {
      name: kitchen.name ?? "",
      latitude: Number.isFinite(kitchen.latitude) ? String(kitchen.latitude) : "",
      longitude: Number.isFinite(kitchen.longitude) ? String(kitchen.longitude) : "",
      timezone: kitchen.timezone || "Africa/Lagos",
      openTime: normalizeTimeValue(kitchen.openTime || "06:00:00"),
      closeTime: normalizeTimeValue(kitchen.closeTime || "22:00:00"),
      radiusKm: Number.isFinite(kitchen.radiusKm) ? String(kitchen.radiusKm) : "",
      operatorName: kitchen.operatorName ?? "",
      operatorPhone: kitchen.operatorPhone ?? "",
      active: Boolean(kitchen.active),
      paused: Boolean(kitchen.paused),
      alarmWebhookUrl: "",
    };
  }

  return {
    name: "",
    latitude: "",
    longitude: "",
    timezone: "Africa/Lagos",
    openTime: "06:00:00",
    closeTime: "22:00:00",
    radiusKm: "7.0",
    operatorName: "",
    operatorPhone: "",
    active: true,
    paused: false,
    alarmWebhookUrl: "",
  };
}

/**
 * Validates that an optional webhook URL uses the `https:` protocol.
 */
function isValidHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function KitchenDrawer({
  mode,
  kitchen,
  saving,
  error,
  onClose,
  onSubmit,
}: KitchenDrawerProps) {
  const [form, setForm] = useState<KitchenFormState>(() =>
    buildInitialForm(mode, kitchen)
  );
  const [locationMode, setLocationMode] =
    useState<LocationInputMode>("current");
  const [geoStatus, setGeoStatus] = useState<GeolocationStatus>(() =>
    mode === "create" ? "requesting" : "idle"
  );
  const [geoMessage, setGeoMessage] = useState<string | null>(() =>
    mode === "create"
      ? "Allow location access in your browser to capture this kitchen's coordinates."
      : null
  );
  const [geoAccuracyMeters, setGeoAccuracyMeters] = useState<number | null>(
    null
  );
  const [showWebhookUrl, setShowWebhookUrl] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const locationModeRef = useRef<LocationInputMode>("current");
  const geoSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  const savedLat =
    mode === "edit" && kitchen && Number.isFinite(kitchen.latitude)
      ? String(kitchen.latitude)
      : "";
  const savedLng =
    mode === "edit" && kitchen && Number.isFinite(kitchen.longitude)
      ? String(kitchen.longitude)
      : "";

  const requestCurrentLocation = useCallback(() => {
    const seq = ++geoSeqRef.current;

    if (
      typeof window !== "undefined" &&
      window.isSecureContext === false
    ) {
      setGeoStatus("unavailable");
      setGeoAccuracyMeters(null);
      setGeoMessage(
        "Browser location requires a secure (HTTPS) connection. Switch to Manual Input to enter coordinates."
      );
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !("geolocation" in navigator) ||
      !navigator.geolocation
    ) {
      setGeoStatus("unavailable");
      setGeoAccuracyMeters(null);
      setGeoMessage(
        "This browser does not support location detection. Switch to Manual Input to enter coordinates."
      );
      return;
    }

    setGeoStatus("requesting");
    setGeoAccuracyMeters(null);
    setGeoMessage(
      "Detecting your current location… Allow browser access if prompted."
    );
    setValidationError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (
          !isMountedRef.current ||
          geoSeqRef.current !== seq ||
          locationModeRef.current !== "current"
        ) {
          return;
        }

        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          setGeoStatus("error");
          setGeoMessage(
            "Received invalid GPS coordinates. Tap Retry or switch to Manual Input."
          );
          return;
        }

        const fix: GeolocationFix = {
          latitude,
          longitude,
          accuracyMeters:
            typeof accuracy === "number" && Number.isFinite(accuracy)
              ? Math.round(accuracy)
              : null,
        };

        setForm((prev) => ({
          ...prev,
          latitude: formatCoordinate(fix.latitude),
          longitude: formatCoordinate(fix.longitude),
        }));
        setGeoAccuracyMeters(fix.accuracyMeters);
        setGeoStatus("captured");
        setGeoMessage("Current location captured and applied.");
        setValidationError(null);
      },
      (geoErr) => {
        if (
          !isMountedRef.current ||
          geoSeqRef.current !== seq ||
          locationModeRef.current !== "current"
        ) {
          return;
        }

        setGeoAccuracyMeters(null);
        switch (geoErr.code) {
          case geoErr.PERMISSION_DENIED:
            setGeoStatus("denied");
            setGeoMessage(
              "Location access was denied. Enable browser location permission and try again, or switch to Manual Input."
            );
            return;
          case geoErr.POSITION_UNAVAILABLE:
            setGeoStatus("unavailable");
            setGeoMessage(
              "Your current position is unavailable right now. Turn on device Location services and retry, or switch to Manual Input."
            );
            return;
          case geoErr.TIMEOUT:
            setGeoStatus("error");
            setGeoMessage(
              "Location request timed out. Move to an area with better signal and retry, or switch to Manual Input."
            );
            return;
          default:
            setGeoStatus("error");
            setGeoMessage(
              "Unable to detect your current location. Retry or switch to Manual Input."
            );
        }
      },
      GEO_OPTIONS
    );
  }, []);

  // Track mount lifetime and auto-request location in create mode (default = current location)
  useEffect(() => {
    isMountedRef.current = true;
    if (mode === "create") {
      queueMicrotask(() => {
        if (isMountedRef.current && locationModeRef.current === "current") {
          requestCurrentLocation();
        }
      });
    }
    return () => {
      isMountedRef.current = false;
      geoSeqRef.current += 1;
    };
  }, [mode, requestCurrentLocation]);

  function handleSelectLocationMode(nextMode: LocationInputMode) {
    if (nextMode === locationMode) return;
    locationModeRef.current = nextMode;
    setLocationMode(nextMode);
    setValidationError(null);

    if (nextMode === "manual") {
      geoSeqRef.current += 1;
      if (geoStatus === "requesting") {
        setGeoStatus("idle");
        setGeoMessage(null);
      }
      return;
    }

    // Switching back to "Use My Current Location" triggers location capture
    requestCurrentLocation();
  }

  function handleRestoreSavedCoordinates() {
    if (!savedLat || !savedLng) return;
    geoSeqRef.current += 1;
    setForm((prev) => ({
      ...prev,
      latitude: savedLat,
      longitude: savedLng,
    }));
    setGeoStatus("idle");
    setGeoAccuracyMeters(null);
    setGeoMessage("Restored the kitchen's previously saved coordinates.");
    setValidationError(null);
  }

  // Close drawer on Escape key unless a save request is actively in flight
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  const timezoneOptions = DEFAULT_TIMEZONES.includes(
    form.timezone as (typeof DEFAULT_TIMEZONES)[number]
  )
    ? DEFAULT_TIMEZONES
    : ([form.timezone, ...DEFAULT_TIMEZONES] as const);

  const displayedError = validationError || error;

  async function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setValidationError(null);

    const name = form.name.trim();
    const operatorName = form.operatorName.trim();
    const operatorPhone = form.operatorPhone.trim();
    const openTime = normalizeTimeValue(form.openTime);
    const closeTime = normalizeTimeValue(form.closeTime);
    const latitudeRaw = form.latitude.trim();
    const longitudeRaw = form.longitude.trim();
    const radiusRaw = form.radiusKm.trim();
    const latitude = Number(latitudeRaw);
    const longitude = Number(longitudeRaw);
    const radiusKm = Number(radiusRaw);
    const alarmWebhookUrl = form.alarmWebhookUrl.trim();

    if (!name) {
      setValidationError("Kitchen name is required.");
      return;
    }
    if (!latitudeRaw || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      setValidationError(
        locationMode === "current"
          ? "Capture your current location or switch to Manual Input to enter Latitude (-90 to 90)."
          : "Latitude must be a valid number between -90 and 90."
      );
      return;
    }
    if (!longitudeRaw || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      setValidationError(
        locationMode === "current"
          ? "Capture your current location or switch to Manual Input to enter Longitude (-180 to 180)."
          : "Longitude must be a valid number between -180 and 180."
      );
      return;
    }
    if (!openTime || !closeTime) {
      setValidationError("Opening and closing times are required.");
      return;
    }
    if (closeTime <= openTime) {
      setValidationError("Closing time must be after opening time.");
      return;
    }
    if (!radiusRaw || !Number.isFinite(radiusKm) || radiusKm <= 0) {
      setValidationError("Delivery radius must be greater than 0 km.");
      return;
    }
    if (!operatorName) {
      setValidationError("Operator name is required.");
      return;
    }
    if (!operatorPhone) {
      setValidationError("Operator phone is required.");
      return;
    }
    if (!/^\+[1-9]\d{6,14}$/.test(operatorPhone)) {
      setValidationError(
        "Operator phone must be in E.164 format (e.g., +2348012345678)."
      );
      return;
    }
    if (alarmWebhookUrl && !isValidHttpsUrl(alarmWebhookUrl)) {
      setValidationError("Alarm webhook URL must be a valid https:// URL.");
      return;
    }

    // Omit `alarmWebhookUrl` when blank so existing write-only secrets are never overwritten on edit
    const payload: KitchenCreatePayload | KitchenUpdatePayload = {
      name,
      latitude,
      longitude,
      timezone: form.timezone,
      openTime,
      closeTime,
      radiusKm,
      operatorName,
      operatorPhone,
      active: form.active,
      paused: form.paused,
      ...(alarmWebhookUrl ? { alarmWebhookUrl } : {}),
    };

    await onSubmit(payload, mode === "edit" ? kitchen?.id : undefined);
  }

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm"
        aria-hidden="true"
        onClick={() => {
          if (!saving) onClose();
        }}
      />

      {/* Drawer */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kitchen-drawer-title"
        className="fixed inset-y-0 right-0 z-50 w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0 sticky top-0 bg-white dark:bg-slate-900 z-10">
          <div className="min-w-0">
            <h2
              id="kitchen-drawer-title"
              className="font-black text-slate-900 dark:text-white text-lg"
            >
              {mode === "create" ? "Add New Kitchen" : "Edit Kitchen"}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              {mode === "create" ? (
                "Configure a new kitchen location and operating zone"
              ) : (
                <>
                  Editing:{" "}
                  {kitchen?.code ? (
                    <span className="font-mono text-amber-700 dark:text-amber-400 mr-1.5">
                      {kitchen.code}
                    </span>
                  ) : null}
                  {kitchen?.name}
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close kitchen drawer"
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-600 dark:text-slate-400 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Form */}
        <form
          onSubmit={handleFormSubmit}
          noValidate
          className="p-6 space-y-5 flex-1 flex flex-col"
        >
          {displayedError && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-4 py-3 text-xs text-red-800 dark:text-red-300"
            >
              <AlertCircle
                className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span className="leading-relaxed">{displayedError}</span>
            </div>
          )}

          {/* Kitchen Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="kitchen-name"
              className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
            >
              Kitchen Name *
            </label>
            <input
              id="kitchen-name"
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., Meeshaai Kitchen - Abuja Wuse 2"
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all"
            />
          </div>

          {/* Geographic Coordinates */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                Kitchen Location *
              </span>
              {mode === "edit" &&
                savedLat &&
                savedLng &&
                (form.latitude !== savedLat || form.longitude !== savedLng) && (
                  <button
                    type="button"
                    onClick={handleRestoreSavedCoordinates}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Restore saved coordinates</span>
                  </button>
                )}
            </div>

            {/* Side-by-side Location Source Selector (Current Location default vs Manual Input) */}
            <div
              role="group"
              aria-label="Kitchen location entry mode"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={locationMode === "current"}
                onClick={() => handleSelectLocationMode("current")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold border transition-all ${
                  locationMode === "current"
                    ? "bg-amber-500 text-slate-950 border-amber-500 shadow-sm shadow-amber-500/20"
                    : "bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:text-slate-900 hover:bg-slate-50 dark:bg-slate-950 dark:text-slate-300 dark:border-slate-700 dark:hover:border-slate-600 dark:hover:text-white dark:hover:bg-slate-950"
                }`}
              >
                <LocateFixed className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Use My Current Location</span>
              </button>

              <button
                type="button"
                aria-pressed={locationMode === "manual"}
                onClick={() => handleSelectLocationMode("manual")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold border transition-all ${
                  locationMode === "manual"
                    ? "bg-amber-500 text-slate-950 border-amber-500 shadow-sm shadow-amber-500/20"
                    : "bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:text-slate-900 hover:bg-slate-50 dark:bg-slate-950 dark:text-slate-300 dark:border-slate-700 dark:hover:border-slate-600 dark:hover:text-white dark:hover:bg-slate-950"
                }`}
              >
                <PenLine className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Manual Input</span>
              </button>
            </div>

            {locationMode === "current" ? (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                {/* Status & Permission Feedback */}
                {geoStatus === "requesting" ? (
                  <div
                    role="status"
                    className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300"
                  >
                    <Loader2
                      className="w-4 h-4 animate-spin shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                    <span>{geoMessage}</span>
                  </div>
                ) : geoStatus === "denied" ||
                  geoStatus === "unavailable" ||
                  geoStatus === "error" ? (
                  <div
                    role="alert"
                    className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 p-3 space-y-2.5 text-xs text-red-800 dark:text-red-200"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle
                        className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="leading-relaxed">{geoMessage}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={requestCurrentLocation}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 font-bold dark:text-red-100 transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" aria-hidden="true" />
                        <span>Try Again</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectLocationMode("manual")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 font-semibold dark:text-slate-200 transition-colors"
                      >
                        <PenLine className="w-3 h-3" aria-hidden="true" />
                        <span>Enter Manually</span>
                      </button>
                    </div>
                  </div>
                ) : geoStatus === "captured" ? (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-300"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <CheckCircle2
                        className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {geoMessage}
                        {geoAccuracyMeters !== null
                          ? ` (±${geoAccuracyMeters} m)`
                          : ""}
                      </span>
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {geoMessage ||
                      (mode === "edit"
                        ? "Showing saved coordinates. Capture current location to update them with your device GPS."
                        : "Allow location access to capture coordinates automatically.")}
                  </p>
                )}

                {/* Captured / Active Coordinates Readout + Trigger */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Latitude
                    </p>
                    <p className="font-mono text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                      {form.latitude || "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Longitude
                    </p>
                    <p className="font-mono text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                      {form.longitude || "—"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={geoStatus === "requesting" || saving}
                    onClick={requestCurrentLocation}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    {geoStatus === "requesting" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <LocateFixed className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    )}
                    <span>
                      {geoStatus === "captured"
                        ? "Refresh Current Location"
                        : mode === "edit" && form.latitude && form.longitude
                          ? "Capture Current Location"
                          : "Detect Current Location"}
                    </span>
                  </button>

                  <span className="text-[11px] text-slate-500">
                    Need custom coordinates? Switch to{" "}
                    <button
                      type="button"
                      onClick={() => handleSelectLocationMode("manual")}
                      className="text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 font-semibold underline"
                    >
                      Manual Input
                    </button>
                    .
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="kitchen-latitude"
                    className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
                  >
                    Latitude *
                  </label>
                  <input
                    id="kitchen-latitude"
                    type="number"
                    step="any"
                    required
                    value={form.latitude}
                    onChange={(e) =>
                      setForm({ ...form, latitude: e.target.value })
                    }
                    placeholder="9.0765"
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="kitchen-longitude"
                    className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
                  >
                    Longitude *
                  </label>
                  <input
                    id="kitchen-longitude"
                    type="number"
                    step="any"
                    required
                    value={form.longitude}
                    onChange={(e) =>
                      setForm({ ...form, longitude: e.target.value })
                    }
                    placeholder="7.3986"
                    className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Timezone */}
          <div className="space-y-1.5">
            <label
              htmlFor="kitchen-timezone"
              className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
            >
              Timezone (IANA) *
            </label>
            <select
              id="kitchen-timezone"
              required
              value={form.timezone}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 outline-none transition-all"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          {/* Operating Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="kitchen-open-time"
                className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
              >
                Opening Time (HH:MM:SS) *
              </label>
              <input
                id="kitchen-open-time"
                type="time"
                step="1"
                required
                value={form.openTime}
                onChange={(e) =>
                  setForm({
                    ...form,
                    openTime: normalizeTimeValue(e.target.value),
                  })
                }
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 font-mono outline-none transition-all"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="kitchen-close-time"
                className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
              >
                Closing Time (HH:MM:SS) *
              </label>
              <input
                id="kitchen-close-time"
                type="time"
                step="1"
                required
                value={form.closeTime}
                onChange={(e) =>
                  setForm({
                    ...form,
                    closeTime: normalizeTimeValue(e.target.value),
                  })
                }
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 font-mono outline-none transition-all"
              />
            </div>
          </div>

          {/* Delivery Radius */}
          <div className="space-y-1.5">
            <label
              htmlFor="kitchen-radius"
              className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
            >
              Delivery Radius (km) *
            </label>
            <input
              id="kitchen-radius"
              type="number"
              step="0.1"
              min="0.1"
              required
              value={form.radiusKm}
              onChange={(e) => setForm({ ...form, radiusKm: e.target.value })}
              placeholder="7.0"
              className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all"
            />
            <p className="text-[11px] text-slate-500">
              Coverage area around the kitchen location
            </p>
          </div>

          {/* Operator Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="kitchen-operator-name"
                className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
              >
                Operator Name *
              </label>
              <input
                id="kitchen-operator-name"
                type="text"
                required
                value={form.operatorName}
                onChange={(e) =>
                  setForm({ ...form, operatorName: e.target.value })
                }
                placeholder="e.g., Ibrahim Wuse Ops"
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="kitchen-operator-phone"
                className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
              >
                Operator Phone (E.164) *
              </label>
              <input
                id="kitchen-operator-phone"
                type="tel"
                required
                value={form.operatorPhone}
                onChange={(e) =>
                  setForm({ ...form, operatorPhone: e.target.value })
                }
                placeholder="+2348012345678"
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all"
              />
            </div>
          </div>

          {/* Alarm Webhook URL (write-only SUPER_ADMIN secret) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="kitchen-alarm-webhook-url"
                className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
              >
                Alarm Webhook URL{" "}
                <span className="text-slate-500 normal-case font-normal">
                  (optional secret)
                </span>
              </label>
              {mode === "edit" && kitchen?.alarmWebhookConfigured && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30">
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  Webhook Configured
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="kitchen-alarm-webhook-url"
                name="alarmWebhookUrl"
                type={showWebhookUrl ? "text" : "password"}
                autoComplete="off"
                value={form.alarmWebhookUrl}
                onChange={(e) =>
                  setForm({ ...form, alarmWebhookUrl: e.target.value })
                }
                placeholder={
                  mode === "edit" && kitchen?.alarmWebhookConfigured
                    ? "Leave blank to keep existing webhook URL"
                    : "https://hooks.example.com/kitchen-alarm"
                }
                className="w-full text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl pl-4 pr-11 py-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none transition-all"
              />
              <button
                type="button"
                onClick={() => setShowWebhookUrl((prev) => !prev)}
                aria-label={
                  showWebhookUrl
                    ? "Hide alarm webhook URL"
                    : "Show alarm webhook URL"
                }
                aria-pressed={showWebhookUrl}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors"
              >
                {showWebhookUrl ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {mode === "edit" && kitchen?.alarmWebhookConfigured
                ? "A write-only webhook secret is already saved. Leave blank to retain it, or enter a new https:// URL to replace it."
                : "Write-only https:// endpoint triggered on kitchen order alerts."}
            </p>
          </div>

          {/* Active & Paused Controls (explicitly separated) */}
          <div className="space-y-3 pt-1">
            <div className="flex items-start gap-3 p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl">
              <input
                type="checkbox"
                id="kitchen-active"
                checked={form.active}
                onChange={(e) =>
                  setForm({ ...form, active: e.target.checked })
                }
                className="mt-0.5 w-5 h-5 rounded-lg border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 accent-emerald-500 cursor-pointer"
              />
              <div className="min-w-0">
                <label
                  htmlFor="kitchen-active"
                  className="text-sm font-semibold text-slate-900 dark:text-white cursor-pointer block"
                >
                  Kitchen is Active
                </label>
                <p className="text-xs text-slate-600 dark:text-slate-500 mt-0.5">
                  Controls routing eligibility. Inactive kitchens are completely
                  removed from delivery routing.
                </p>
              </div>
            </div>

            <div
              className={`flex items-start gap-3 p-4 bg-slate-50 dark:bg-slate-950 border rounded-xl transition-opacity ${
                form.active
                  ? "border-slate-200 dark:border-slate-700"
                  : "border-slate-200 dark:border-slate-800 opacity-60"
              }`}
            >
              <input
                type="checkbox"
                id="kitchen-paused"
                checked={form.paused}
                disabled={!form.active}
                onChange={(e) =>
                  setForm({ ...form, paused: e.target.checked })
                }
                className="mt-0.5 w-5 h-5 rounded-lg border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 accent-amber-500 cursor-pointer disabled:cursor-not-allowed"
              />
              <div className="min-w-0">
                <label
                  htmlFor="kitchen-paused"
                  className={`text-sm font-semibold block ${
                    form.active
                      ? "text-slate-900 dark:text-white cursor-pointer"
                      : "text-slate-500 dark:text-slate-400 cursor-not-allowed"
                  }`}
                >
                  Pause Order Intake
                </label>
                <p className="text-xs text-slate-600 dark:text-slate-500 mt-0.5">
                  {form.active
                    ? "Temporarily halt incoming orders while keeping this kitchen active."
                    : "Activate this kitchen first to change its intake pause state."}
                </p>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3 pt-4 mt-auto sticky bottom-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 -mx-6 px-6 pb-6">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-3 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || geoStatus === "requesting"}
              className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all inline-flex items-center justify-center gap-2"
            >
              {saving && (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              )}
              <span>
                {saving
                  ? "Saving…"
                  : mode === "create"
                    ? "Create Kitchen"
                    : "Update Kitchen"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
