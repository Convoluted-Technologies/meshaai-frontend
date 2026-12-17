"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  ShoppingBag,
  X,
  MapPin,
  MapPinOff,
  AlertTriangle,
  Globe,
  Loader2,
  Trash2,
  Plus,
  Minus,
  ArrowRight,
  Pencil,
  Search,
  ChefHat,
  Clock,
  LocateFixed,
} from "lucide-react";
import { useCart } from "@/context/CartContext";
import { formatPrepOptionsLabel } from "@/lib/prepOptions";
import type { ConfirmedLocation } from "@/lib/googleMaps";
import AddressSearch from "@/components/AddressSearch";
import ManualAddressFallback from "@/components/ManualAddressFallback";
import CheckoutModal from "@/components/CheckoutModal";

/**
 * Formats an ISO-8601 opening timestamp (e.g. `2026-12-15T06:00:00+01:00`) into
 * readable customer copy (`"at 6:00 AM"`, `"tomorrow at 6:00 AM"`, or `"Tue, Dec 15 at 6:00 AM"`).
 */
function formatPreOrderOpening(raw?: string): string {
  if (!raw || !raw.trim()) return "at 6:00 AM";
  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs)) {
    return `at ${raw.trim()}`;
  }

  const target = new Date(parsedMs);
  const now = new Date();
  const timePart = target.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  const isSameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (isSameDay) {
    return `at ${timePart}`;
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate();
  if (isTomorrow) {
    return `tomorrow at ${timePart}`;
  }

  const datePart = target.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return `${datePart} at ${timePart}`;
}

export default function CartDrawer() {
  const {
    isCartOpen,
    setIsCartOpen,
    cart,
    presets,
    quote,
    quoteError,
    quoteErrorCode,
    updateQuantity,
    removeFromCart,
    formatPrice,
    locationStatus,
    locationVerified,
    resolvingAddress,
    locationError,
    needsLegacyLocationConfirmation,
    googleMapsUnavailable,
    pendingGpsCoords,
    markGoogleMapsUnavailable,
    requestLocation,
    setManualLocation,
    confirmedLocation,
    address,
    fulfillmentMode,
    scheduledTime,
  } = useCart();

  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [showAddressSearch, setShowAddressSearch] = useState(false);
  const [isEditingManualAddress, setIsEditingManualAddress] = useState(false);
  const pathname = usePathname();

  // Escape to close + lock page scroll while the drawer is open
  useEffect(() => {
    if (!isCartOpen) return;
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && setIsCartOpen(false);
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [isCartOpen, setIsCartOpen]);

  // Never render cart drawer in admin or ops portals
  if (pathname?.startsWith("/mshsuper") || pathname?.startsWith("/ops"))
    return null;
  if (!isCartOpen && !isCheckoutOpen) return null;

  const cartEntries = Object.entries(cart).filter(([_, line]) => line.qty > 0);
  const itemCount = cartEntries.reduce((s, [_, l]) => s + l.qty, 0);

  const isOutOfZone = locationStatus === "out_of_zone";
  const isOperationallyClosed =
    quoteErrorCode === "KITCHEN_PAUSED" ||
    quoteErrorCode === "ORDERING_PAUSED" ||
    ["KITCHEN_PAUSED", "ORDERING_PAUSED"].some((k) => quoteError.includes(k));
  const isClosestKitchenActive =
    Boolean(quote) && !quoteError && !isOperationallyClosed && !isOutOfZone;

  // Checkout requires a verified (lat, lng, address) pair from Google GPS reverse-geocode or Search address
  const hasConfirmedLocation =
    locationVerified &&
    !resolvingAddress &&
    (locationStatus === "granted" || locationStatus === "out_of_zone");
  const canCheckout =
    cartEntries.length > 0 && !isOperationallyClosed && hasConfirmedLocation;
  const needsLocation = !hasConfirmedLocation;

  const showLocationBanner =
    cartEntries.length > 0 &&
    (resolvingAddress ||
      ["requesting", "denied", "unavailable", "out_of_zone"].includes(
        locationStatus,
      ) ||
      (needsLegacyLocationConfirmation && !locationVerified));

  function openCheckout() {
    if (!hasConfirmedLocation) return;
    setIsCheckoutOpen(true);
    setIsCartOpen(false);
  }

  function handleAddressSelected(loc: ConfirmedLocation) {
    setManualLocation(loc.lat, loc.lng, loc.address, loc.source);
    setShowAddressSearch(false);
    setIsEditingManualAddress(false);
  }

  const banners = {
    requesting: {
      icon: LocateFixed,
      tone: "bg-amber-50 text-amber-900 ring-amber-200",
      title: "Finding your location…",
      body: "Allow location access in your browser so we can find your street address and price delivery.",
      action: "Search address",
      allowRetryGps: false,
    },
    resolving: {
      icon: Loader2,
      tone: "bg-amber-50 text-amber-900 ring-amber-200",
      title: "Confirming your street address…",
      body: "Matching your location with Google to auto-fill your delivery address.",
      action: null,
      allowRetryGps: false,
    },
    denied: {
      icon: MapPinOff,
      tone: "bg-red-50 text-red-900 ring-red-200",
      title: "Location access denied",
      body: "Use Search address to find and confirm your delivery address.",
      action: "Search address",
      allowRetryGps: false,
    },
    unavailable: {
      icon: AlertTriangle,
      tone: "bg-red-50 text-red-900 ring-red-200",
      title: "Could not detect your address",
      body:
        locationError ||
        "This device can't share its location. Use Search address instead.",
      action: "Search address",
      allowRetryGps: false,
    },
    out_of_zone: {
      icon: Globe,
      tone: "bg-orange-50 text-orange-900 ring-orange-200",
      title: "Outside our direct delivery zone",
      body: googleMapsUnavailable
        ? "We don't deliver to your current location yet."
        : "Use Search address to choose a delivery address inside our service area.",
      action: googleMapsUnavailable ? null : "Search address",
      allowRetryGps: false,
    },
    reconfirm: {
      icon: MapPin,
      tone: "bg-amber-50 text-amber-900 ring-amber-200",
      title: "Confirm your delivery address",
      body: "Please confirm your address once using your current location or Search address.",
      action: "Search address",
      allowRetryGps: true,
    },
  } as const;

  type BannerKey = keyof typeof banners;
  const bannerKey: BannerKey | null = resolvingAddress
    ? "resolving"
    : locationStatus === "requesting" ||
        locationStatus === "denied" ||
        locationStatus === "unavailable" ||
        locationStatus === "out_of_zone"
      ? locationStatus
      : needsLegacyLocationConfirmation && !locationVerified
        ? "reconfirm"
        : null;
  const banner = bannerKey ? banners[bannerKey] : null;

  return (
    <>
      {isCartOpen && (
        <div className="fixed inset-0 z-[60] flex justify-end">
          <div
            onClick={() => setIsCartOpen(false)}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm"
          />

          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Your cart"
            className="relative z-10 flex h-full w-full max-w-md flex-col bg-white text-neutral-900 shadow-2xl sm:rounded-l-[32px]"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-full bg-[#e31b23]/10 text-[#e31b23]">
                  <ShoppingBag className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black leading-tight tracking-tight">
                    Your cart
                  </h2>
                  <p className="text-xs text-neutral-500">
                    {itemCount > 0
                      ? `${itemCount} item${itemCount === 1 ? "" : "s"}`
                      : "Nothing here yet"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsCartOpen(false)}
                aria-label="Close cart"
                className="grid h-10 w-10 place-items-center rounded-full bg-neutral-100 text-neutral-600 transition hover:bg-neutral-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-4 sm:px-6">
              {cartEntries.length > 0 &&
                ((fulfillmentMode === "NOW" && isClosestKitchenActive) ||
                  (fulfillmentMode === "PRE_ORDER" &&
                    !isOperationallyClosed &&
                    !isOutOfZone)) && (
                  <div className="flex items-center justify-between gap-2">
                    {fulfillmentMode === "NOW" ? (
                      <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                        Kitchen Open
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                        <Clock className="h-3.5 w-3.5" />
                        Pre-order, opens {formatPreOrderOpening(scheduledTime)}
                      </span>
                    )}
                  </div>
                )}

              {cartEntries.length > 0 &&
                googleMapsUnavailable &&
                (!hasConfirmedLocation ||
                  (isEditingManualAddress && Boolean(confirmedLocation))) && (
                  <ManualAddressFallback
                    key={
                      isEditingManualAddress && confirmedLocation
                        ? `edit-${confirmedLocation.lat}-${confirmedLocation.lng}-${confirmedLocation.address}`
                        : "new-fallback"
                    }
                    gpsCoords={
                      isEditingManualAddress && confirmedLocation
                        ? {
                            lat: confirmedLocation.lat,
                            lng: confirmedLocation.lng,
                          }
                        : pendingGpsCoords
                    }
                    initialValue={
                      isEditingManualAddress && confirmedLocation
                        ? confirmedLocation.address
                        : ""
                    }
                    isRequestingGps={
                      !isEditingManualAddress &&
                      locationStatus === "requesting"
                    }
                    gpsError={isEditingManualAddress ? "" : locationError}
                    onRequestLocation={requestLocation}
                    onConfirm={handleAddressSelected}
                    onCancel={
                      isEditingManualAddress
                        ? () => setIsEditingManualAddress(false)
                        : undefined
                    }
                  />
                )}

              {showLocationBanner &&
                !showAddressSearch &&
                banner &&
                (!googleMapsUnavailable || bannerKey === "out_of_zone") && (
                  <div
                    className={`flex items-start gap-3 rounded-2xl p-4 ring-1 ${banner.tone}`}
                  >
                    <banner.icon
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        bannerKey === "resolving" ? "animate-spin" : ""
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">{banner.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed opacity-80">
                        {banner.body}
                      </p>
                      {(banner.action || banner.allowRetryGps) && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {banner.action && (
                            <button
                              type="button"
                              onClick={() => setShowAddressSearch(true)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#e31b23] shadow-sm transition hover:bg-neutral-50"
                            >
                              <Search className="h-3.5 w-3.5" />
                              {banner.action}
                            </button>
                          )}
                          {banner.allowRetryGps && (
                            <button
                              type="button"
                              onClick={requestLocation}
                              className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-xs font-semibold text-neutral-700 ring-1 ring-neutral-200 transition hover:bg-white"
                            >
                              <LocateFixed className="h-3.5 w-3.5" />
                              Use my location
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

              {showAddressSearch && !googleMapsUnavailable && (
                <div className="space-y-2.5 rounded-2xl bg-neutral-50 p-3.5 ring-1 ring-neutral-200">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-neutral-800">
                      Search address
                    </p>
                    {locationStatus !== "denied" &&
                      locationStatus !== "requesting" &&
                      !resolvingAddress && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddressSearch(false);
                            requestLocation();
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#e31b23] hover:underline"
                        >
                          <LocateFixed className="h-3 w-3" />
                          Use my location
                        </button>
                      )}
                  </div>
                  <AddressSearch
                    autoFocus
                    onSelect={handleAddressSelected}
                    onCancel={() => setShowAddressSearch(false)}
                    onGoogleUnavailable={(code) => {
                      setShowAddressSearch(false);
                      markGoogleMapsUnavailable(code);
                    }}
                    helperText="Type your street, estate, or area and select a suggestion."
                  />
                </div>
              )}

              {hasConfirmedLocation &&
                (!showAddressSearch || googleMapsUnavailable) &&
                !(googleMapsUnavailable && isEditingManualAddress) &&
                cartEntries.length > 0 && (
                  <div className="rounded-2xl bg-neutral-50 p-3.5 ring-1 ring-neutral-200/70 space-y-2">
                    <div className="flex items-start gap-2.5">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#e31b23]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                          Delivery address
                        </p>
                        <p className="break-words text-sm font-semibold text-neutral-900">
                          {address}
                        </p>
                      </div>
                    </div>
                    {googleMapsUnavailable ? (
                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => setIsEditingManualAddress(true)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-neutral-200 transition hover:bg-neutral-50"
                        >
                          <Pencil className="h-3 w-3" /> Edit address
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <span className="text-xs font-medium text-neutral-500">
                          Is this right?
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAddressSearch(true)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#e31b23] ring-1 ring-neutral-200 transition hover:bg-neutral-50"
                        >
                          <Search className="h-3 w-3" /> Use a different address
                        </button>
                      </div>
                    )}
                  </div>
                )}

              {cartEntries.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-4 py-20 text-center">
                  <div className="grid h-16 w-16 place-items-center rounded-full bg-neutral-100">
                    <ChefHat className="h-7 w-7 text-neutral-400" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-base font-bold">Your cart is empty</p>
                    <p className="mx-auto max-w-xs text-sm text-neutral-500">
                      Tap any dish on the menu to customise it and add it here.
                    </p>
                  </div>
                  <button
                    onClick={() => setIsCartOpen(false)}
                    className="rounded-full bg-neutral-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-700"
                  >
                    Browse the menu
                  </button>
                </div>
              ) : (
                <>
                  <ul className="space-y-3">
                    {cartEntries.map(([lineKey, line]) => {
                      const preset = presets.find((p) => p.id === line.presetId);
                      if (!preset) return null;
                      const extrasTotal = line.extras.reduce(
                        (s, e) => s + e.priceKobo,
                        0,
                      );
                      const unitTotal = preset.priceKobo + extrasTotal;
                      const prepLabel = formatPrepOptionsLabel(line.options);

                      return (
                        <li
                          key={lineKey}
                          className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-neutral-200"
                        >
                          <img
                            src={preset.imageUrl}
                            alt={preset.name}
                            className="h-20 w-20 shrink-0 rounded-xl object-cover"
                          />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="line-clamp-1 text-sm font-bold">
                                  {preset.name}
                                </p>
                                <p className="text-xs text-neutral-500">
                                  {formatPrice(unitTotal)} each
                                </p>
                              </div>
                              <button
                                onClick={() => removeFromCart(lineKey)}
                                aria-label={`Remove ${preset.name}`}
                                className="rounded-full p-1.5 text-neutral-300 transition hover:bg-red-50 hover:text-[#e31b23]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            {prepLabel && (
                              <p className="mt-1 text-[11px] font-medium text-neutral-600 leading-snug">
                                {prepLabel}
                              </p>
                            )}

                            {line.extras.length > 0 && (
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-neutral-500">
                                {line.extras
                                  .map((ex) => `+ ${ex.name}`)
                                  .join(", ")}
                              </p>
                            )}

                            <div className="mt-auto flex items-center justify-between pt-2">
                              <div className="flex items-center rounded-full bg-neutral-100 p-0.5">
                                <button
                                  onClick={() => updateQuantity(lineKey, -1)}
                                  aria-label="Decrease quantity"
                                  className="grid h-7 w-7 place-items-center rounded-full text-neutral-700 transition hover:bg-white active:scale-90"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="w-6 text-center text-sm font-black tabular-nums">
                                  {line.qty}
                                </span>
                                <button
                                  onClick={() => updateQuantity(lineKey, 1)}
                                  aria-label="Increase quantity"
                                  className="grid h-7 w-7 place-items-center rounded-full text-neutral-700 transition hover:bg-white active:scale-90"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <span className="text-sm font-black tabular-nums">
                                {formatPrice(unitTotal * line.qty)}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {isOperationallyClosed && quoteError && (
                    <div className="flex items-start gap-2 rounded-2xl bg-red-50 p-3.5 text-xs font-medium leading-relaxed text-red-700 ring-1 ring-red-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {quoteError}
                    </div>
                  )}

                  {isOutOfZone && quoteError && (
                    <div className="flex items-start gap-2 rounded-2xl bg-orange-50 p-3.5 text-xs font-medium leading-relaxed text-orange-700 ring-1 ring-orange-200">
                      <Globe className="mt-0.5 h-4 w-4 shrink-0" />
                      {quoteError}
                    </div>
                  )}

                  {!isOperationallyClosed && !isOutOfZone && quoteError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-2xl bg-red-50 p-3.5 text-xs font-medium leading-relaxed text-red-700 ring-1 ring-red-200"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {quoteError}
                    </div>
                  )}

                  {quote && (
                    <dl className="space-y-2.5 rounded-2xl bg-neutral-50 p-4 text-sm ring-1 ring-neutral-200/70">
                      <div className="flex justify-between text-neutral-500">
                        <dt>Subtotal</dt>
                        <dd className="tabular-nums">
                          {quote.subtotalFormatted ||
                            formatPrice(quote.subtotalKobo)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between text-neutral-500">
                        <dt>
                          Delivery
                          {quote.deliveryDistanceKm
                            ? ` (${quote.deliveryDistanceKm} km)`
                            : ""}
                        </dt>
                        <dd className="flex items-center gap-2 tabular-nums">
                          {quote.deliveryFeeKobo === 0 && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                              Free
                            </span>
                          )}
                          <span>
                            {quote.deliveryFeeFormatted ||
                              formatPrice(quote.deliveryFeeKobo)}
                          </span>
                        </dd>
                      </div>
                      <div className="flex justify-between border-t border-neutral-200 pt-2.5 text-base font-black">
                        <dt>Total</dt>
                        <dd className="tabular-nums text-[#e31b23]">
                          {quote.grandTotalFormatted ||
                            formatPrice(quote.grandTotalKobo)}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {!quote && !quoteError && hasConfirmedLocation && (
                    <div className="flex items-center gap-2 py-1 text-xs text-neutral-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Calculating delivery fee…
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            {cartEntries.length > 0 && (
              <div className="shrink-0 space-y-2.5 border-t border-neutral-100 bg-white p-4 sm:p-5">
                <button
                  onClick={
                    needsLocation
                      ? googleMapsUnavailable
                        ? pendingGpsCoords
                          ? undefined
                          : requestLocation
                        : () => setShowAddressSearch(true)
                      : openCheckout
                  }
                  disabled={
                    resolvingAddress
                      ? true
                      : needsLocation
                        ? googleMapsUnavailable
                          ? Boolean(pendingGpsCoords) ||
                            locationStatus === "requesting"
                          : false
                        : !canCheckout
                  }
                  className="flex h-14 w-full items-center justify-between rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {resolvingAddress ? (
                    <span className="flex w-full items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" /> Confirming
                      your address…
                    </span>
                  ) : needsLocation ? (
                    googleMapsUnavailable ? (
                      pendingGpsCoords ? (
                        <span className="flex w-full items-center justify-center gap-2">
                          <MapPin className="h-4 w-4" /> Enter delivery address
                          above
                        </span>
                      ) : (
                        <span className="flex w-full items-center justify-center gap-2">
                          <LocateFixed className="h-4 w-4" /> Allow location
                          access
                        </span>
                      )
                    ) : (
                      <span className="flex w-full items-center justify-center gap-2">
                        <Search className="h-4 w-4" /> Search address
                      </span>
                    )
                  ) : (
                    <>
                      <span>
                        {isOutOfZone ? "Continue to checkout" : "Checkout"}
                      </span>
                      <span className="flex items-center gap-2 font-black tabular-nums">
                        {quote && !isOutOfZone
                          ? formatPrice(quote.grandTotalKobo)
                          : null}
                        <ArrowRight className="h-4 w-4" />
                      </span>
                    </>
                  )}
                </button>

                {needsLocation && !resolvingAddress && (
                  <p className="text-center text-xs text-neutral-500">
                    Confirm your delivery address before checking out.
                  </p>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {isCheckoutOpen && (
        <CheckoutModal
          onClose={() => setIsCheckoutOpen(false)}
          onSuccess={() => setIsCheckoutOpen(false)}
        />
      )}
    </>
  );
}
