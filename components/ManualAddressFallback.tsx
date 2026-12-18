"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, LocateFixed } from "lucide-react";
import {
  ConfirmedLocation,
  MANUAL_ADDRESS_MIN_LENGTH,
  isValidCoordinatePair,
} from "@/lib/googleMaps";

export interface ManualAddressFallbackProps {
  /** Accurate GPS coordinates captured from the browser, or null if not yet granted. */
  gpsCoords: { lat: number; lng: number } | null;
  /** True while the browser geolocation prompt/fix is in progress. */
  isRequestingGps: boolean;
  /** Optional GPS error (e.g. accuracy > 100 m) to display alongside the allow-location prompt. */
  gpsError?: string;
  /** Retries browser geolocation capture. */
  onRequestLocation: () => void;
  /** Commits the GPS + typed address pair (`source: "manual"`). */
  onConfirm: (location: ConfirmedLocation) => void;
  /** Optional cancel handler when editing an already-confirmed address. */
  onCancel?: () => void;
  disabled?: boolean;
  invalid?: boolean;
  initialValue?: string;
}

/**
 * Fallback delivery-address input shown strictly when Google Maps is unavailable.
 *
 * - If accurate GPS `(lat, lng)` is captured, lets the customer type their house
 *   number, street, and area (>= 10 characters) and confirm via **Use this address**.
 * - If GPS is missing/denied, blocks ordering and asks the customer to allow
 *   location access with a retry button (never invents default coordinates).
 */
export default function ManualAddressFallback({
  gpsCoords,
  isRequestingGps,
  gpsError = "",
  onRequestLocation,
  onConfirm,
  onCancel,
  disabled = false,
  invalid = false,
  initialValue = "",
}: ManualAddressFallbackProps) {
  const [typedAddress, setTypedAddress] = useState(initialValue);
  const [validationError, setValidationError] = useState("");

  const hasValidGps =
    gpsCoords !== null && isValidCoordinatePair(gpsCoords.lat, gpsCoords.lng);
  const trimmed = typedAddress.trim();
  const meetsMinLength = trimmed.length >= MANUAL_ADDRESS_MIN_LENGTH;

  function handleConfirm() {
    if (!hasValidGps || !gpsCoords || disabled) return;
    if (!meetsMinLength) {
      setValidationError(
        `Please enter your full address (at least ${MANUAL_ADDRESS_MIN_LENGTH} characters: house number, street, and area).`
      );
      return;
    }
    setValidationError("");
    onConfirm({
      lat: gpsCoords.lat,
      lng: gpsCoords.lng,
      address: trimmed,
      verified: true,
      source: "manual",
    });
  }

  if (isRequestingGps) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e31b23]" />
        <span>Waiting for location access…</span>
      </div>
    );
  }

  if (!hasValidGps) {
    return (
      <div
        role="alert"
        className="space-y-3 rounded-2xl bg-red-50 p-4 text-xs text-red-900 ring-1 ring-red-200"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#e31b23]" />
          <div className="space-y-1">
            <p className="font-bold leading-snug">
              Allow location access so we can find you, then type your address.
            </p>
            {gpsError && (
              <p className="text-[11px] leading-relaxed text-red-800/90">
                {gpsError}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onRequestLocation}
          className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-[#e31b23] shadow-sm ring-1 ring-red-200 transition hover:bg-neutral-50 disabled:opacity-50"
        >
          <LocateFixed className="h-3.5 w-3.5" />
          Allow location access
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-2xl bg-neutral-50 p-3.5 ring-1 ring-neutral-200">
      <p className="text-xs font-medium leading-relaxed text-neutral-700">
        Type your delivery address below. We&apos;ll use your current location
        for delivery.
      </p>

      <input
        type="text"
        value={typedAddress}
        disabled={disabled}
        aria-invalid={invalid || Boolean(validationError)}
        placeholder="House number, street, estate, area"
        onChange={(e) => {
          setTypedAddress(e.target.value);
          if (validationError) setValidationError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleConfirm();
          }
        }}
        className={`w-full rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 disabled:opacity-60 ${
          invalid || validationError
            ? "bg-red-50/40 ring-2 ring-[#e31b23]/70 focus:bg-white focus:ring-[#e31b23]"
            : "bg-white ring-1 ring-neutral-200 focus:ring-2 focus:ring-[#e31b23]/50"
        }`}
      />

      {validationError && (
        <p role="alert" className="text-xs font-medium text-[#e31b23]">
          {validationError}
        </p>
      )}

      {!validationError && trimmed.length > 0 && !meetsMinLength && (
        <p className="text-[11px] text-neutral-500">
          Enter at least {MANUAL_ADDRESS_MIN_LENGTH} characters (house number,
          street, area).
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            disabled={disabled}
            onClick={onCancel}
            className="rounded-full px-3 py-2 text-xs font-semibold text-neutral-600 transition hover:text-neutral-900 disabled:opacity-50"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={disabled || !meetsMinLength}
          onClick={handleConfirm}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#e31b23] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#c9151c] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Use this address
        </button>
      </div>
    </div>
  );
}
