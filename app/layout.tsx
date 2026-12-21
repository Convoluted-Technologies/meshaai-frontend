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
  title: "Meeshaai — Your Breakfast, Made Better | Breakfast as a Service",
  description:
    "Meeshaai is your breakfast as a service — fresh, delicious breakfast made better and delivered straight to your door.",
  icons: {
    icon: "/images/logo.png",
    shortcut: "/images/logo.png",
    apple: "/images/logo.png",
  },
  verification: {
    google: "f0i8EygHNYgRYb3mHahmSr88BHFtcR97HjC-CrPuUp8",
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
