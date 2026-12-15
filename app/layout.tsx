import type { Metadata } from "next";
import "./globals.css";
import { Plus_Jakarta_Sans } from "next/font/google";

import { CartProvider } from "@/context/CartContext";
import {
  StorefrontCursor,
  StorefrontFooterChrome,
} from "@/components/StorefrontChrome";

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
          <StorefrontCursor />

          <main className="flex-1 w-full mx-auto">{children}</main>

          <StorefrontFooterChrome />
        </CartProvider>
      </body>
    </html>
  );
}
