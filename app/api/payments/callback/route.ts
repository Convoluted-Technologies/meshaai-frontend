// app/api/payments/callback/route.ts
import { NextRequest, NextResponse } from "next/server";
import { backendFetch } from "@/lib/backend";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const status = (sp.get("status") || "").toLowerCase();
  const txRef = sp.get("tx_ref") || "";
  const transactionId = sp.get("transaction_id");
  const code = txRef.replace(/^TX_/, "").split("_")[0] || txRef;

  const site = process.env.NEXT_PUBLIC_SITE_URL || req.nextUrl.origin;
  const go = (payment: "success" | "cancelled" | "failed") =>
    NextResponse.redirect(
      `${site}/orders/track?code=${encodeURIComponent(code)}&payment=${payment}`,
    );

  // Cancelled, or Flutterwave sent no transaction to verify
  if (status === "cancelled" || !transactionId) return go("cancelled");

  try {
    // Only forward real attempts to the backend callback/verification
    const res = await backendFetch(
      `/payments/flutterwave/callback?${sp.toString()}`,
    );
    return go(res.ok && status === "successful" ? "success" : "failed");
  } catch {
    return go("failed");
  }
}
