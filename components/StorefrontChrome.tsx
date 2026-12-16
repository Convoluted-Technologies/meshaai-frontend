"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight2,
  Category,
  DocumentText1,
  Home2,
  InfoCircle,
  Location,
  MessageQuestion,
  MessageText1,
  ProfileCircle,
  ShieldSecurity,
  Sms,
} from "iconsax-react";
import CartDrawer from "@/components/CartDrawer";
import CookieBanner from "@/components/CookieBanner";
import FloatingCartButton from "@/components/FloatingCartButton";
import FoodCursor from "@/components/FoodCursor";

/**
 * Internal operator/portal routes that must never render customer storefront
 * chrome (marketing footer, cart drawer, floating cart button, cookie banner,
 * or storefront food cursor).
 */
function isPortalRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === "/rider" ||
    pathname.startsWith("/rider/") ||
    pathname === "/mshsuper" ||
    pathname.startsWith("/mshsuper/") ||
    pathname === "/ops" ||
    pathname.startsWith("/ops/")
  );
}

/**
 * Renders the storefront food cursor on customer-facing routes only.
 */
export function StorefrontCursor() {
  const pathname = usePathname();
  if (isPortalRoute(pathname)) return null;
  return <FoodCursor />;
}

/**
 * Renders customer storefront overlays (`CartDrawer`, `FloatingCartButton`,
 * `CookieBanner`) and marketing `<footer>` on customer-facing routes only.
 * Excludes internal portals (`/rider`, `/mshsuper`, `/ops`) so dashboards render
 * cleanly with zero marketing footer or `mt-16` white gap.
 */
export function StorefrontFooterChrome() {
  const pathname = usePathname();
  if (isPortalRoute(pathname)) return null;

  return (
    <>
      <CartDrawer />
      <FloatingCartButton />
      <CookieBanner />

      {/* Footer */}
      <footer className="bg-gradient-to-b from-slate-900 via-slate-950 to-black text-white mt-16 border-t border-slate-800/80">
        {/* Top */}
        <div className="w-full px-6 sm:px-10 lg:px-16 pt-14 pb-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand */}
          <div className="lg:col-span-2 space-y-5">
            <div className="flex items-center gap-3">
              <div className="relative">
                <Image
                  src="/images/logo.png"
                  alt="Meeshaai logo"
                  width={48}
                  height={48}
                  className="w-12 h-12 rounded-2xl object-cover shadow-lg shadow-amber-500/20 border border-white/10"
                />
              </div>

              <div>
                <p className="text-lg font-extrabold tracking-tight text-white leading-none">
                  Meeshaai
                </p>
                <p className="text-xs text-slate-400 mt-1 tracking-wide">
                  Your Breakfast made Better
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-400 leading-relaxed max-w-md">
              A culinary lifestyle and food delivery service that provides
              breakfast as a service and reimagines iconic African street-food
              culture into a seamless, borderless, and social dining experience.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-full text-xs text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Live &amp; Delivering
              </span>
            </div>

            {/* Socials */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a
                href="https://www.instagram.com/hello.meeshaai/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300 transition-all hover:border-pink-500/40 hover:text-pink-400 hover:-translate-y-0.5"
              >
                <svg
                  className="h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2.5" y="2.5" width="19" height="19" rx="5" />
                  <circle cx="12" cy="12" r="4.25" />
                  <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
                </svg>
                @hello.meeshaai
              </a>

              <a
                href="https://x.com/hellomeeshaai"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300 transition-all hover:border-sky-500/40 hover:text-sky-400 hover:-translate-y-0.5"
              >
                <svg
                  className="h-3.5 w-3.5 shrink-0"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
                @hellomeeshaai
              </a>
            </div>
          </div>

          {/* Quick Links */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-slate-400">
              <Category size={16} />
              <p className="text-xs font-bold uppercase tracking-[0.2em]">
                Quick Links
              </p>
            </div>

            <ul className="space-y-3 text-sm">
              <li>
                <Link href="/" className="footer-link">
                  <Home2 size={16} />
                  <span>Home</span>
                </Link>
              </li>
              <li>
                <Link href="/#menu" className="footer-link">
                  <Category size={16} />
                  <span>Our Menu</span>
                </Link>
              </li>
              <li>
                <Link href="/orders/track" className="footer-link">
                  <Location size={16} />
                  <span>Track Order</span>
                </Link>
              </li>
              <li>
                <Link href="/about" className="footer-link">
                  <InfoCircle size={16} />
                  <span>About Us</span>
                </Link>
              </li>
              <li>
                <Link href="/faq" className="footer-link">
                  <MessageQuestion size={16} />
                  <span>FAQ</span>
                </Link>
              </li>
              <li>
                <Link href="/profile" className="footer-link">
                  <ProfileCircle size={16} />
                  <span>My Account</span>
                </Link>
              </li>
            </ul>
          </div>

          {/* Support */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-slate-400">
              <ShieldSecurity size={16} />
              <p className="text-xs font-bold uppercase tracking-[0.2em]">
                Support
              </p>
            </div>

            <ul className="space-y-3 text-sm">
              <li>
                <Link href="/feedback" className="footer-link">
                  <MessageText1 size={16} />
                  <span>Contact Us</span>
                </Link>
              </li>
              <li>
                <Link href="/privacy-policy" className="footer-link">
                  <ShieldSecurity size={16} />
                  <span>Privacy Policy</span>
                </Link>
              </li>
              <li>
                <Link href="/terms-and-conditions" className="footer-link">
                  <DocumentText1 size={16} />
                  <span>Terms &amp; Conditions</span>
                </Link>
              </li>
              <li>
                <a
                  href="mailto:hello.meeshaai@gmail.com"
                  className="footer-link"
                >
                  <Sms size={16} />
                  <span>hello.meeshaai@gmail.com</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* CTA strip */}
        <div className="border-t border-slate-800">
          <div className="w-full px-6 sm:px-10 lg:px-16 py-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <p className="text-white font-semibold text-sm">
                Craving something delicious?
              </p>
              <p className="text-slate-400 text-sm">
                Explore our menu and order your gourmet roadside meal in
                minutes.
              </p>
            </div>

            <Link
              href="/#menu"
              className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-red-600 to-red-700 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-red-900/20 transition-all hover:scale-[1.02] hover:shadow-red-900/30"
            >
              Order Now
              <ArrowRight2 size={16} />
            </Link>
          </div>
        </div>

        {/* Bottom */}
        <div className="border-t border-slate-800">
          <div className="w-full px-6 sm:px-10 lg:px-16 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <p>© 2026 Meeshaai Hub. All rights reserved.</p>

            <div className="flex items-center flex-wrap justify-center gap-4">
              <Link
                href="/orders/track"
                className="hover:text-slate-300 transition-colors"
              >
                Track Order
              </Link>
              <Link
                href="/about"
                className="hover:text-slate-300 transition-colors"
              >
                About
              </Link>
              <Link
                href="/faq"
                className="hover:text-slate-300 transition-colors"
              >
                FAQ
              </Link>
              <Link
                href="/feedback"
                className="hover:text-slate-300 transition-colors"
              >
                Contact
              </Link>
              <Link
                href="/privacy-policy"
                className="hover:text-slate-300 transition-colors"
              >
                Privacy
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
