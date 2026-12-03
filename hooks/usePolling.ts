"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface UsePollingOptions {
  /** Polling interval in milliseconds (e.g., 30_000 for Live Queue, 60_000 for Order History). */
  intervalMs: number;
  /** Activates polling when true; aborts in-flight requests and stops timers when false. */
  enabled: boolean;
  /** Runs an immediate fetch whenever `enabled` transitions to true (default: true). */
  fetchOnEnable?: boolean;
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
 * Reusable polling hook with:
 * - `AbortController` cancellation on unmount, disable/tab-switch, or forced refresh
 * - In-flight overlap guard so slow network calls never pile up
 * - `document.visibilityState` pause while hidden and immediate refresh on tab focus
 * - Monotonic sequence tracking so late-settling aborted requests never clobber fresh state
 */
export function usePolling(
  fetcher: (signal: AbortSignal) => Promise<void>,
  { intervalMs, enabled, fetchOnEnable = true }: UsePollingOptions
): UsePollingResult {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetcherRef = useRef(fetcher);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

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

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setInterval> | null = null;

    function stopTimer() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    function startTimer() {
      stopTimer();
      timerId = setInterval(() => {
        if (document.visibilityState === "visible") {
          void refresh({ force: false });
        }
      }, intervalMs);
    }

    function handleVisibilityChange() {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        stopTimer();
      } else if (document.visibilityState === "visible") {
        // Refresh immediately upon returning to the tab and reset the interval window
        void refresh({ force: false });
        startTimer();
      }
    }

    if (fetchOnEnable && document.visibilityState !== "hidden") {
      // Defer to microtask to keep React 19 StrictMode clean and avoid synchronous setState in effect
      queueMicrotask(() => {
        if (!cancelled) {
          void refresh({ force: true });
        }
      });
    }

    if (document.visibilityState !== "hidden") {
      startTimer();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [enabled, intervalMs, fetchOnEnable, refresh]);

  return {
    isRefreshing,
    lastUpdatedAt,
    error,
    refresh,
    clearError,
  };
}
