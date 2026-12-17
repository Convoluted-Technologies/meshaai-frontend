"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Loader2, MapPin, Search, X } from "lucide-react";
import {
  ConfirmedLocation,
  GoogleAutocompleteSessionToken,
  GoogleMapsError,
  GoogleMapsErrorCode,
  PlaceSuggestionItem,
  createPlacesSessionToken,
  fetchAddressSuggestions,
  isGoogleMapsKeyConfigured,
  isGoogleMapsUnavailableError,
  resolvePlaceSuggestion,
} from "@/lib/googleMaps";

export interface AddressSearchProps {
  /** Called only when the customer selects a verified Google Places suggestion. */
  onSelect: (location: ConfirmedLocation) => void;
  /** Optional cancel handler (e.g. closing an inline search panel). */
  onCancel?: () => void;
  /** Called if Google Maps/Places becomes unavailable so the parent can activate fallback mode. */
  onGoogleUnavailable?: (code: GoogleMapsErrorCode) => void;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  /** External error message (e.g. reverse geocoding failure). */
  errorMessage?: string;
  /** Optional helper line rendered beneath the input when idle. */
  helperText?: string;
}

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 3;

/**
 * Google Places API (New) address search box.
 *
 * - Debounces keystrokes and ignores stale out-of-order responses.
 * - Uses one `AutocompleteSessionToken` per search session (typing -> selecting one place).
 * - Never treats free text as a confirmed address; `onSelect` fires strictly after
 *   a suggestion is chosen and resolved via `place.fetchFields`.
 * - Renders suggestions inline in a high-z-index panel so bottom-sheet modals
 *   on 320px/375px/430px viewports never clip results.
 */
export default function AddressSearch({
  onSelect,
  onCancel,
  onGoogleUnavailable,
  placeholder = "Search street, estate, or area…",
  disabled = false,
  autoFocus = false,
  invalid = false,
  errorMessage = "",
  helperText = "",
}: AddressSearchProps) {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestionItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [resolvingPlaceId, setResolvingPlaceId] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [touchedWithoutSelect, setTouchedWithoutSelect] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [internalError, setInternalError] = useState<string>("");

  // One Places session token per search session; cleared after selection or input clear
  const sessionTokenRef = useRef<GoogleAutocompleteSessionToken | null>(null);
  // Monotonic sequence counter to discard out-of-date async autocomplete responses
  const searchSeqRef = useRef<number>(0);

  useEffect(() => {
    if (autoFocus && inputRef.current && !disabled) {
      inputRef.current.focus();
    }
  }, [autoFocus, disabled]);

  useEffect(() => {
    const trimmed = query.trim();

    if (!isGoogleMapsKeyConfigured() || trimmed.length < MIN_QUERY_LENGTH) {
      return;
    }

    const requestSeq = ++searchSeqRef.current;

    const timer = window.setTimeout(async () => {
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = await createPlacesSessionToken();
        }
        if (requestSeq !== searchSeqRef.current) return;

        const results = await fetchAddressSuggestions(
          trimmed,
          sessionTokenRef.current
        );
        if (requestSeq !== searchSeqRef.current) return;

        setSuggestions(results);
        setHasSearched(true);
        setActiveIndex(results.length > 0 ? 0 : -1);
      } catch (err: unknown) {
        if (requestSeq !== searchSeqRef.current) return;
        setSuggestions([]);
        setHasSearched(false);
        if (isGoogleMapsUnavailableError(err)) {
          const code = (err as GoogleMapsError).code;
          console.warn("[AddressSearch] Google Places unavailable:", code, err);
          setInternalError("");
          onGoogleUnavailable?.(code);
          return;
        }
        const msg =
          err instanceof GoogleMapsError || err instanceof Error
            ? err.message
            : "Unable to load address suggestions right now. Please try again.";
        setInternalError(msg);
      } finally {
        if (requestSeq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, onGoogleUnavailable]);

  function handleQueryChange(nextValue: string) {
    setQuery(nextValue);
    setTouchedWithoutSelect(false);

    if (!isGoogleMapsKeyConfigured()) {
      setSuggestions([]);
      setIsSearching(false);
      setHasSearched(false);
      setInternalError("");
      console.warn(
        "[AddressSearch] MISSING_API_KEY: NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not set."
      );
      onGoogleUnavailable?.("MISSING_API_KEY");
      return;
    }

    const trimmed = nextValue.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      searchSeqRef.current += 1;
      setSuggestions([]);
      setIsSearching(false);
      setHasSearched(false);
      setActiveIndex(-1);
      setInternalError("");
      if (trimmed.length === 0) {
        sessionTokenRef.current = null;
      }
      return;
    }

    setIsSearching(true);
    setInternalError("");
  }

  async function handleSelectSuggestion(item: PlaceSuggestionItem) {
    if (disabled || resolvingPlaceId) return;

    // Invalidate any pending autocomplete debounce
    searchSeqRef.current += 1;
    setIsSearching(false);
    setResolvingPlaceId(item.placeId);
    setInternalError("");

    try {
      const confirmed = await resolvePlaceSuggestion(item);
      // Session token is consumed by fetchFields; reset for any future search
      sessionTokenRef.current = null;
      setQuery("");
      setSuggestions([]);
      setHasSearched(false);
      setTouchedWithoutSelect(false);
      setActiveIndex(-1);
      onSelect(confirmed);
    } catch (err: unknown) {
      if (isGoogleMapsUnavailableError(err)) {
        const code = (err as GoogleMapsError).code;
        console.warn("[AddressSearch] Place details unavailable:", code, err);
        setInternalError("");
        onGoogleUnavailable?.(code);
        return;
      }
      const msg =
        err instanceof GoogleMapsError || err instanceof Error
          ? err.message
          : "Could not confirm that address. Please choose another suggestion.";
      setInternalError(msg);
    } finally {
      setResolvingPlaceId(null);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      if (suggestions.length > 0) {
        e.stopPropagation();
        setSuggestions([]);
        setActiveIndex(-1);
      } else if (onCancel) {
        e.stopPropagation();
        onCancel();
      }
      return;
    }

    if (suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = suggestions[activeIndex >= 0 ? activeIndex : 0];
      if (target) {
        void handleSelectSuggestion(target);
      }
    }
  }

  const visibleError = internalError || errorMessage;
  const isResolving = Boolean(resolvingPlaceId);
  const showDropdown =
    !isResolving &&
    (suggestions.length > 0 ||
      (hasSearched &&
        !isSearching &&
        !internalError &&
        query.trim().length >= MIN_QUERY_LENGTH));

  const ringCls =
    invalid || Boolean(visibleError)
      ? "bg-red-50/40 ring-2 ring-[#e31b23]/70 focus-within:bg-white focus-within:ring-[#e31b23]"
      : "bg-neutral-50 ring-1 ring-neutral-200 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#e31b23]/50";

  return (
    <div className="relative z-[90] space-y-2">
      <div
        className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 transition ${ringCls} ${
          disabled ? "opacity-60" : ""
        }`}
      >
        {isSearching || isResolving ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e31b23]" />
        ) : (
          <Search className="h-4 w-4 shrink-0 text-neutral-400" />
        )}

        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-invalid={invalid || Boolean(visibleError)}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={query}
          disabled={disabled || isResolving || !isGoogleMapsKeyConfigured()}
          onChange={(e) => handleQueryChange(e.target.value)}
          onBlur={() => {
            if (query.trim().length > 0 && !isResolving) {
              setTouchedWithoutSelect(true);
            }
          }}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 bg-transparent text-sm text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed"
        />

        {query && !isResolving && !disabled && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSuggestions([]);
              setHasSearched(false);
              setTouchedWithoutSelect(false);
              setInternalError("");
              sessionTokenRef.current = null;
              inputRef.current?.focus();
            }}
            aria-label="Clear address search"
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-neutral-400 transition hover:bg-neutral-200/70 hover:text-neutral-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isResolving && (
        <div className="flex items-center gap-2 rounded-xl bg-neutral-50 px-3 py-2.5 text-xs font-medium text-neutral-600 ring-1 ring-neutral-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e31b23]" />
          Confirming delivery address…
        </div>
      )}

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Address suggestions"
          className="relative z-[90] overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-neutral-200"
        >
          {suggestions.length > 0 ? (
            <ul className="max-h-56 divide-y divide-neutral-100 overflow-y-auto">
              {suggestions.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={item.placeId} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      // Use onMouseDown preventDefault so blur does not dismiss before click
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleSelectSuggestion(item)}
                      className={`flex min-h-[44px] w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition ${
                        isActive
                          ? "bg-[#e31b23]/5 text-neutral-900"
                          : "bg-white text-neutral-800 hover:bg-neutral-50"
                      }`}
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#e31b23]" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-xs font-bold leading-snug text-neutral-900 sm:text-sm">
                          {item.mainText}
                        </span>
                        {item.secondaryText && (
                          <span className="mt-0.5 block break-words text-[11px] leading-snug text-neutral-500">
                            {item.secondaryText}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-3.5 py-3 text-xs text-neutral-500">
              No matching addresses found. Try adding your street, estate, or area name.
            </div>
          )}

          <div className="flex items-center justify-between border-t border-neutral-100 bg-neutral-50/80 px-3 py-1.5 text-[10px] text-neutral-400">
            <span>Select a suggestion to confirm</span>
            <span className="font-medium">Powered by Google</span>
          </div>
        </div>
      )}

      {visibleError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2.5 text-xs font-medium leading-relaxed text-[#e31b23] ring-1 ring-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{visibleError}</span>
        </div>
      )}

      {!visibleError && touchedWithoutSelect && !showDropdown && !isSearching && (
        <p className="text-xs font-medium text-amber-700">
          Select an address from the suggestions to confirm your delivery location.
        </p>
      )}

      {!visibleError && !touchedWithoutSelect && helperText && !showDropdown && (
        <p className="text-xs text-neutral-500">{helperText}</p>
      )}

      {onCancel && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={isResolving}
            className="text-xs font-semibold text-neutral-500 transition hover:text-neutral-800 disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
