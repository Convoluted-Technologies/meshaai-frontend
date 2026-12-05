import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  RIDER_ACCESS_COOKIE,
  RIDER_REFRESH_COOKIE,
} from "@/lib/rider-cookies";
import { RiderLoginClient } from "@/components/rider/RiderLoginClient";

interface RiderLoginPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function RiderLoginFallback() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-slate-500">
      <Loader2 className="h-6 w-6 animate-spin text-red-600" aria-hidden="true" />
      <p className="text-sm font-medium">Loading rider sign-in…</p>
    </div>
  );
}

/**
 * `/rider/login` Server Component entry.
 * Redirects already-authenticated riders straight to `/rider` unless `?expired=1`
 * or `?deactivated=1` is present, and wraps `<RiderLoginClient />` (`useSearchParams`)
 * in `<Suspense>`.
 */
export default async function RiderLoginPage({
  searchParams,
}: RiderLoginPageProps) {
  const resolvedSearchParams = await searchParams;
  const expiredRaw = resolvedSearchParams.expired;
  const deactivatedRaw = resolvedSearchParams.deactivated;
  const isExpired =
    expiredRaw === "1" || (Array.isArray(expiredRaw) && expiredRaw.includes("1"));
  const isDeactivated =
    deactivatedRaw === "1" ||
    (Array.isArray(deactivatedRaw) && deactivatedRaw.includes("1"));

  if (!isExpired && !isDeactivated) {
    const cookieStore = await cookies();
    const hasAccessCookie = Boolean(
      cookieStore.get(RIDER_ACCESS_COOKIE)?.value?.trim()
    );
    const hasRefreshCookie = Boolean(
      cookieStore.get(RIDER_REFRESH_COOKIE)?.value?.trim()
    );

    if (hasAccessCookie || hasRefreshCookie) {
      redirect("/rider");
    }
  }

  return (
    <Suspense fallback={<RiderLoginFallback />}>
      <RiderLoginClient />
    </Suspense>
  );
}
