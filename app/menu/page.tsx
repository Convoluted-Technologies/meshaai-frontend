"use client";

import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import {
  Search,
  X,
  Plus,
  Pencil,
  Flame,
  RefreshCw,
  UtensilsCrossed,
  ArrowDown,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import DishDetailModal from "@/components/DishDetailModal";
import { useCart } from "@/context/CartContext";
import { PresetMeal } from "@/lib/types";

const BRAND = "#e31b23";

export default function MenuPage() {
  const {
    presets,
    loadingCatalog,
    backendWakingUp,
    fetchCatalog,
    cart,
    formatPrice,
  } = useCart();
  const [selectedPreset, setSelectedPreset] = useState<PresetMeal | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.components.some((c) => c.toLowerCase().includes(q)),
    );
  }, [presets, searchQuery]);

  return (
    <div className="min-h-screen bg-[#fafaf9] text-neutral-900 flex flex-col">
      <Navbar />

      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-16 px-4 pb-12 pt-4 sm:space-y-20 sm:px-8 sm:pt-6 lg:px-12">
        {/* HERO */}
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="relative overflow-hidden rounded-[28px] sm:rounded-[40px] min-h-[340px] sm:min-h-[440px] flex items-end bg-neutral-900"
        >
          <img
            src="/images/hero_food.png"
            alt="Freshly made gourmet meal"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/10" />

          <div className="relative z-10 p-6 sm:p-12 max-w-2xl space-y-5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur-md px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/25">
              <Flame className="h-3.5 w-3.5" style={{ color: "#ffb4a8" }} />
              Hot, fresh, delivered
            </span>
            <h1 className="text-4xl sm:text-6xl font-black tracking-tight text-white leading-[1.02]">
              Bread, eggs and sizzling specials.
            </h1>
            <p className="text-white/80 text-sm sm:text-base leading-relaxed max-w-lg">
              Pick a meal, tweak the extras, and we'll bring it to your door.
            </p>
            <a
              href="#menu-section"
              className="group inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-bold shadow-lg transition hover:bg-neutral-100"
              style={{ color: BRAND }}
            >
              Browse the menu
              <ArrowDown className="h-4 w-4 transition-transform group-hover:translate-y-0.5" />
            </a>
          </div>
        </motion.section>

        {/* MENU */}
        <section id="menu-section" className="space-y-6 scroll-mt-24">
          <div className="sticky top-2 z-30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white/80 backdrop-blur-xl p-3 sm:p-4 ring-1 ring-black/5 shadow-sm">
            <div className="px-1">
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                Our menu
              </h2>
              <p className="text-xs text-neutral-500">
                {loadingCatalog
                  ? "Loading…"
                  : `${filteredPresets.length} meal${filteredPresets.length === 1 ? "" : "s"}`}
              </p>
            </div>

            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400 pointer-events-none" />
              <input
                id="search-box"
                type="text"
                placeholder="Search meals or ingredients"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-full bg-neutral-100 py-2.5 pl-10 pr-10 text-sm outline-none ring-1 ring-transparent transition focus:bg-white focus:ring-2 focus:ring-[#e31b23]/40 placeholder:text-neutral-400"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {loadingCatalog ? (
            <div className="space-y-4">
              {backendWakingUp && (
                <div className="flex items-center justify-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 ring-1 ring-amber-200">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Waking up the kitchen, one moment…
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-[420px] animate-pulse rounded-3xl bg-neutral-200/70"
                  />
                ))}
              </div>
            </div>
          ) : filteredPresets.length === 0 ? (
            <div className="flex flex-col items-center gap-4 rounded-3xl bg-white py-20 px-6 text-center ring-1 ring-black/5">
              <div className="grid h-14 w-14 place-items-center rounded-full bg-neutral-100">
                <UtensilsCrossed className="h-6 w-6 text-neutral-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold">No meals found</h3>
                <p className="text-sm text-neutral-500">
                  {searchQuery
                    ? `Nothing matched "${searchQuery}". Try another keyword.`
                    : "The menu is refreshing. Try again in a moment."}
                </p>
              </div>
              <button
                onClick={() =>
                  searchQuery ? setSearchQuery("") : fetchCatalog()
                }
                className="rounded-full bg-neutral-900 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-700"
              >
                {searchQuery ? "Clear search" : "Refresh menu"}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredPresets.map((preset, index) => {
                const lineItem = cart[preset.id];
                const inCart = !!lineItem && lineItem.qty > 0;
                const extraCount = Math.max(0, preset.components.length - 3);

                return (
                  <motion.article
                    key={preset.id}
                    initial={{ opacity: 0, y: 20 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{
                      duration: 0.4,
                      delay: Math.min(index, 5) * 0.06,
                    }}
                    onClick={() =>
                      preset.isAvailable && setSelectedPreset(preset)
                    }
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-black/5 transition-shadow hover:shadow-xl hover:shadow-black/5"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden">
                      <img
                        src={preset.imageUrl}
                        alt={preset.name}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/30 to-transparent" />

                      {inCart && (
                        <span
                          className="absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-bold text-white shadow-md"
                          style={{ background: BRAND }}
                        >
                          {lineItem.qty} in cart
                        </span>
                      )}

                      {!preset.isAvailable && (
                        <div className="absolute inset-0 grid place-items-center bg-white/85 backdrop-blur-sm">
                          <span className="rounded-full bg-neutral-900 px-4 py-1.5 text-xs font-bold text-white">
                            Sold out
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col gap-4 p-5">
                      <div className="space-y-1.5">
                        <h3 className="text-base font-extrabold leading-snug transition-colors group-hover:text-[#e31b23]">
                          {preset.name}
                        </h3>
                        <p className="line-clamp-2 text-sm leading-relaxed text-neutral-500">
                          {preset.description}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {preset.components.slice(0, 3).map((comp, i) => (
                          <span
                            key={i}
                            className="rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] font-medium text-neutral-600"
                          >
                            {comp}
                          </span>
                        ))}
                        {extraCount > 0 && (
                          <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] font-medium text-neutral-400">
                            +{extraCount} more
                          </span>
                        )}
                      </div>

                      <div className="mt-auto flex items-center justify-between pt-1">
                        <span className="text-lg font-black tracking-tight">
                          {preset.priceFormatted ||
                            formatPrice(preset.priceKobo)}
                        </span>
                        <motion.button
                          whileTap={{ scale: 0.92 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPreset(preset);
                          }}
                          disabled={!preset.isAvailable}
                          aria-label={
                            inCart
                              ? `Edit ${preset.name}`
                              : `Customise ${preset.name}`
                          }
                          className="inline-flex items-center gap-1.5 rounded-full py-2.5 pl-4 pr-5 text-sm font-bold text-white shadow-sm transition hover:brightness-90 disabled:opacity-40"
                          style={{ background: BRAND }}
                        >
                          {inCart ? (
                            <Pencil className="h-4 w-4" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                          {inCart ? "Edit" : "Add"}
                        </motion.button>
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <DishDetailModal
        preset={selectedPreset}
        onClose={() => setSelectedPreset(null)}
      />
    </div>
  );
}
