"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Maximum safe `setTimeout` delay safely below Node/browser 32-bit signed int
 * overflow (`2_147_483_647` ms ≈ 24.85 days). Longer sleeps re-arm in chunks.
 */
const MAX_SAFE_TIMEOUT_MS = 2_147_000_000;

export interface UsePollingOptions {
  /** Polling interval in milliseconds (e.g., 10_000 for Live Queue, 60_000 for Order History). */
  intervalMs: number;
  /** Activates polling when true; aborts in-flight requests and stops timers when false. */
  enabled: boolean;
  /** Runs an immediate fetch whenever `enabled` transitions to true (default: true). */
  fetchOnEnable?: boolean;
  /**
   * Optional ISO-8601 timestamp until which automatic background polling (interval
   * ticks, `visibilitychange` polls, and automatic enable polls) is paused so the
   * database can sleep overnight during closed kitchen hours. Manual `refresh()`
   * always remains operational.
   */
  pauseUntil?: string | null;
}

export interface UsePollingResult {
  /** True while a scheduled or manual poll request is currently in flight. */
  isRefreshing: boolean;
  /** Timestamp of the most recent successful fetch, or null before the first success. */
  lastUpdatedAt: Date | null;
  /** Non-blocking user-facing error from the most recent failed fetch; cleared on next success. */
  error: string | null;
  /** Triggers an immediate fetch. Pass `{ force: true }` to abort an active request and re-fetch. */
  refresh: (options?: { force?: boolean }) => Promise<void>;
  /** Clears the current error message without triggering a fetch. */
  clearError: () => void;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") {
    return true;
  }
  return err instanceof Error && err.name === "AbortError";
}

/**
 * Parses an ISO-8601 `pauseUntil` string into epoch milliseconds, returning
 * `null` when absent or unparseable.
 */
function parsePauseUntilMs(pauseUntil?: string | null): number | null {
  if (!pauseUntil || typeof pauseUntil !== "string") {
    return null;
  }
  const trimmed = pauseUntil.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Reusable polling hook with:
 * - `AbortController` cancellation on unmount, disable/tab-switch, or forced refresh
 * - In-flight overlap guard so slow network calls never pile up
 * - `document.visibilityState` pause while hidden and immediate refresh on tab focus
 * - `pauseUntil` closed-hours sleep that skips interval and `visibilitychange` polls
 *   until `pauseUntil` is reached via a single 32-bit-safe wake-up timer
 * - Monotonic sequence tracking so late-settling aborted requests never clobber fresh state
 */
export function usePolling(
  fetcher: (signal: AbortSignal) => Promise<void>,
  { intervalMs, enabled, fetchOnEnable = true, pauseUntil = null }: UsePollingOptions
): UsePollingResult {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetcherRef = useRef(fetcher);
  const pauseUntilRef = useRef<string | null>(pauseUntil ?? null);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    pauseUntilRef.current = pauseUntil ?? null;
  }, [pauseUntil]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (options?: { force?: boolean }) => {
    const force = Boolean(options?.force);

    // Overlap guard: skip scheduled ticks if a request is already in flight
    if (inFlightRef.current && !force) {
      return;
    }

    if (force && controllerRef.current) {
      controllerRef.current.abort();
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = true;

    const seq = ++requestSeqRef.current;
    if (mountedRef.current) {
      setIsRefreshing(true);
    }

    try {
      await fetcherRef.current(controller.signal);

      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        requestSeqRef.current !== seq
      ) {
        return;
      }

      setLastUpdatedAt(new Date());
      setError(null);
    } catch (err: unknown) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        isAbortError(err) ||
        requestSeqRef.current !== seq
      ) {
        return;
      }

      const message =
        err instanceof Error && err.message
          ? err.message
          : "Unable to refresh data. Please try again.";
      setError(message);
    } finally {
      if (requestSeqRef.current === seq) {
        inFlightRef.current = false;
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
        if (mountedRef.current) {
          setIsRefreshing(false);
        }
      }
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Lifecycle effect: runs initial fetch on enable (unless currently sleeping via pauseUntil)
  // and aborts any active request when disabled or unmounted.
  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
      return;
    }

    let cancelled = false;
    const pauseUntilMs = parsePauseUntilMs(pauseUntilRef.current);
    const isCurrentlyPaused =
      pauseUntilMs !== null && Date.now() < pauseUntilMs;

    if (
      fetchOnEnable &&
      !isCurrentlyPaused &&
      document.visibilityState !== "hidden"
    ) {
      // Defer to microtask to keep React 19 StrictMode clean and avoid synchronous setState in effect
      queueMicrotask(() => {
        if (!cancelled) {
          void refresh({ force: true });
        }
      });
    }

    return () => {
      cancelled = true;
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [enabled, fetchOnEnable, refresh]);

  // Scheduler effect: manages interval ticks, `visibilitychange` focus refreshes,
  // and the single 32-bit-safe `pauseUntil` wake-up timer without re-triggering
  // `fetchOnEnable` or aborting in-flight requests when `pauseUntil` updates.
  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let wakeTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const pauseUntilMs = parsePauseUntilMs(pauseUntil);

    function isPausedNow(): boolean {
      return pauseUntilMs !== null && Date.now() < pauseUntilMs;
    }

    function stopInterval() {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function stopWakeTimer() {
      if (wakeTimeoutId !== null) {
        clearTimeout(wakeTimeoutId);
        wakeTimeoutId = null;
      }
    }

    function startInterval() {
      stopInterval();
      if (cancelled || isPausedNow()) {
        return;
      }
      intervalId = setInterval(() => {
        if (cancelled || isPausedNow()) {
          stopInterval();
          return;
        }
        if (document.visibilityState === "visible") {
          void refresh({ force: false });
        }
      }, intervalMs);
    }

    function scheduleWakeUp() {
      stopWakeTimer();
      if (cancelled || pauseUntilMs === null) {
        return;
      }

      const remainingMs = pauseUntilMs - Date.now();
      if (remainingMs <= 0) {
        if (document.visibilityState === "visible") {
          void refresh({ force: false });
          startInterval();
        }
        return;
      }

      // Clamp below 32-bit signed max so long sleeps never overflow setTimeout
      const delayMs = Math.min(remainingMs, MAX_SAFE_TIMEOUT_MS);
      wakeTimeoutId = setTimeout(() => {
        wakeTimeoutId = null;
        if (cancelled) return;

        if (Date.now() < pauseUntilMs) {
          scheduleWakeUp();
          return;
        }

        if (document.visibilityState === "visible") {
          void refresh({ force: false });
          startInterval();
        }
      }, delayMs);
    }

    function handleVisibilityChange() {
      if (cancelled) return;

      if (document.visibilityState === "hidden") {
        stopInterval();
      } else if (document.visibilityState === "visible") {
        // While sleeping for closed hours, returning to the tab must NOT wake the DB
        if (isPausedNow()) {
          stopInterval();
          if (wakeTimeoutId === null) {
            scheduleWakeUp();
          }
          return;
        }

        // Refresh immediately upon returning to the tab and reset the interval window
        void refresh({ force: false });
        startInterval();
      }
    }

    if (isPausedNow()) {
      stopInterval();
      scheduleWakeUp();
    } else if (document.visibilityState !== "hidden") {
      startInterval();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      stopInterval();
      stopWakeTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled, intervalMs, pauseUntil, refresh]);

  return {
    isRefreshing,
    lastUpdatedAt,
    error,
    refresh,
    clearError,
  };
}
