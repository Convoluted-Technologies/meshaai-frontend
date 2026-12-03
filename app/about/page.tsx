"use client";

import Link from "next/link";
import { Leaf, Rocket, ShieldCheck, Heart, ArrowRight } from "lucide-react";
import Navbar from "@/components/Navbar";

const values = [
  {
    title: "Fresh ingredients",
    description:
      "Eggs, artisan bread and quality proteins sourced daily, so every meal tastes the way it should.",
    icon: Leaf,
  },
  {
    title: "Fast delivery",
    description: "Hot meals at your door within 30–45 minutes.",
    icon: Rocket,
  },
  {
    title: "Food safety",
    description:
      "Strict hygiene standards at every step, from our kitchen to your doorstep.",
    icon: ShieldCheck,
  },
  {
    title: "Customer first",
    description:
      "Your feedback shapes our service, and we keep improving because of it.",
    icon: Heart,
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-[#fafaf9] text-neutral-900">
      <Navbar />

      <main className="mx-auto w-full max-w-[1300px] flex-1 space-y-16 px-4 pb-12 pt-4 sm:space-y-20 sm:px-8 sm:pt-6 lg:px-12">
        {/* Hero */}
        <section className="relative flex min-h-[380px] items-end overflow-hidden rounded-[28px] bg-neutral-900 sm:min-h-[460px] sm:rounded-[40px]">
          <img
            src="/images/hero_food.png"
            alt="Bread and eggs, freshly made"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/10" />
          <div className="relative z-10 max-w-2xl space-y-4 p-6 sm:p-12">
            <h1 className="text-4xl font-black leading-[1.03] tracking-tight text-white sm:text-6xl">
              Abuja's roadside bread and egg, delivered.
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-white/80 sm:text-base">
              Meeshaai turns a city favourite into a premium, convenient meal
              that arrives hot at your door.
            </p>
          </div>
        </section>

        {/* Story */}
        <section className="grid gap-8 lg:grid-cols-[1fr_1.5fr] lg:gap-16">
          <h2 className="text-3xl font-black leading-tight tracking-tight sm:text-4xl">
            Our story
          </h2>
          <div className="max-w-2xl space-y-5 text-base leading-relaxed text-neutral-700 sm:text-lg">
            <p>
              Meeshaai started with a simple observation: Abuja's roadside bread
              and egg vendors make some of the most comforting food in the city,
              but getting it meant traffic, unpredictable waits and uneven
              quality.
            </p>
            <p className="text-xl font-bold leading-snug text-neutral-900">
              What if that authentic roadside meal came to your door, with
              guaranteed freshness and quality?
            </p>
            <p>
              Today we combine the soul of Nigerian street food with modern food
              safety, premium ingredients and reliable delivery. It's a local
              favourite you can enjoy anywhere, anytime.
            </p>
            <p className="font-semibold text-[#e31b23]">
              From our kitchen to your door, hot, fresh and always delicious.
            </p>
          </div>
        </section>

        {/* Values */}
        <section className="space-y-8">
          <div className="max-w-xl space-y-2">
            <h2 className="text-3xl font-black tracking-tight sm:text-4xl">
              What we stand for
            </h2>
            <p className="text-neutral-600">
              These shape everything we do, from sourcing to the last mile.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {values.map(({ title, description, icon: Icon }) => (
              <div
                key={title}
                className="flex gap-4 rounded-3xl bg-white p-6 ring-1 ring-black/5 transition hover:shadow-lg hover:shadow-black/5"
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#e31b23]/10 text-[#e31b23]">
                  <Icon className="h-6 w-6" />
                </span>
                <div className="space-y-1">
                  <h3 className="text-lg font-bold">{title}</h3>
                  <p className="text-sm leading-relaxed text-neutral-600">
                    {description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Stats */}
        <section className="grid grid-cols-2 divide-x divide-neutral-200 rounded-3xl bg-white py-8 ring-1 ring-black/5">
          {[
            { value: "17 min", label: "Average delivery time" },
            { value: "4.8★", label: "Customer rating" },
          ].map((s) => (
            <div key={s.label} className="px-4 text-center">
              <div className="text-3xl font-black tracking-tight text-[#e31b23] sm:text-5xl">
                {s.value}
              </div>
              <p className="mt-1 text-xs font-medium text-neutral-600 sm:text-sm">
                {s.label}
              </p>
            </div>
          ))}
        </section>

        {/* CTA */}
        <section className="flex flex-col items-start justify-between gap-6 rounded-[28px] bg-neutral-900 p-8 sm:flex-row sm:items-center sm:p-12">
          <div className="max-w-lg space-y-2">
            <h2 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
              Hungry? Your meal is a few taps away.
            </h2>
            <p className="text-sm text-white/70">
              Fresh bread and egg meals, delivered hot across Abuja.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/#menu"
              className="group inline-flex items-center gap-2 rounded-full bg-[#e31b23] px-7 py-3.5 text-sm font-bold text-white transition hover:bg-[#c9151c]"
            >
              Order now
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link
              href="/faq"
              className="inline-flex items-center rounded-full px-7 py-3.5 text-sm font-bold text-white ring-1 ring-white/30 transition hover:bg-white/10"
            >
              Read the FAQ
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
