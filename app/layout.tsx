import type { Metadata } from "next";
import "./globals.css";
import Link from "next/link";
import Image from "next/image";
import { Plus_Jakarta_Sans } from "next/font/google";

import { CartProvider } from "@/context/CartContext";
import CartDrawer from "@/components/CartDrawer";
import FoodCursor from "@/components/FoodCursor";
import CookieBanner from "@/components/CookieBanner";
import FloatingCartButton from "@/components/FloatingCartButton";

import {
  Home2,
  Category,
  InfoCircle,
  MessageQuestion,
  ProfileCircle,
  MessageText1,
  ShieldSecurity,
  DocumentText1,
  Sms,
  Instagram,
  Link21,
  ArrowRight2,
  ShieldTick,
} from "iconsax-react";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jakarta",
  weight: ["400", "500", "600", "700", "800"],
});

export const metadata: Metadata = {
  title: "Meeshaai - Elevate Your Taste Buds | Gourmet Roadside Bread & Eggs",
  description:
    "Order piping hot roadside bread & egg preset meals delivered fast with Flutterwave payment.",
  icons: {
    icon: "/images/logo.png",
    shortcut: "/images/logo.png",
    apple: "/images/logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${jakarta.variable} font-sans antialiased min-h-screen flex flex-col bg-white text-slate-900 selection:bg-red-500 selection:text-white relative`}
      >
        <CartProvider>
          <FoodCursor />

          <main className="flex-1 w-full mx-auto">{children}</main>

          <CartDrawer />
          <FloatingCartButton />
          <CookieBanner />

          {/* Footer */}
          <footer className="bg-slate-950 text-white mt-16 border-t border-slate-800/80">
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
                      Gourmet Bread &amp; Egg Dining
                    </p>
                  </div>
                </div>

                <p className="text-sm text-slate-400 leading-relaxed max-w-md">
                  Abuja&apos;s finest gourmet bread and egg meals, prepared
                  fresh to order and delivered hot to your door. Freshly fried
                  eggs, artisan bread, and grilled sausages — elevated.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-full text-xs text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Live &amp; Delivering
                  </span>

                  <span className="inline-flex items-center gap-2 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-full text-xs text-slate-300">
                    <ShieldTick
                      size={14}
                      variant="Bold"
                      className="text-emerald-400"
                    />
                    Flutterwave Secured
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
                    <Instagram size={16} />
                    @hello.meeshaai
                  </a>

                  <a
                    href="https://x.com/hellomeeshaai"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300 transition-all hover:border-sky-500/40 hover:text-sky-400 hover:-translate-y-0.5"
                  >
                    <Link21 size={16} />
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
                <p>
                  © 2026 Meeshaai Gourmet Bread &amp; Egg Dining. All rights
                  reserved.
                </p>

                <div className="flex items-center flex-wrap justify-center gap-4">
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
        </CartProvider>
      </body>
    </html>
  );
}
