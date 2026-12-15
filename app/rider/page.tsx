import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  RIDER_ACCESS_COOKIE,
  RIDER_REFRESH_COOKIE,
} from "@/lib/rider-cookies";
import { RiderShellClient } from "@/components/rider/RiderShellClient";

/**
 * `/rider` Server Component entry.
 * Enforces an immediate server-side cookie guard: if neither `rider_token` nor
 * `rider_refresh_token` is present, redirects cleanly to `/rider/login` before
 * rendering any protected UI.
 */
export default async function RiderPortalPage() {
  const cookieStore = await cookies();
  const hasAccessCookie = Boolean(
    cookieStore.get(RIDER_ACCESS_COOKIE)?.value?.trim()
  );
  const hasRefreshCookie = Boolean(
    cookieStore.get(RIDER_REFRESH_COOKIE)?.value?.trim()
  );

  if (!hasAccessCookie && !hasRefreshCookie) {
    redirect("/rider/login");
  }

  return <RiderShellClient />;
}
