"use client";

/**
 * lib/adminFetch.ts
 * Shared client-side fetch wrapper for `/api/admin/*` endpoints.
 *
 * Security & Lifecycle Guarantees:
 * - Authenticates exclusively via same-origin `httpOnly` cookies (`credentials: 'same-origin'`);
 *   no JWT is ever read from or written to `localStorage`.
 * - Intercepts `401 Unauthorized` responses with **single-flight deduplication**:
 *   if multiple polling or UI requests receive `401` concurrently, they share one
 *   in-flight `POST /api/auth/admin/refresh` promise.
 * - Retries each original request at most once after refresh succeeds (respecting caller `AbortSignal`).
 * - Clears client-side non-sensitive session metadata and redirects to `/mshsuper?expired=1`
 *   (or invokes a custom `onUnauthorized` handler) if refresh fails or the retry still returns `401`.
 */

import type { AdminSessionUser } from "@/lib/types";

export const ADMIN_SESSION_STORAGE_KEY = "Meeshaai_admin_session";
export const OPS_USER_STORAGE_KEY = "ops_user";
export const LEGACY_OPS_TOKEN_KEY = "ops_token";

const REFRESH_ENDPOINT = "/api/auth/admin/refresh";
const LOGOUT_ENDPOINT = "/api/auth/admin/logout";
const SESSION_EXPIRED_REDIRECT = "/mshsuper?expired=1";

export interface AdminFetchOptions extends RequestInit {
  /** Skip automatic 401 refresh & retry (e.g., for explicit probe calls). */
  skipAuthRefresh?: boolean;
  /** Optional override for unauthorized handling (defaults to redirect to `/mshsuper?expired=1`). */
  onUnauthorized?: () => void;
}

/**
 * Module-scoped single-flight refresh promise shared across all concurrent callers
 * in the current browser tab. Cleared in `finally` as soon as the refresh settles.
 */
let inFlightRefresh: Promise<boolean> | null = null;

/**
 * Prevents multiple concurrent 401 failures from firing duplicate redirects/callbacks
 * when a shared refresh promise settles to `false`.
 */
let unauthorizedTriggered = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts only non-sensitive display/routing metadata from an arbitrary user payload.
 * Guarantees that legacy `token` / `accessToken` / `refreshToken` properties are stripped.
 */
export function sanitizeAdminSessionUser(raw: unknown): AdminSessionUser | null {
  if (!isRecord(raw)) return null;

  const email = typeof raw.email === "string" ? raw.email.trim() : "";
  const username =
    typeof raw.username === "string" && raw.username.trim().length > 0
      ? raw.username.trim()
      : typeof raw.fullName === "string" && raw.fullName.trim().length > 0
        ? raw.fullName.trim()
        : email;
  const role = typeof raw.role === "string" ? raw.role.trim() : "";

  if (!email && !username) return null;

  const rawId = raw.id;
  const id: number | string =
    typeof rawId === "number" || typeof rawId === "string" ? rawId : "";

  const rawKitchenId = raw.kitchenId;
  const kitchenId =
    typeof rawKitchenId === "number" && Number.isFinite(rawKitchenId)
      ? rawKitchenId
      : typeof rawKitchenId === "string" &&
          rawKitchenId.trim().length > 0 &&
          Number.isFinite(Number(rawKitchenId))
        ? Number(rawKitchenId)
        : null;

  return {
    id,
    username,
    email,
    role: role || "ADMIN",
    kitchenId,
  };
}

/**
 * Removes all client-side admin/OPS session metadata and any legacy `ops_token` key.
 */
export function clearClientAdminSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_OPS_TOKEN_KEY);
    localStorage.removeItem(OPS_USER_STORAGE_KEY);
    localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage quota / private-browsing exceptions
  }
}

/**
 * Resets the unauthorized redirect guard after a fresh login succeeds.
 */
export function resetAdminSessionGuard(): void {
  unauthorizedTriggered = false;
}

/**
 * Syncs refreshed non-sensitive admin metadata back into whichever storage slot
 * is currently active for the tab (without ever storing tokens).
 */
function syncRefreshedMetadata(admin: AdminSessionUser): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_OPS_TOKEN_KEY);
    if (admin.role === "OPS" && localStorage.getItem(OPS_USER_STORAGE_KEY)) {
      localStorage.setItem(OPS_USER_STORAGE_KEY, JSON.stringify(admin));
    } else if (
      admin.role !== "OPS" &&
      localStorage.getItem(ADMIN_SESSION_STORAGE_KEY)
    ) {
      localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(admin));
    }
  } catch {
    // Non-fatal metadata sync failure
  }
}

/**
 * Executes a single-flight `POST /api/auth/admin/refresh` call.
 * Concurrent callers share the same in-flight `Promise<boolean>`.
 */
async function refreshAdminSession(): Promise<boolean> {
  if (!inFlightRefresh) {
    inFlightRefresh = (async () => {
      try {
        const res = await fetch(REFRESH_ENDPOINT, {
          method: "POST",
          credentials: "same-origin",
        });

        if (!res.ok) {
          return false;
        }

        const data: unknown = await res.json().catch(() => ({}));
        if (isRecord(data) && data.admin) {
          const sanitized = sanitizeAdminSessionUser(data.admin);
          if (sanitized) {
            syncRefreshedMetadata(sanitized);
          }
        }

        unauthorizedTriggered = false;
        return true;
      } catch {
        return false;
      } finally {
        inFlightRefresh = null;
      }
    })();
  }

  return inFlightRefresh;
}

function handleUnauthorized(onUnauthorized?: () => void): void {
  if (unauthorizedTriggered) return;
  unauthorizedTriggered = true;

  clearClientAdminSession();

  if (onUnauthorized) {
    onUnauthorized();
    return;
  }

  if (typeof window !== "undefined") {
    window.location.replace(SESSION_EXPIRED_REDIRECT);
  }
}

function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Calls `POST /api/auth/admin/logout` to revoke the server refresh session and
 * expire both `httpOnly` auth cookies, then clears client-side session metadata.
 */
export async function logoutAdminSession(): Promise<void> {
  try {
    await fetch(LOGOUT_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
    });
  } catch {
    // Always proceed with client cleanup even if the network request fails
  } finally {
    clearClientAdminSession();
    unauthorizedTriggered = false;
  }
}

/**
 * Authenticated same-origin fetch wrapper for Admin & Kitchen OPS routes.
 */
export async function adminFetch(
  input: RequestInfo | URL,
  init: AdminFetchOptions = {}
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

  // If the caller already aborted, do not trigger refresh or redirect
  if (fetchInit.signal?.aborted) {
    return response;
  }

  const refreshed = await refreshAdminSession();

  // Caller may have aborted (e.g., tab switch / unmount) while refresh was in flight
  if (fetchInit.signal?.aborted) {
    throw createAbortError();
  }

  if (!refreshed) {
    handleUnauthorized(onUnauthorized);
    return response;
  }

  // Retry the original request exactly once with rotated httpOnly cookies
  const retryResponse = await fetch(retryInput, requestInit);

  if (retryResponse.status === 401 && !fetchInit.signal?.aborted) {
    handleUnauthorized(onUnauthorized);
  }

  return retryResponse;
}
