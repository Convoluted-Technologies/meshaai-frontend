"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  ArrowRight2,
  Bag2,
  Clock,
  DocumentText,
  Location,
  ShoppingCart,
  ShieldTick,
  Add,
  Minus,
  TickCircle,
} from "iconsax-react";
import Navbar from "@/components/Navbar";
import DishDetailModal from "@/components/DishDetailModal";
import { useCart } from "@/context/CartContext";
import type { PresetMeal } from "@/lib/types";

type FAQ = { question: string; answer: string };

const homeFAQs: FAQ[] = [
  {
    question: "What meals do you offer?",
    answer:
      "We specialize in gourmet roadside-inspired bread and egg meals. Our signature specials feature freshly fried eggs with diced peppers and onions, soft warm artisan bread, melted cheese, crispy seasoned croaker fish, and grilled beef sausages.",
  },
  {
    question: "How do I place an order and customize my meal?",
    answer:
      "Simply tap 'Order Now' or 'Explore Menu', select any dish, customize it with your favorite extras (extra eggs, sausages, cheese, pepper dip), and add it to your cart. You can review your cart anytime and proceed to checkout.",
  },
  {
    question: "What areas do you deliver to in Abuja?",
    answer:
      "We currently deliver across Abuja including Wuse, Maitama, Garki, Jabi, Utako, Asokoro, and surrounding districts. When you enter your delivery address at checkout, the system automatically checks your zone and calculates delivery fees.",
  },
  {
    question: "How long does delivery take?",
    answer:
      "Most orders are prepared fresh and delivered within 30 to 45 minutes from confirmation. You will receive real-time updates as your meal moves from the skillet to your door.",
  },
  {
    question: "What payment methods do you accept?",
    answer:
      "We process payments securely through Flutterwave, accepting all major Nigerian debit/credit cards (Mastercard, Visa, Verve), bank transfers, and USSD. All transactions are encrypted and 100% secure.",
  },
  {
    question: "Can I pay cash on delivery?",
    answer:
      "To ensure prompt food dispatch, safety, and seamless contactless delivery, all orders must be completed online through our secure Flutterwave payment gateway before preparation begins.",
  },
  {
    question: "Can I cancel my order or request a refund?",
    answer:
      "Yes! You can cancel your order at any time before the kitchen starts cooking ('PREPARING' stage). Once cancelled, a full refund is automatically initiated back to your original payment method.",
  },
];

const quickActions = [
  {
    title: "Order online",
    description: "Your favourites, freshly made and delivered to your door.",
    button: "Start an order",
    href: "/menu",
    icon: ShoppingCart,
    theme: "from-[#fff1ef] to-[#fff9f5]",
    iconTheme: "bg-red-100 text-red-600",
  },
  {
    title: "Delivery areas",
    description: "Explore how we serve Abuja and its surrounding districts.",
    button: "Explore locations",
    href: "/about",
    icon: Location,
    theme: "from-[#fff7eb] to-[#fffbf5]",
    iconTheme: "bg-amber-100 text-amber-700",
  },
  {
    title: "Explore the menu",
    description: "Discover artisan bread, sizzling eggs and savoury extras.",
    button: "View the menu",
    href: "/menu",
    icon: DocumentText,
    theme: "from-[#f6f5ff] to-[#fafaff]",
    iconTheme: "bg-violet-100 text-violet-700",
  },
];

export default function CustomerHomePage() {
  const { presets, getPresetCartQty, formatPrice } = useCart();
  const [selectedPreset, setSelectedPreset] = useState<PresetMeal | null>(null);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);
  const reduceMotion = useReducedMotion();
  const bestSellers = presets.slice(0, 3);

  const reveal = (delay = 0) => ({
    initial: reduceMotion ? false : { opacity: 0, y: 22 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.15 as const },
    transition: {
      duration: reduceMotion ? 0 : 0.55,
      delay,
      ease: "easeOut" as const,
    },
  });

  return (
    <div className="flex min-h-screen flex-col bg-white font-sans text-slate-900">
      <Navbar />

      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-16 px-4 pb-12 pt-4 sm:space-y-20 sm:px-8 sm:pt-6 lg:px-12">
        {/* Hero */}
        <section className="relative isolate flex min-h-[520px] items-center overflow-hidden rounded-[28px] bg-slate-950 shadow-[0_28px_70px_-36px_rgba(15,23,42,.65)] sm:min-h-[570px] sm:rounded-[36px] lg:min-h-[610px]">
          <Image
            src="/images/hero_food.png"
            alt="Freshly prepared Meeshaai gourmet bread and egg meal"
            fill
            priority
            sizes="(max-width: 768px) 100vw, 90vw"
            className="-z-20 object-cover object-[65%_center]"
          />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/95 via-black/80 to-black/25" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

          <div className="w-full max-w-[790px] px-7 py-16 sm:px-12 lg:px-20">
            <motion.div
              {...reveal()}
              className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-2 text-xs font-bold tracking-[0.12em] text-white backdrop-blur-md"
            >
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              FRESHLY MADE. DELICIOUSLY DIFFERENT.
            </motion.div>

            <motion.h1
              {...reveal(0.08)}
              className="max-w-2xl text-[clamp(2.8rem,5.4vw,5.4rem)] font-extrabold leading-[1.05] tracking-[-0.055em] text-white"
            >
              Elevate your <span className="text-amber-300">taste buds.</span>
            </motion.h1>
            <motion.p
              {...reveal(0.14)}
              className="mt-6 max-w-xl text-sm leading-7 text-white/80 sm:text-base sm:leading-8"
            >
              From sizzling eggs and pillowy artisan bread to seasoned fish and
              juicy sausages — your favourite Nigerian comfort food, elevated.
            </motion.p>

            <motion.div {...reveal(0.2)} className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/menu"
                className="inline-flex min-h-12 items-center justify-center gap-2.5 rounded-full bg-[#dc2626] px-7 py-3 text-sm font-bold text-white shadow-lg shadow-red-950/30 transition hover:-translate-y-0.5 hover:bg-[#b91c1c] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                <Bag2 size={19} variant="Bold" /> Order now{" "}
                <ArrowRight2 size={17} />
              </Link>
              <Link
                href="#best-sellers"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-white/30 bg-white/10 px-7 py-3 text-sm font-bold text-white backdrop-blur-md transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                Explore favourites <ArrowRight2 size={16} />
              </Link>
            </motion.div>

            {/* <motion.div
              {...reveal(0.26)}
              className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs font-semibold text-white/80 sm:text-sm"
            >
              <span className="inline-flex items-center gap-2">
                <Clock size={18} className="text-amber-300" /> Made fresh to
                order
              </span>
              <span className="inline-flex items-center gap-2">
                <Location size={18} className="text-amber-300" /> Delivering in
                Abuja
              </span>
              <span className="inline-flex items-center gap-2">
                <ShieldTick size={18} className="text-amber-300" /> Secure
                checkout
              </span>
            </motion.div> */}
          </div>
        </section>

        {/* Quick actions */}
        {/* <section
          aria-label="Quick actions"
          className="grid grid-cols-1 gap-5 md:grid-cols-3"
        >
          {quickActions.map((action, index) => {
            const Icon = action.icon;
            return (
              <motion.div
                key={action.title}
                {...reveal(index * 0.08)}
                className={`group flex min-h-[235px] flex-col justify-between rounded-[28px] border border-slate-100 bg-gradient-to-br ${action.theme} p-6 transition-shadow hover:shadow-xl hover:shadow-slate-200/50 sm:p-7`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div
                    className={`flex h-14 w-14 items-center justify-center rounded-2xl ${action.iconTheme}`}
                  >
                    <Icon size={28} variant="Bulk" />
                  </div>
                  <ArrowRight2
                    size={22}
                    className="text-slate-400 transition-transform group-hover:translate-x-1"
                  />
                </div>
                <div className="mt-6">
                  <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                    {action.title}
                  </h2>
                  <p className="mt-2 max-w-xs text-sm leading-6 text-slate-600">
                    {action.description}
                  </p>
                  <Link
                    href={action.href}
                    className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-bold text-slate-900 shadow-sm ring-1 ring-slate-200 transition hover:text-red-600 focus-visible:outline-2 focus-visible:outline-red-600"
                  >
                    {action.button} <ArrowRight2 size={15} />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </section> */}

        {/* Best sellers */}
        <section
          id="best-sellers"
          aria-labelledby="best-sellers-title"
          className="scroll-mt-24 space-y-9"
        >
          <motion.div {...reveal()} className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-red-600">
              Picked for your cravings
            </p>
            <h2
              id="best-sellers-title"
              className="mt-3 text-3xl font-extrabold tracking-[-0.04em] text-slate-950 sm:text-4xl lg:text-5xl"
            >
              Customer favourites
            </h2>
            <p className="mt-4 text-sm leading-7 text-slate-500 sm:text-base">
              Made fresh, packed with flavour, and worth coming back for.
            </p>
          </motion.div>

          {bestSellers.length > 0 ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {bestSellers.map((preset, index) => {
                const inCartQty = getPresetCartQty(preset.id);
                const inCart = inCartQty > 0;
                return (
                  <motion.article
                    key={preset.id}
                    {...reveal(index * 0.08)}
                    className="group flex flex-col overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_10px_35px_-24px_rgba(15,23,42,.3)] transition-shadow hover:shadow-[0_22px_55px_-25px_rgba(15,23,42,.3)]"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPreset(preset)}
                      aria-label={`View ${preset.name} details`}
                      className="relative block h-60 w-full overflow-hidden bg-slate-100 text-left sm:h-64 focus-visible:outline-2 focus-visible:outline-red-600"
                    >
                      {/* Using a regular image here supports existing catalog image URLs without changing next.config image remote patterns. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={preset.imageUrl}
                        alt={preset.name}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <span className="absolute left-4 top-4 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-sm backdrop-blur-sm">
                        MEESHAAI FAVOURITE
                      </span>
                      {inCart && (
                        <span className="absolute bottom-4 left-4 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-xs font-bold text-white shadow-lg">
<<<<<<< HEAD
                          <TickCircle size={16} color="#ffffff" variant="Bold" />{" "}
                          {lineItem?.qty} in cart
=======
                          <TickCircle size={15} variant="Bold" />{" "}
                          {inCartQty} in cart
>>>>>>> 7cbf85a2f7f5d0ddfdb482327feda99ad88984d1
                        </span>
                      )}
                      {!preset.isAvailable && (
                        <div className="absolute inset-0 flex items-center justify-center bg-white/80 backdrop-blur-[2px]">
                          <span className="rounded-full bg-slate-950 px-5 py-2 text-sm font-extrabold text-white">
                            Sold out
                          </span>
                        </div>
                      )}
                    </button>
                    <div className="flex flex-1 flex-col p-6">
                      <h3 className="text-lg font-extrabold leading-snug tracking-tight text-slate-950">
                        {preset.name}
                      </h3>
                      <p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-500">
                        {preset.description}
                      </p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {preset.components.map((component, i) => (
                          <span
                            key={`${component}-${i}`}
                            className="rounded-full bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200"
                          >
                            {component}
                          </span>
                        ))}
                      </div>
                      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                        <div>
                          <span className="block text-[11px] font-semibold text-slate-400">
                            Starting at
                          </span>
                          <span className="text-xl font-extrabold tracking-tight text-slate-950">
                            {preset.priceFormatted ||
                              formatPrice(preset.priceKobo)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedPreset(preset)}
                          disabled={!preset.isAvailable}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-red-600 px-5 py-3 text-xs font-bold uppercase text-white transition hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Bag2 size={18} color="#ffffff" variant="Bold" />{" "}
                          {inCart
                            ? "Add another"
                            : preset.isAvailable
                              ? "Tap to Customize and Order"
                              : "Unavailable"}
                        </button>
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center">
              <Bag2 size={32} className="mx-auto text-slate-400" />
              <p className="mt-3 font-semibold text-slate-700">
                Our menu is being prepared.
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Please check back shortly for available meals.
              </p>
            </div>
          )}
          <div className="text-center">
            <Link
              href="/menu"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-red-600 px-7 py-3 text-sm font-bold text-white shadow-lg shadow-red-600/15 transition hover:-translate-y-0.5 hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              View full menu <ArrowRight2 size={18} />
            </Link>
          </div>
        </section>

        {/* FAQ */}
        <section aria-labelledby="faq-title" className="pb-5">
          <motion.div
            {...reveal()}
            className="mx-auto mb-9 max-w-2xl text-center"
          >
            <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-red-600">
              Here to help
            </p>
            <h2
              id="faq-title"
              className="mt-3 text-3xl font-extrabold tracking-[-0.04em] text-slate-950 sm:text-4xl"
            >
              Frequently asked questions
            </h2>
            <p className="mt-4 text-sm leading-7 text-slate-500 sm:text-base">
              Everything you need to know about ordering, delivery, and
              payments.
            </p>
          </motion.div>
          <div className="mx-auto max-w-3xl space-y-3">
            {homeFAQs.map((faq, index) => {
              const isOpen = openFaqIndex === index;
              return (
                <motion.div
                  {...reveal(index * 0.025)}
                  key={faq.question}
                  className={`overflow-hidden rounded-2xl border bg-white transition-colors ${isOpen ? "border-red-200 shadow-sm" : "border-slate-200 hover:border-slate-300"}`}
                >
                  <h3>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`home-faq-answer-${index}`}
                      onClick={() => setOpenFaqIndex(isOpen ? null : index)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-5 text-left text-sm font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-red-600 sm:px-6 sm:text-base"
                    >
                      {faq.question}
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${isOpen ? "bg-red-600 text-white" : "bg-slate-100 text-slate-600"}`}
                      >
                        {isOpen ? (
                          <Minus color="white" size={22} />
                        ) : (
                          <Add size={22} color="black" />
                        )}
                      </span>
                    </button>
                  </h3>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        id={`home-faq-answer-${index}`}
                        key="answer"
                        initial={
                          reduceMotion ? false : { opacity: 0, height: 0 }
                        }
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: reduceMotion ? 0 : 0.24 }}
                        className="overflow-hidden"
                      >
                        <p className="border-t border-slate-100 px-5 py-5 text-sm leading-7 text-slate-600 sm:px-6">
                          {faq.answer}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>
        </section>
      </main>

      <DishDetailModal
        preset={selectedPreset}
        onClose={() => setSelectedPreset(null)}
      />
    </div>
  );
}
