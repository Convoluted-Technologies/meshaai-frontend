import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Meeshaai Rider",
  description: "Minimalist mobile delivery portal for Meeshaai riders.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

interface RiderLayoutProps {
  children: ReactNode;
}

/**
 * Focused, distraction-free mobile-first column shell for `/rider` and `/rider/login`.
 * Customer storefront chrome (cursor, cart drawer, floating cart, cookie banner,
 * and marketing footer) is automatically suppressed on `/rider*` routes.
 */
export default function RiderLayout({ children }: RiderLayoutProps) {
  return (
    <div className="min-h-dvh w-full bg-slate-100/90 text-slate-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-white sm:border-x sm:border-slate-200/80 sm:shadow-sm">
        {children}
      </div>
    </div>
  );
}
