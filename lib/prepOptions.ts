import type {
  OrderItemOption,
  PresetOptionGroup,
  SelectedExtra,
  SelectedPrepOption,
} from '@/lib/types';

/**
 * Resolves the default preparation option for each group on a preset meal,
 * preferring `group.defaultOptionId` and falling back to the first available
 * option if the default ID is absent or unmatched.
 */
export function getDefaultPrepOptions(
  optionGroups?: PresetOptionGroup[] | null
): SelectedPrepOption[] {
  if (!optionGroups || optionGroups.length === 0) return [];

  const defaults: SelectedPrepOption[] = [];
  for (const group of optionGroups) {
    if (!group.options || group.options.length === 0) continue;
    const matched =
      group.options.find((opt) => opt.id === group.defaultOptionId) ??
      group.options[0];
    if (matched) {
      defaults.push({
        groupId: group.id,
        groupName: group.name,
        optionId: matched.id,
        optionName: matched.name,
      });
    }
  }
  return defaults;
}

/**
 * Builds a deterministic cart line identity key combining:
 *   `presetId` + extras sorted by `extraId` + prep options sorted by `groupId`.
 *
 * Ensures identical meal customizations merge by incrementing quantity, while
 * distinct preparation choices (e.g. `Boiled / Untoasted` vs `Fried / Toasted`)
 * remain separate lines in the cart.
 */
export function buildCartLineKey(
  presetId: string,
  extras: SelectedExtra[] = [],
  options: SelectedPrepOption[] = []
): string {
  const sortedExtraIds = [...extras]
    .map((e) => e.extraId)
    .filter(Boolean)
    .sort()
    .join(',');

  const sortedOptionPairs = [...options]
    .filter((o) => o.groupId && o.optionId)
    .sort((a, b) => a.groupId.localeCompare(b.groupId))
    .map((o) => `${o.groupId}=${o.optionId}`)
    .join(',');

  return `${presetId}|ex:${sortedExtraIds}|opt:${sortedOptionPairs}`;
}

/**
 * Formats selected/resolved preparation options into a concise customer-facing
 * summary string: e.g. `"Egg Style: Boiled · Bread Prep: Untoasted"`.
 * Returns an empty string when `options` is empty or undefined.
 */
export function formatPrepOptionsLabel(
  options?: Array<SelectedPrepOption | OrderItemOption> | null
): string {
  if (!options || options.length === 0) return '';
  return options
    .map((opt) => {
      const group = (opt.groupName || opt.groupId || '').trim();
      const value = (opt.optionName || opt.optionId || '').trim();
      if (group && value) return `${group}: ${value}`;
      return value || group;
    })
    .filter(Boolean)
    .join(' · ');
}

/**
 * Normalizes `SelectedPrepOption[]` into the minimal `{ groupId, optionId }[]`
 * payload expected by backend `POST /api/v1/orders/quote`.
 */
export function toQuoteOptionPayload(
  options?: Array<{ groupId?: string; optionId?: string }> | null
): Array<{ groupId: string; optionId: string }> {
  if (!Array.isArray(options) || options.length === 0) return [];
  const seenGroups = new Set<string>();
  const result: Array<{ groupId: string; optionId: string }> = [];

  for (const opt of options) {
    const groupId = typeof opt?.groupId === 'string' ? opt.groupId.trim() : '';
    const optionId = typeof opt?.optionId === 'string' ? opt.optionId.trim() : '';
    if (!groupId || !optionId || seenGroups.has(groupId)) continue;
    seenGroups.add(groupId);
    result.push({ groupId, optionId });
  }
  return result;
}
