"use client";

import { useEffect, useState } from "react";

const SLA_TICK_INTERVAL_MS = 1_000;

/**
 * Single shared 1-second client clock for SLA countdowns within a portal view.
 *
 * Behavior & safeguards:
 * - Hydration-safe: initializes to `null` during SSR and first client render,
 *   then captures the initial client timestamp asynchronously via microtask so
 *   React 19 never logs hydration warnings or synchronous effect setState warnings.
 * - Visibility-aware: pauses `setInterval` while `document.visibilityState === 'hidden'`
 *   to protect mobile rider battery, and immediately syncs `nowMs` on return.
 * - Auto-cap shutdown: when `stopAtMs` is provided (from `getMaxSlaCapMs`), the
 *   interval stops automatically once `Date.now() >= stopAtMs` so views containing
 *   only `Late 15m+` orders run zero timers.
 *
 * @param enabled - Whether active SLA timers are visible in the current view.
 * @param stopAtMs - Optional epoch ms when all active orders become static `Late 15m+`.
 */
export function useSlaClock(
  enabled: boolean,
  stopAtMs: number | null = null
): number | null {
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    function stopInterval() {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function hasReachedCap(currentMs: number): boolean {
      return stopAtMs !== null && currentMs >= stopAtMs;
    }

    function startInterval() {
      stopInterval();
      if (
        cancelled ||
        !enabled ||
        document.visibilityState === "hidden" ||
        hasReachedCap(Date.now())
      ) {
        return;
      }

      intervalId = setInterval(() => {
        if (cancelled) {
          stopInterval();
          return;
        }
        if (document.visibilityState === "hidden") {
          stopInterval();
          return;
        }
        const current = Date.now();
        setNowMs(current);
        if (hasReachedCap(current)) {
          stopInterval();
        }
      }, SLA_TICK_INTERVAL_MS);
    }

    function handleVisibilityChange() {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        stopInterval();
        return;
      }
      const current = Date.now();
      setNowMs(current);
      if (enabled && !hasReachedCap(current)) {
        startInterval();
      }
    }

    // Defer initial timestamp capture to a microtask so SSR hydration stays clean
    // and React 19's set-state-in-effect lint rule is satisfied.
    queueMicrotask(() => {
      if (cancelled) return;
      const current = Date.now();
      setNowMs(current);
      if (enabled && !hasReachedCap(current)) {
        startInterval();
      }
    });

    if (enabled) {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      stopInterval();
      if (enabled) {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [enabled, stopAtMs]);

  return nowMs;
}
