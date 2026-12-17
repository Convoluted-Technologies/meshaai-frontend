"use client";

import { Plus, RotateCcw, Archive, X } from "lucide-react";
import type { AdminOptionGroup, AdminPrepOption, PresetMeal } from "@/lib/types";

export const DRAFT_GROUP_ID_PREFIX = "new-grp-";
export const DRAFT_OPTION_ID_PREFIX = "new-opt-";

let uidCounter = 0;
function nextDraftId(prefix: string): string {
  uidCounter += 1;
  return `${prefix}${Date.now().toString(36)}-${uidCounter}`;
}

export interface ProductOptionGroupsSectionProps {
  /** All option groups currently held in the drawer draft copy. */
  draftGroups: AdminOptionGroup[];
  /** Group IDs currently ticked for the product being created or edited. */
  selectedGroupIds: string[];
  /** Existing catalog presets, used to display shared "Used by: ..." usage notes. */
  presets: PresetMeal[];
  onChangeDraftGroups: (nextGroups: AdminOptionGroup[]) => void;
  onChangeSelectedGroupIds: (nextIds: string[]) => void;
}

/**
 * Validates ticked, non-archived option groups before sending a catalog save request,
 * mirroring backend `CatalogValidator.java` rules:
 * - Every ticked group has a non-empty name and at least one active named option.
 * - Every active option row in a ticked group has a non-empty name.
 * - Required groups have an active default option selected.
 */
export function validateSelectedOptionGroups(
  draftGroups: AdminOptionGroup[],
  selectedGroupIds: string[]
): string | null {
  const selectedSet = new Set(selectedGroupIds);

  for (const group of draftGroups) {
    if (!selectedSet.has(group.id) || group.archived) continue;

    const groupName = group.name.trim();
    if (!groupName) {
      return "Every selected preparation option group must have a name.";
    }

    const activeOptions = group.options.filter((opt) => !opt.archived);
    if (activeOptions.some((opt) => !opt.name.trim())) {
      return `Every active option in "${groupName}" must have a name (archive or remove any blank option).`;
    }

    const activeNamedOptions = activeOptions.filter((opt) => opt.name.trim().length > 0);
    if (activeNamedOptions.length === 0) {
      return `Option group "${groupName}" must have at least one active option.`;
    }

    if (group.required) {
      const hasValidDefault = Boolean(
        group.defaultOptionId &&
          activeNamedOptions.some((opt) => opt.id === group.defaultOptionId)
      );
      if (!hasValidDefault) {
        return `Please select an active default option for required group "${groupName}".`;
      }
    }
  }

  return null;
}

/**
 * Preparation Options checklist and inline shared-group editor rendered inside
 * the Admin Product Drawer below Optional Extras / Add-ons.
 */
export function ProductOptionGroupsSection({
  draftGroups,
  selectedGroupIds,
  presets,
  onChangeDraftGroups,
  onChangeSelectedGroupIds,
}: ProductOptionGroupsSectionProps) {
  const selectedSet = new Set(selectedGroupIds);

  // List every non-archived group, plus any already-archived group currently attached
  // to the edited product so the admin can see and intentionally untick it.
  const visibleGroups = draftGroups.filter(
    (group) => !group.archived || selectedSet.has(group.id)
  );

  function toggleGroupSelection(groupId: string) {
    if (selectedSet.has(groupId)) {
      onChangeSelectedGroupIds(selectedGroupIds.filter((id) => id !== groupId));
    } else {
      onChangeSelectedGroupIds([...selectedGroupIds, groupId]);
    }
  }

  function handleAddNewGroup() {
    const newGroupId = nextDraftId(DRAFT_GROUP_ID_PREFIX);
    const firstOptionId = nextDraftId(DRAFT_OPTION_ID_PREFIX);
    const created: AdminOptionGroup = {
      id: newGroupId,
      name: "",
      required: true,
      defaultOptionId: null,
      archived: false,
      options: [
        {
          id: firstOptionId,
          name: "",
          archived: false,
        },
      ],
    };
    onChangeDraftGroups([...draftGroups, created]);
    onChangeSelectedGroupIds([...selectedGroupIds, newGroupId]);
  }

  function handleDiscardDraftGroup(groupId: string) {
    onChangeDraftGroups(draftGroups.filter((g) => g.id !== groupId));
    onChangeSelectedGroupIds(selectedGroupIds.filter((id) => id !== groupId));
  }

  function updateGroup(
    groupId: string,
    updater: (group: AdminOptionGroup) => AdminOptionGroup
  ) {
    onChangeDraftGroups(
      draftGroups.map((group) => (group.id === groupId ? updater(group) : group))
    );
  }

  function handleToggleOptionArchive(groupId: string, optionId: string) {
    updateGroup(groupId, (group) => {
      let clearingDefault = false;
      const nextOptions = group.options.map((opt) => {
        if (opt.id !== optionId) return opt;
        const nextArchived = !opt.archived;
        if (nextArchived && group.defaultOptionId === optionId) {
          clearingDefault = true;
        }
        return { ...opt, archived: nextArchived };
      });

      return {
        ...group,
        options: nextOptions,
        defaultOptionId: clearingDefault ? null : group.defaultOptionId,
      };
    });
  }

  function handleRemoveDraftOption(groupId: string, optionId: string) {
    updateGroup(groupId, (group) => ({
      ...group,
      options: group.options.filter((opt) => opt.id !== optionId),
      defaultOptionId:
        group.defaultOptionId === optionId ? null : group.defaultOptionId,
    }));
  }

  function handleAddOption(groupId: string) {
    const newOption: AdminPrepOption = {
      id: nextDraftId(DRAFT_OPTION_ID_PREFIX),
      name: "",
      archived: false,
    };
    updateGroup(groupId, (group) => ({
      ...group,
      options: [...group.options, newOption],
    }));
  }

  return (
    <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800/80">
      <div className="flex items-center justify-between gap-2">
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
            Preparation Options
          </label>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Included meal choices (all ₦0 · shared across products)
          </p>
        </div>
        <button
          type="button"
          onClick={handleAddNewGroup}
          className="inline-flex items-center gap-1 text-xs text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 font-bold transition-colors shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>New option group</span>
        </button>
      </div>

      {visibleGroups.length === 0 ? (
        <p className="text-xs text-slate-500 italic">
          No preparation option groups yet. Click &ldquo;+ New option group&rdquo; to add choices like Egg Style or Bread Prep.
        </p>
      ) : (
        <div className="space-y-3">
          {visibleGroups.map((group) => {
            const isTicked = selectedSet.has(group.id);
            const isNewDraftGroup = group.id.startsWith(DRAFT_GROUP_ID_PREFIX);
            const activeOptions = group.options.filter((o) => !o.archived);
            const activeOptionCount = activeOptions.length;
            const hasValidRequiredDefault =
              !group.required ||
              Boolean(
                group.defaultOptionId &&
                  activeOptions.some((o) => o.id === group.defaultOptionId)
              );

            const usedByNames = isNewDraftGroup
              ? []
              : presets
                  .filter(
                    (p) =>
                      Array.isArray(p.optionGroupIds) &&
                      p.optionGroupIds.includes(group.id)
                  )
                  .map((p) => p.name)
                  .filter(Boolean);

            const checkboxId = `prep-group-checkbox-${group.id}`;

            return (
              <div
                key={group.id}
                className={`rounded-xl border transition-colors ${
                  isTicked
                    ? "border-amber-300 bg-amber-50/40 dark:border-amber-500/40 dark:bg-slate-950/70"
                    : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40"
                }`}
              >
                {/* Header row: checkbox + group title + status pills */}
                <div className="flex items-start gap-3 p-3">
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={isTicked}
                    onChange={() => toggleGroupSelection(group.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 accent-amber-500 cursor-pointer shrink-0"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={checkboxId}
                        className="text-sm font-bold text-slate-900 dark:text-slate-100 cursor-pointer truncate"
                      >
                        {group.name.trim() || "Untitled option group"}
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {group.archived && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30">
                            Archived
                          </span>
                        )}
                        {isNewDraftGroup && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30">
                            New
                          </span>
                        )}
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                          {group.required ? "Required" : "Optional"} · {activeOptionCount} active
                        </span>
                        {isNewDraftGroup && (
                          <button
                            type="button"
                            onClick={() => handleDiscardDraftGroup(group.id)}
                            title="Discard unsaved option group"
                            aria-label={`Discard draft group ${group.name || "Untitled"}`}
                            className="w-6 h-6 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 dark:border-red-500/25 flex items-center justify-center transition-colors"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Shared usage note */}
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      {isNewDraftGroup ? (
                        "New group — will be created and linked to this product on save."
                      ) : usedByNames.length > 0 ? (
                        <>
                          Used by:{" "}
                          <span className="text-slate-800 dark:text-slate-300 font-medium">
                            {usedByNames.join(", ")}
                          </span>
                          . Changes apply to all of them.
                        </>
                      ) : (
                        "Not used by any saved product yet."
                      )}
                    </p>
                  </div>
                </div>

                {/* Archived linked notice when ticked */}
                {isTicked && group.archived && (
                  <div className="px-3 pb-3 pt-1 border-t border-slate-200 dark:border-slate-800/80">
                    <p className="text-[11px] text-amber-800 dark:text-amber-300/90">
                      This option group is archived on the backend. Untick it above to detach it from this product.
                    </p>
                  </div>
                )}

                {/* Expanded editor when ticked & active */}
                {isTicked && !group.archived && (
                  <div className="px-3 pb-3.5 pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-3.5">
                    {/* Group Name */}
                    <div className="space-y-1">
                      <label
                        htmlFor={`group-name-${group.id}`}
                        className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block"
                      >
                        Group Name *
                      </label>
                      <input
                        id={`group-name-${group.id}`}
                        type="text"
                        maxLength={120}
                        placeholder="e.g. Egg Style"
                        value={group.name}
                        onChange={(e) =>
                          updateGroup(group.id, (prev) => ({
                            ...prev,
                            name: e.target.value,
                          }))
                        }
                        className="w-full text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
                      />
                    </div>

                    {/* Required toggle */}
                    <div className="flex items-center justify-between rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3 py-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Required selection
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Customers must choose one active option
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={group.required}
                        aria-label={`Require selection for ${group.name || "option group"}`}
                        onClick={() =>
                          updateGroup(group.id, (prev) => ({
                            ...prev,
                            required: !prev.required,
                          }))
                        }
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                          group.required
                            ? "bg-emerald-500"
                            : "bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            group.required ? "translate-x-5.5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </div>

                    {/* Options rows */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                          Options (Default / Name)
                        </span>
                        <div className="flex items-center gap-3">
                          {!group.required && group.defaultOptionId && (
                            <button
                              type="button"
                              onClick={() =>
                                updateGroup(group.id, (prev) => ({
                                  ...prev,
                                  defaultOptionId: null,
                                }))
                              }
                              className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 underline underline-offset-2"
                            >
                              Clear default
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAddOption(group.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 font-bold"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>Add option</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {group.options.map((opt) => {
                          const isDefault = group.defaultOptionId === opt.id;
                          const isNewDraftOption = opt.id.startsWith(
                            DRAFT_OPTION_ID_PREFIX
                          );

                          return (
                            <div
                              key={opt.id}
                              className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                                opt.archived
                                  ? "border-slate-200 bg-slate-100/70 dark:border-slate-800/70 dark:bg-slate-950/30 opacity-70"
                                  : isDefault
                                    ? "border-amber-300 bg-amber-50/50 dark:border-amber-500/40 dark:bg-slate-900/80"
                                    : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/80"
                              }`}
                            >
                              {/* Default radio button (active options only) */}
                              {!opt.archived ? (
                                <label
                                  className="flex items-center gap-1.5 cursor-pointer shrink-0"
                                  title="Set as default option"
                                >
                                  <input
                                    type="radio"
                                    name={`default-option-${group.id}`}
                                    checked={isDefault}
                                    onChange={() =>
                                      updateGroup(group.id, (prev) => ({
                                        ...prev,
                                        defaultOptionId: opt.id,
                                      }))
                                    }
                                    aria-label={`Default option: ${opt.name || "option"}`}
                                    className="h-3.5 w-3.5 accent-amber-500 cursor-pointer"
                                  />
                                  <span
                                    className={`text-[10px] font-semibold uppercase tracking-wide ${
                                      isDefault
                                        ? "text-amber-700 dark:text-amber-400"
                                        : "text-slate-500"
                                    }`}
                                  >
                                    Def
                                  </span>
                                </label>
                              ) : (
                                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 px-1 shrink-0">
                                  Archived
                                </span>
                              )}

                              {/* Option name */}
                              <input
                                type="text"
                                maxLength={120}
                                disabled={opt.archived}
                                placeholder="Option name (e.g. Poached)"
                                value={opt.name}
                                aria-label={`Option name in ${group.name || "group"}`}
                                onChange={(e) =>
                                  updateGroup(group.id, (prev) => ({
                                    ...prev,
                                    options: prev.options.map((item) =>
                                      item.id === opt.id
                                        ? { ...item, name: e.target.value }
                                        : item
                                    ),
                                  }))
                                }
                                className={`flex-1 min-w-0 text-xs border focus:border-amber-500 rounded-md px-2.5 py-1.5 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none ${
                                  opt.archived
                                    ? "bg-slate-100 dark:bg-slate-950 text-slate-500 line-through cursor-not-allowed border-slate-200 dark:border-slate-800"
                                    : "bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                                }`}
                              />

                              {/* Saved options can ONLY be archived/restored; unsaved rows can be removed */}
                              {isNewDraftOption ? (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDraftOption(group.id, opt.id)}
                                  title="Remove unsaved option"
                                  aria-label={`Remove unsaved option ${opt.name || ""}`}
                                  className="px-2 py-1 text-[11px] font-semibold rounded-md bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 dark:border-red-500/25 shrink-0 inline-flex items-center gap-1 transition-colors"
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
                                  <span>Remove</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleOptionArchive(group.id, opt.id)}
                                  aria-label={
                                    opt.archived
                                      ? `Restore option ${opt.name}`
                                      : `Archive option ${opt.name}`
                                  }
                                  className={`px-2 py-1 text-[11px] font-semibold rounded-md border shrink-0 inline-flex items-center gap-1 transition-colors ${
                                    opt.archived
                                      ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30"
                                      : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700"
                                  }`}
                                >
                                  {opt.archived ? (
                                    <>
                                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                      <span>Restore</span>
                                    </>
                                  ) : (
                                    <>
                                      <Archive className="w-3 h-3" aria-hidden="true" />
                                      <span>Archive</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {activeOptionCount === 0 && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400">
                          Add or restore at least one active option for this group.
                        </p>
                      )}
                      {activeOptionCount > 0 && !hasValidRequiredDefault && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400">
                          Select an active default option (radio) before saving.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
