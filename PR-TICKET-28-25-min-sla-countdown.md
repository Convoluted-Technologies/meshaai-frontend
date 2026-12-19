# PR: TICKET-28 — 25-Minute Delivery SLA Copy Unification & Live Countdown (`/ops` & `/rider`)

## Overview
Standardizes all customer-facing delivery SLA copy across the storefront to **25–30 minutes** (ranges) and **25 min** (single figure), and introduces a live **25-minute SLA countdown** for **Kitchen OPS (`/ops`)** and **Rider (`/rider`)** portals anchored to `confirmedAt`.

## What Was Built
- **Storefront Copy Refactor:**
  - `app/terms-and-conditions/page.tsx` — updated Section 6 *Estimated Times* from `15–45 minutes` to `25–30 minutes` (preserving good-faith caveats and `"Last updated: October 20, 2026"`).
  - `app/about/page.tsx` — updated fast delivery copy from `30–45 minutes` to `25–30 minutes` and average delivery stat from `17 min` to `25 min`.
  - `app/faq/page.tsx` — updated delivery answer from `30-45 minutes` to `25–30 minutes`.
  - `app/page.tsx` — updated homepage FAQ delivery answer from `30 to 45 minutes` to `25 to 30 minutes`.
- **Shared SLA Timer & Clock Infrastructure:**
  - `lib/slaTimer.ts` — pure TypeScript calculation (`SLA_TARGET_SECONDS = 1500`, `SLA_MAX_OVERDUE_SECONDS = 900`), active-status gating (`CONFIRMED`, `PREPARING`, `OUT_FOR_DELIVERY`), negative clock-skew clamping, `Late +mm:ss` overdue flip at `remaining <= 0`, static `Late 15m+` cap at 40 minutes elapsed, and `getMaxSlaCapMs` helper.
  - `hooks/useSlaClock.ts` — single shared 1-second hydration-safe client ticker per portal that pauses when `document.visibilityState === "hidden"`, syncs on tab focus, and automatically tears down once all visible orders reach `Late 15m+`.
  - `components/shared/OrderSlaCountdown.tsx` — compact `tabular-nums` pill with accessible `aria-label` and high-contrast Light + Dark urgency stages (`>10m` green, `05:01–10:00` amber, `00:01–05:00` red, overdue/capped high-contrast red, `"Pre-order"` pill for `SCHEDULED`/`viewOnly`).
- **Portal Integrations:**
  - **Kitchen OPS (`/ops`):** `app/ops/page.tsx` owns one shared `useSlaClock` passed into `components/ops/LiveQueueTable.tsx` (replacing static `ageMinutes` with `SLA / Scheduled`) and `components/ops/OrderPrepModal.tsx` (header countdown for active Live Queue orders; hidden on `Order History` and `viewOnly` pre-orders).
  - **Rider Portal (`/rider`):** `components/rider/RiderShellClient.tsx` owns one shared `useSlaClock` (disabled on `Completed`) passed into `components/rider/RiderOrderCard.tsx` (top-right countdown pill on `Active` and `On Transit` tabs; hidden on `Completed`).

## Why It Was Built This Way
- **Zero Backend Changes:** Both `QueueOrder` (`/ops`) and `RiderPoolOrder` (`/rider`) already return `confirmedAt` and `createdAt`; Admin (`/mshsuper`) remains explicitly out of scope and untouched.
- **Battery & Performance Safe:** Each portal runs at most one 1-second interval, pauses automatically when backgrounded, and shuts off once all visible orders reach the 15-minute overdue cap (`Late 15m+`) so no timer ticks indefinitely.
- **Hydration & Clock-Skew Safe:** Client timestamp capture is deferred via microtask (`null` during SSR), and elapsed seconds clamp at `0` so client clocks lagging behind server time display `25:00 left` cleanly.

## Validation
- Zero remaining `17 min`, `15–45`, or `30–45` references outside `TICKET/`.
- Unit boundary assertions passed inside `node:24-alpine` for all countdown, urgency, overdue, 15m cap, clock-skew, and status-gating transitions.
- Containerized `npm run lint -- --max-warnings=222` (`0` errors; `0` errors / `0` warnings on all TICKET-28 files), `npx next typegen && npx tsc --noEmit`, and `docker build` all passed with exit code `0`.
