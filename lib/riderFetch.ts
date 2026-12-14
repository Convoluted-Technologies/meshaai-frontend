"use client";

/**
 * lib/riderFetch.ts
 * Dedicated client-side fetch wrapper for `/api/rider/*` endpoints.
 *
 * Security & Lifecycle Guarantees:
 * - Strictly isolated from customer `localStorage` tokens and `admin_token` cookies.
 * - Authenticates exclusively via same-origin `httpOnly` rider cookies (`credentials: 'same-origin'`);
 *   no rider JWT or refresh token is ever stored in or read from `localStorage`.
 * - Deduplicates concurrent `401 Unauthorized` responses into a single in-flight
 *   `POST /api/rider/auth/refresh` call (single-flight refresh).
 * - Retries each original request at most once after refresh succeeds (abort-safe).
 * - Never classifies a pool `401` as "deactivated" directly:
 *   1. On `401` from a pool call, refreshes once via `/api/rider/auth/refresh`, then retries once.
 *   2. If refresh fails with `403 RIDER_INACTIVE`, clears client metadata and redirects once
 *      to `/rider/login?deactivated=1` (cookies already cleared by refresh BFF).
 *   3. If refresh fails with `401` (`INVALID_REFRESH_TOKEN`) OR the retried call still returns `401`,
 *      clears rider cookies (`POST /api/rider/auth/logout` when needed) and redirects once to
 *      `/rider/login?expired=1` ("Your session has ended. Please log in again.").
 * - On transient `5xx` or offline refresh errors, preserves session metadata so
 *   riders on flaky mobile networks aren't needlessly signed out.
 */

import type { RiderProfile } from "@/lib/types";

export const RIDER_PROFILE_STORAGE_KEY = "rider_profile";

const RIDER_REFRESH_ENDPOINT = "/api/rider/auth/refresh";
const RIDER_LOGOUT_ENDPOINT = "/api/rider/auth/logout";
const RIDER_EXPIRED_REDIRECT = "/rider/login?expired=1";
const RIDER_DEACTIVATED_REDIRECT = "/rider/login?deactivated=1";

export interface RiderFetchOptions extends RequestInit {
  /** Skip automatic 401 refresh & retry (e.g., for explicit auth probes). */
  skipAuthRefresh?: boolean;
  /** Optional custom handler invoked once on unrecoverable 401/403 instead of redirecting. */
  onUnauthorized?: () => void;
}

export type RiderRefreshResult =
  | { ok: true; rider: RiderProfile | null }
  | { ok: false; expired: boolean; deactivated: boolean; code?: string };

/**
 * Module-scoped single-flight refresh promise shared across all concurrent
 * `/api/rider/*` requests in this tab. Cleared in `finally` when settled.
 */
let inFlightRiderRefresh: Promise<RiderRefreshResult> | null = null;

/**
 * Prevents multiple concurrent 401 failures from firing duplicate redirects
 * when a shared refresh promise settles as expired or deactivated.
 */
let riderUnauthorizedTriggered = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function extractErrorCode(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined;
  if (typeof data.code === "string" && data.code.trim()) {
    return data.code.trim();
  }
  if (typeof data.errorCode === "string" && data.errorCode.trim()) {
    return data.errorCode.trim();
  }
  return undefined;
}

/**
 * Extracts strictly non-sensitive `RiderProfile` metadata from an untrusted payload.
 * Guarantees that any accidental `accessToken`, `refreshToken`, `token`, `role`, or
 * `username` fields are stripped before persisting or rendering.
 */
export function sanitizeRiderProfile(raw: unknown): RiderProfile | null {
  if (!isRecord(raw)) return null;

  const firstName =
    typeof raw.firstName === "string" ? raw.firstName.trim() : "";
  const lastName = typeof raw.lastName === "string" ? raw.lastName.trim() : "";
  const phone = typeof raw.phone === "string" ? raw.phone.trim() : "";
  const email = typeof raw.email === "string" ? raw.email.trim() : "";

  // Require at least a name or phone to treat the metadata as a valid profile
  if (!firstName && !phone) return null;

  const id = toFiniteNumber(raw.id) ?? 0;
  const kitchenId = toFiniteNumber(raw.kitchenId) ?? 0;

  return {
    id,
    firstName,
    lastName,
    phone,
    email,
    kitchenId,
  };
}

/**
 * Reads cached non-sensitive `RiderProfile` metadata from `localStorage`.
 */
export function getStoredRiderProfile(): RiderProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(RIDER_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return sanitizeRiderProfile(parsed);
  } catch {
    return null;
  }
}

/**
 * Persists sanitized, non-sensitive `RiderProfile` metadata in `localStorage`.
 */
export function storeRiderProfile(profile: RiderProfile): void {
  if (typeof window === "undefined") return;
  const sanitized = sanitizeRiderProfile(profile);
  if (!sanitized) return;
  try {
    localStorage.setItem(RIDER_PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota or private-browsing exceptions
  }
}

/**
 * Removes only the rider's client-side `rider_profile` metadata.
 * Deliberately never touches customer (`Meeshaai_*`) or admin/OPS storage keys.
 */
export function clearClientRiderSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(RIDER_PROFILE_STORAGE_KEY);
  } catch {
    // Ignore storage exceptions
  }
}

/**
 * Resets the single-fire unauthorized redirect guard after a successful login.
 */
export function resetRiderSessionGuard(): void {
  riderUnauthorizedTriggered = false;
}

/**
 * Executes a single-flight `POST /api/rider/auth/refresh` call.
 * Concurrent callers share the exact same in-flight promise.
 */
export async function refreshRiderSession(): Promise<RiderRefreshResult> {
  if (!inFlightRiderRefresh) {
    inFlightRiderRefresh = (async (): Promise<RiderRefreshResult> => {
      try {
        const res = await fetch(RIDER_REFRESH_ENDPOINT, {
          method: "POST",
          credentials: "same-origin",
        });

        const data: unknown = await res.json().catch(() => ({}));

        if (!res.ok) {
          const code = extractErrorCode(data);
          // Only explicit `403 RIDER_INACTIVE` triggers the deactivated message.
          const deactivated = res.status === 403 && code === "RIDER_INACTIVE";
          // 400/401/other-403 indicates an expired or revoked session (cookies cleared by BFF);
          // 5xx indicates a transient backend wakeup where cookies were preserved.
          const expired =
            !deactivated &&
            (res.status === 400 || res.status === 401 || res.status === 403);
          return { ok: false, expired, deactivated, ...(code ? { code } : {}) };
        }

        let rider: RiderProfile | null = null;
        if (isRecord(data) && data.rider) {
          rider = sanitizeRiderProfile(data.rider);
          if (rider) {
            storeRiderProfile(rider);
          }
        }

        riderUnauthorizedTriggered = false;
        return { ok: true, rider };
      } catch {
        // Network error / offline: treat as transient rather than expired
        return { ok: false, expired: false, deactivated: false };
      } finally {
        inFlightRiderRefresh = null;
      }
    })();
  }

  return inFlightRiderRefresh;
}

async function handleRiderSessionEnded(
  reason: "expired" | "deactivated",
  clearServerCookies: boolean,
  onUnauthorized?: () => void
): Promise<void> {
  if (riderUnauthorizedTriggered) return;
  riderUnauthorizedTriggered = true;

  clearClientRiderSession();

  if (clearServerCookies) {
    try {
      await fetch(RIDER_LOGOUT_ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
      });
    } catch {
      // Proceed with redirect even if logout cleanup fails on the network
    }
  }

  if (onUnauthorized) {
    onUnauthorized();
    return;
  }

  if (typeof window !== "undefined") {
    window.location.replace(
      reason === "deactivated"
        ? RIDER_DEACTIVATED_REDIRECT
        : RIDER_EXPIRED_REDIRECT
    );
  }
}

function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Calls `POST /api/rider/auth/logout` to expire both `httpOnly` rider cookies
 * locally, clears `rider_profile` metadata, and resets the redirect guard.
 */
export async function logoutRiderSession(): Promise<void> {
  try {
    await fetch(RIDER_LOGOUT_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
    });
  } catch {
    // Proceed with client cleanup even if the network request fails
  } finally {
    clearClientRiderSession();
    riderUnauthorizedTriggered = false;
  }
}

/**
 * Authenticated same-origin fetch wrapper for `/api/rider/*` routes.
 */
export async function riderFetch(
  input: RequestInfo | URL,
  init: RiderFetchOptions = {}
): Promise<Response> {
  const { skipAuthRefresh = false, onUnauthorized, ...fetchInit } = init;

  const requestInit: RequestInit = {
    ...fetchInit,
    credentials: "same-origin",
  };

  // Clone Request inputs before the first fetch so body streams remain reusable on retry
  const retryInput =
    typeof Request !== "undefined" && input instanceof Request
      ? input.clone()
      : input;

  const response = await fetch(input, requestInit);

  if (response.status !== 401 || skipAuthRefresh) {
    return response;
  }

  // Respect caller cancellation before initiating refresh
  if (fetchInit.signal?.aborted) {
    return response;
  }

  const refreshResult = await refreshRiderSession();

  // Caller may have aborted (e.g., tab switch or unmount) while refresh was in flight
  if (fetchInit.signal?.aborted) {
    throw createAbortError();
  }

  if (!refreshResult.ok) {
    if (refreshResult.deactivated) {
      await handleRiderSessionEnded("deactivated", false, onUnauthorized);
    } else if (refreshResult.expired) {
      await handleRiderSessionEnded("expired", false, onUnauthorized);
    }
    return response;
  }

  // Retry the original request exactly once using the rotated httpOnly cookies
  const retryResponse = await fetch(retryInput, requestInit);

  if (retryResponse.status === 401 && !fetchInit.signal?.aborted) {
    // Retry still returned 401 after refresh: clear server cookies too and show session-ended
    await handleRiderSessionEnded("expired", true, onUnauthorized);
  }

  return retryResponse;
}
