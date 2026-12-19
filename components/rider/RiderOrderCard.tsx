"use client";

import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  RotateCcw,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { OrderSlaCountdown } from "@/components/shared/OrderSlaCountdown";
import type { RiderPoolOrder, RiderPoolTab } from "@/lib/types";

export type RiderCardBusyAction = "go" | "gps" | "deliver" | "cancel";

export interface RiderOrderCardProps {
  /** Delivery order from `/api/rider/pool`. */
  order: RiderPoolOrder;
  /** Which rider queue tab is rendering this card. */
  variant: RiderPoolTab;
  /** Shared client clock timestamp from `useSlaClock` for live 25-minute SLA pills. */
  nowMs?: number | null;
  /** Active in-flight mutation state for this specific order, if any. */
  busyAction?: RiderCardBusyAction | null;
  /** Inline per-card error alert (e.g., 100 m GPS failure or permission denial). */
  errorMessage?: string | null;
  /** Clears the per-card inline error message. */
  onDismissError?: (orderId: number) => void;
  /** Claims a `PREPARING` or unassigned `OUT_FOR_DELIVERY` order. */
  onGo?: (order: RiderPoolOrder) => void;
  /** Triggers the one-time GPS check and `POST /api/rider/orders/{id}/delivered`. */
  onMarkDelivered?: (order: RiderPoolOrder) => void;
  /** Opens the release/cancel reason dialog for an `On Transit` order. */
  onRequestCancel?: (order: RiderPoolOrder) => void;
}

/**
 * Type guard verifying both latitude and longitude are finite numbers within valid bounds.
 */
export function hasFiniteCoordinates(
  lat?: number | null,
  lng?: number | null
): lat is number {
  return (
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === "number" &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Formats coordinates strictly when both `latitude` and `longitude` are finite.
 */
export function formatCoordinates(
  lat?: number | null,
  lng?: number | null
): string | null {
  if (!hasFiniteCoordinates(lat, lng)) {
    return null;
  }
  return `${lat.toFixed(5)}, ${(lng as number).toFixed(5)}`;
}

/**
 * Builds the Google Maps directions URL for a delivery order:
 * 1. `https://www.google.com/maps/dir/?api=1&destination={latitude},{longitude}` when coordinates are finite.
 * 2. Fallback to encoded `deliveryAddress` when coordinates are absent/non-finite.
 * 3. `null` only when both coordinates and delivery address are unavailable.
 */
export function buildGoogleMapsUrl(
  order: Pick<RiderPoolOrder, "latitude" | "longitude" | "deliveryAddress">
): string | null {
  if (hasFiniteCoordinates(order.latitude, order.longitude)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${order.latitude},${order.longitude as number}`;
  }

  const trimmedAddress = order.deliveryAddress?.trim();
  if (trimmedAddress) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(trimmedAddress)}`;
  }

  return null;
}

/**
 * Normalizes a customer phone string into a safe `tel:` href.
 */
function normalizeTelHref(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, "");
  return cleaned.length >= 6 ? `tel:${cleaned}` : null;
}

function formatTimestamp(iso?: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Minimalist, high-contrast mobile delivery card for `active`, `transit`, and `completed`
 * rider queues following "One Glance, One Action".
 */
export function RiderOrderCard({
  order,
  variant,
  nowMs = null,
  busyAction = null,
  errorMessage = null,
  onDismissError,
  onGo,
  onMarkDelivered,
  onRequestCancel,
}: RiderOrderCardProps) {
  const isBusy = busyAction !== null;
  const telHref = normalizeTelHref(order.customerPhone);
  const formattedCoords = formatCoordinates(order.latitude, order.longitude);
  const mapsUrl = buildGoogleMapsUrl(order);
  const timeLabel = formatTimestamp(order.confirmedAt || order.createdAt);

  const isConfirmedActive = variant === "active" && order.status === "CONFIRMED";
  const isPreparingActive = variant === "active" && order.status === "PREPARING";
  const isReleasedActive =
    variant === "active" && order.status === "OUT_FOR_DELIVERY";
  const canTapGo = isPreparingActive || isReleasedActive;

  const landmark = order.deliveryLandmark?.trim() || null;
  const address = order.deliveryAddress?.trim() || "Address not provided";
  const customerName = order.customerName?.trim() || "Customer";

  return (
    <article
      aria-label={`Order ${order.code}`}
      className={`rounded-3xl border bg-white p-4 shadow-xs transition-all ${
        isReleasedActive
          ? "border-amber-300 ring-1 ring-amber-200/70"
          : isPreparingActive
            ? "border-red-200 ring-1 ring-red-100"
            : variant === "transit"
              ? "border-slate-300 shadow-sm"
              : "border-slate-200"
      }`}
    >
      {/* Top Row: Order Code + Status Pill */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-black tracking-tight text-slate-900">
              {order.code}
            </span>

            {isConfirmedActive && (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                <Clock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                Kitchen preparing soon
              </span>
            )}

            {isPreparingActive && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                <Sparkles
                  className="h-3 w-3 text-emerald-600"
                  aria-hidden="true"
                />
                Ready for pickup
              </span>
            )}

            {isReleasedActive && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                <RotateCcw
                  className="h-3 w-3 text-amber-700"
                  aria-hidden="true"
                />
                Needs Pickup (Released)
              </span>
            )}

            {variant === "transit" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                <Navigation
                  className="h-3 w-3 text-blue-600"
                  aria-hidden="true"
                />
                On Transit
              </span>
            )}

            {variant === "completed" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                <CheckCircle2
                  className="h-3 w-3 text-emerald-600"
                  aria-hidden="true"
                />
                Delivered
              </span>
            )}
          </div>

          {timeLabel && (
            <p className="mt-0.5 text-[11px] font-medium text-slate-500">
              {variant === "completed" ? `Logged · ${timeLabel}` : `Since ${timeLabel}`}
            </p>
          )}
        </div>

        {variant !== "completed" && (
          <OrderSlaCountdown
            status={order.status}
            confirmedAt={order.confirmedAt}
            createdAt={order.createdAt}
            nowMs={nowMs}
            size="sm"
            className="shrink-0"
          />
        )}
      </div>

      {/* Customer + One-Tap Call */}
      <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50/80 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-slate-600 border border-slate-200">
            <User className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">
              {customerName}
            </p>
            {order.customerPhone && (
              <p className="truncate font-mono text-xs text-slate-500">
                {order.customerPhone}
              </p>
            )}
          </div>
        </div>

        {telHref && (
          <a
            href={telHref}
            aria-label={`Call ${customerName}`}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-emerald-700 active:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-1"
          >
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Call</span>
          </a>
        )}
      </div>

      {/* Destination Address, Highlighted Landmark & Guarded Coordinates */}
      <div className="mt-3 space-y-2">
        <div className="flex items-start gap-2 text-sm text-slate-800">
          <MapPin
            className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
            aria-hidden="true"
          />
          <p className="font-semibold leading-snug">{address}</p>
        </div>

        {landmark && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-3 py-2">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
              Landmark
            </p>
            <p className="mt-0.5 text-xs font-bold leading-snug text-amber-950">
              {landmark}
            </p>
          </div>
        )}

        {formattedCoords && (
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500">
            <Compass
              className="h-3.5 w-3.5 shrink-0 text-slate-400"
              aria-hidden="true"
            />
            <span>Pin: {formattedCoords}</span>
          </div>
        )}
      </div>

      {/* Inline Per-Card Error Alert (100m GPS check, GPS permission/timeout, or action failure) */}
      {errorMessage && (
        <div
          role="alert"
          className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-900"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <p className="font-semibold leading-snug">{errorMessage}</p>
            </div>
            {onDismissError && (
              <button
                type="button"
                onClick={() => onDismissError(order.id)}
                aria-label="Dismiss error"
                className="rounded-lg p-1 text-red-600 transition-colors hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {variant === "transit" && onMarkDelivered && (
            <button
              type="button"
              onClick={() => onMarkDelivered(order)}
              disabled={isBusy}
              className="mt-2.5 inline-flex min-h-[40px] items-center justify-center rounded-xl bg-red-600 px-3.5 text-xs font-extrabold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              Try Again
            </button>
          )}
        </div>
      )}

      {/* Primary Action Area */}
      {variant === "active" && (
        <div className="mt-4">
          {canTapGo ? (
            <button
              type="button"
              onClick={() => onGo?.(order)}
              disabled={isBusy}
              className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-extrabold text-white shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
                isReleasedActive
                  ? "bg-amber-600 hover:bg-amber-700 active:bg-amber-800 focus:ring-amber-600"
                  : "bg-[#e31b23] hover:bg-[#c9151c] active:bg-[#b01218] focus:ring-red-600"
              }`}
            >
              {busyAction === "go" ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Claiming order…</span>
                </>
              ) : (
                <>
                  <Navigation className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isReleasedActive
                      ? "GO — Take Over & Navigate"
                      : "GO — Pick Up & Navigate"}
                  </span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="flex min-h-[48px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-100 px-4 text-sm font-bold text-slate-500"
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>GO — Waiting for Kitchen</span>
            </button>
          )}
        </div>
      )}

      {variant === "transit" && (
        <div className="mt-4 space-y-2.5">
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-slate-900 bg-slate-900 px-4 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-slate-800 active:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-900 focus:ring-offset-2"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              <span>Open in Google Maps</span>
              <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
            </a>
          )}

          <button
            type="button"
            onClick={() => onMarkDelivered?.(order)}
            disabled={isBusy}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-emerald-700 active:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busyAction === "gps" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Checking your GPS…</span>
              </>
            ) : busyAction === "deliver" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Confirming delivery…</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Mark Delivered</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onRequestCancel?.(order)}
            disabled={isBusy}
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Release / Cancel Delivery</span>
          </button>
        </div>
      )}
    </article>
  );
}
