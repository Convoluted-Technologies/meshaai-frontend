"use client";

import { useState, useEffect } from "react";
import { X, Check, Plus, Minus, ShoppingBag, Sparkles, Utensils } from "lucide-react";
import type {
  PresetMeal,
  PresetOptionGroup,
  PresetPrepOption,
  SelectedExtra,
  SelectedPrepOption,
} from "@/lib/types";
import { getDefaultPrepOptions } from "@/lib/prepOptions";
import { useCart } from "@/context/CartContext";

interface Props {
  preset: PresetMeal | null;
  onClose: () => void;
}

interface ContentProps {
  preset: PresetMeal;
  onClose: () => void;
}

/**
 * Inner modal content keyed by `preset.id` on mount so every open starts fresh
 * (qty 1, empty extras, explicit catalog default prep options) with zero stale state.
 */
function DishDetailModalContent({ preset, onClose }: ContentProps) {
  const { addToCart, formatPrice } = useCart();
  const [selectedExtras, setSelectedExtras] = useState<SelectedExtra[]>([]);
  const [selectedOptions, setSelectedOptions] = useState<SelectedPrepOption[]>(
    () => getDefaultPrepOptions(preset.optionGroups),
  );
  const [qty, setQty] = useState(1);

  // Close on Escape + lock body scroll
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const optionGroups = preset.optionGroups ?? [];

  const handleSelectOption = (
    group: PresetOptionGroup,
    option: PresetPrepOption,
  ) => {
    setSelectedOptions((prev) => {
      const nextSelection: SelectedPrepOption = {
        groupId: group.id,
        groupName: group.name,
        optionId: option.id,
        optionName: option.name,
      };
      const exists = prev.some((o) => o.groupId === group.id);
      if (exists) {
        return prev.map((o) => (o.groupId === group.id ? nextSelection : o));
      }
      return [...prev, nextSelection];
    });
  };

  const getSelectedOptionId = (group: PresetOptionGroup): string => {
    const picked = selectedOptions.find((o) => o.groupId === group.id);
    if (picked) return picked.optionId;
    return group.defaultOptionId || group.options[0]?.id || "";
  };

  const toggleExtra = (extra: {
    id: string;
    name: string;
    priceKobo: number;
    priceFormatted?: string;
  }) => {
    setSelectedExtras((prev) =>
      prev.some((e) => e.extraId === extra.id)
        ? prev.filter((e) => e.extraId !== extra.id)
        : [
            ...prev,
            {
              extraId: extra.id,
              name: extra.name,
              priceKobo: extra.priceKobo,
              priceFormatted: extra.priceFormatted,
            },
          ],
    );
  };

  const isExtraSelected = (id: string) =>
    selectedExtras.some((e) => e.extraId === id);

  const extrasTotalKobo = selectedExtras.reduce((s, e) => s + e.priceKobo, 0);
  const grandTotal = (preset.priceKobo + extrasTotalKobo) * qty;

  const handleAddToCart = () => {
    // Ensure every active option group has an explicit selection before adding
    const resolvedOptions: SelectedPrepOption[] = [];
    for (const group of optionGroups) {
      const chosenId = getSelectedOptionId(group);
      const opt =
        group.options.find((o) => o.id === chosenId) ?? group.options[0];
      if (opt) {
        resolvedOptions.push({
          groupId: group.id,
          groupName: group.name,
          optionId: opt.id,
          optionName: opt.name,
        });
      }
    }

    addToCart(preset.id, qty, selectedExtras, resolvedOptions);
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm animate-fadeIn"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={preset.name}
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[92vh] flex-col overflow-hidden rounded-t-[32px] bg-white shadow-2xl animate-slideUp md:inset-auto md:left-1/2 md:top-1/2 md:max-h-[88vh] md:w-full md:max-w-2xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[32px]"
      >
        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto">
          <div className="relative h-60 w-full sm:h-72">
            <img
              src={preset.imageUrl}
              alt={preset.name}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20" />
            <button
              onClick={onClose}
              aria-label="Close"
              className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-neutral-800 shadow-md backdrop-blur transition hover:bg-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-7 p-6 sm:p-8">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-4">
                <h2 className="text-2xl font-black leading-tight tracking-tight text-neutral-900">
                  {preset.name}
                </h2>
                <span className="shrink-0 rounded-full bg-[#e31b23]/10 px-3 py-1 text-sm font-black text-[#e31b23]">
                  {preset.priceFormatted || formatPrice(preset.priceKobo)}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-neutral-500">
                {preset.description}
              </p>
            </div>

            {/* What's included */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-neutral-900">
                What&apos;s included
              </h3>
              <div className="flex flex-wrap gap-2">
                {preset.components.map((c, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {c}
                  </span>
                ))}
              </div>
            </div>

            {/* Preparation Options (always expanded with explicit visible defaults) */}
            {optionGroups.length > 0 && (
              <div className="space-y-5">
                {optionGroups.map((group) => {
                  const activeOptionId = getSelectedOptionId(group);
                  const headingId = `prep-group-${group.id}`;
                  return (
                    <div key={group.id} className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3
                          id={headingId}
                          className="flex items-center gap-1.5 text-sm font-bold text-neutral-900"
                        >
                          <Utensils
                            className="h-4 w-4 text-[#e31b23]"
                            aria-hidden="true"
                          />
                          <span>{group.name}</span>
                        </h3>
                        <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-semibold text-neutral-500">
                          Included
                        </span>
                      </div>

                      <div
                        role="radiogroup"
                        aria-labelledby={headingId}
                        className="flex flex-wrap gap-2"
                      >
                        {group.options.map((opt) => {
                          const isSelected = activeOptionId === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => handleSelectOption(group, opt)}
                              className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-[#e31b23]/40 ${
                                isSelected
                                  ? "bg-[#e31b23] text-white shadow-sm shadow-[#e31b23]/25 ring-2 ring-[#e31b23]"
                                  : "bg-white text-neutral-700 ring-1 ring-neutral-200 hover:bg-neutral-50 hover:ring-neutral-300"
                              }`}
                            >
                              {isSelected && (
                                <Check
                                  className="h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span>{opt.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Extras */}
            {preset.extras && preset.extras.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-neutral-900">
                    <Sparkles className="h-4 w-4 text-[#e31b23]" />
                    Make it yours
                  </h3>
                  <span className="text-xs text-neutral-400">Optional</span>
                </div>
                <div className="space-y-2">
                  {preset.extras.map((extra) => {
                    const selected = isExtraSelected(extra.id);
                    return (
                      <button
                        key={extra.id}
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        onClick={() => toggleExtra(extra)}
                        className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left ring-1 transition ${
                          selected
                            ? "bg-[#e31b23]/5 ring-2 ring-[#e31b23]"
                            : "bg-white ring-neutral-200 hover:ring-neutral-300"
                        }`}
                      >
                        {extra.imageUrl && (
                          <img
                            src={extra.imageUrl}
                            alt=""
                            className="h-12 w-12 shrink-0 rounded-xl object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                        <span className="min-w-0 flex-1 text-sm font-semibold text-neutral-800">
                          {extra.name}
                        </span>
                        <span
                          className={`text-sm font-bold ${selected ? "text-[#e31b23]" : "text-neutral-500"}`}
                        >
                          +
                          {extra.priceFormatted || formatPrice(extra.priceKobo)}
                        </span>
                        <span
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-full transition ${
                            selected
                              ? "bg-[#e31b23] text-white"
                              : "bg-neutral-100 text-neutral-300"
                          }`}
                        >
                          {selected ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky footer */}
        <div className="flex items-center gap-3 border-t border-neutral-100 bg-white/95 p-4 backdrop-blur sm:p-5">
          <div className="flex items-center rounded-full bg-neutral-100 p-1">
            <button
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              aria-label="Decrease quantity"
              className="grid h-10 w-10 place-items-center rounded-full text-neutral-700 transition hover:bg-white active:scale-90"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-8 text-center text-base font-black tabular-nums">
              {qty}
            </span>
            <button
              onClick={() => setQty((q) => q + 1)}
              aria-label="Increase quantity"
              className="grid h-10 w-10 place-items-center rounded-full text-neutral-700 transition hover:bg-white active:scale-90"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <button
            onClick={handleAddToCart}
            disabled={!preset.isAvailable}
            className="flex h-14 flex-1 items-center justify-between rounded-full bg-[#e31b23] px-6 text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {preset.isAvailable ? (
              <>
                <span className="flex items-center gap-2">
                  <ShoppingBag className="h-4 w-4" />
                  Add to cart
                </span>
                <span className="font-black tabular-nums">
                  {formatPrice(grandTotal)}
                </span>
              </>
            ) : (
              <span className="w-full text-center">Sold out</span>
            )}
          </button>
        </div>
      </div>
    </>
  );
}

export default function DishDetailModal({ preset, onClose }: Props) {
  if (!preset) return null;
  return (
    <DishDetailModalContent
      key={preset.id}
      preset={preset}
      onClose={onClose}
    />
  );
}
