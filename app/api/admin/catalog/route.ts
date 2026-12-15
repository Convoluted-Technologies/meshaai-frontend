import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { getServerAdminToken } from '@/lib/backend-auth';
import type {
  AdminOptionGroup,
  AdminPrepOption,
  RFCViolation,
} from '@/lib/types';

const BACKEND_BASE =
  process.env.BACKEND_URL ||
  'https://Meeshaai-mainframe-744177391644.europe-west1.run.app';

const NEW_GROUP_ID_PREFIX = 'new-grp-';
const NEW_OPTION_ID_PREFIX = 'new-opt-';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getAdminToken(req: NextRequest): string {
  return (
    req.cookies.get('admin_token')?.value ||
    req.headers.get('authorization')?.replace('Bearer ', '') ||
    ''
  );
}

/** Convert a name to a valid backend slug: ^[a-z0-9-]+$ */
function toSlug(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * Builds a unique slug from `name` against `takenIds`, appending a short
 * alphanumeric/counter suffix when a slug is already taken or empty.
 */
function buildUniqueSlug(
  name: string,
  takenIds: Set<string>,
  fallbackPrefix: string
): string {
  const rawSlug = toSlug(name);
  const base = rawSlug || `${fallbackPrefix}-${Date.now().toString(36)}`;

  if (!takenIds.has(base)) {
    takenIds.add(base);
    return base;
  }

  const timeSuffix = Date.now().toString(36).slice(-4);
  const clippedBase = base.slice(0, 40).replace(/-+$/g, '') || fallbackPrefix;
  let candidate = `${clippedBase}-${timeSuffix}`.slice(0, 48);
  let counter = 2;

  while (takenIds.has(candidate)) {
    const suffix = `${timeSuffix}-${counter}`;
    const maxPrefixLen = Math.max(1, 47 - suffix.length);
    const prefix = clippedBase.slice(0, maxPrefixLen).replace(/-+$/g, '') || fallbackPrefix;
    candidate = `${prefix}-${suffix}`;
    counter += 1;
  }

  takenIds.add(candidate);
  return candidate;
}

async function parseSafeJson(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return {};
  const text = await res.text().catch(() => '');
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { detail: text };
  }
}

interface ExtractedProblem {
  code?: string;
  detail: string;
  violations: RFCViolation[];
}

function normalizeViolationList(raw: unknown): RFCViolation[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (isRecord(item)) {
        return {
          field:
            typeof item.field === 'string'
              ? item.field
              : typeof item.pointer === 'string'
                ? item.pointer
                : undefined,
          message:
            typeof item.message === 'string'
              ? item.message
              : typeof item.defaultMessage === 'string'
                ? item.defaultMessage
                : JSON.stringify(item),
        };
      }
      return { message: String(item) };
    });
  }

  if (isRecord(raw)) {
    const list: RFCViolation[] = [];
    for (const [field, messages] of Object.entries(raw)) {
      if (Array.isArray(messages)) {
        for (const msg of messages) {
          list.push({ field, message: String(msg) });
        }
      } else if (messages !== undefined && messages !== null) {
        list.push({ field, message: String(messages) });
      }
    }
    return list;
  }

  return [];
}

function extractProblemFields(
  raw: unknown,
  fallbackDetail: string
): ExtractedProblem {
  if (!isRecord(raw)) {
    return { detail: fallbackDetail, violations: [] };
  }

  const props = isRecord(raw.properties) ? raw.properties : undefined;
  const codeCandidate =
    raw.code ?? raw.errorCode ?? props?.code ?? props?.errorCode;
  const code =
    typeof codeCandidate === 'string' && codeCandidate.trim()
      ? codeCandidate.trim()
      : undefined;

  const detailCandidate = raw.detail ?? raw.message ?? raw.title;
  const detail =
    typeof detailCandidate === 'string' && detailCandidate.trim()
      ? detailCandidate.trim()
      : fallbackDetail;

  const violationsSource =
    props?.errors ?? props?.violations ?? raw.violations ?? raw.errors;
  const violations = normalizeViolationList(violationsSource);

  return { code, detail, violations };
}

interface RawBackendOption {
  id?: unknown;
  name?: unknown;
  archived?: unknown;
}

interface RawBackendOptionGroup {
  id?: unknown;
  name?: unknown;
  required?: unknown;
  defaultOptionId?: unknown;
  archived?: unknown;
  options?: unknown;
}

function normalizeAdminOptionGroup(raw: RawBackendOptionGroup): AdminOptionGroup {
  const optionsRaw = Array.isArray(raw.options) ? raw.options : [];
  const options: AdminPrepOption[] = optionsRaw
    .filter((o): o is RawBackendOption => isRecord(o))
    .map((o) => ({
      id: String(o.id ?? ''),
      name: String(o.name ?? ''),
      archived: Boolean(o.archived),
    }));

  const defaultIdRaw =
    typeof raw.defaultOptionId === 'string' && raw.defaultOptionId.trim()
      ? raw.defaultOptionId.trim()
      : null;

  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    required: raw.required === undefined ? true : Boolean(raw.required),
    defaultOptionId: defaultIdRaw,
    archived: Boolean(raw.archived),
    options,
  };
}

function hasOptionGroupChanged(
  next: {
    name: string;
    required: boolean;
    defaultOptionId: string | null;
    options: AdminPrepOption[];
  },
  existing: AdminOptionGroup
): boolean {
  if (next.name !== existing.name.trim()) return true;
  if (next.required !== existing.required) return true;
  if ((next.defaultOptionId ?? null) !== (existing.defaultOptionId ?? null)) {
    return true;
  }
  if (next.options.length !== existing.options.length) return true;

  for (let i = 0; i < next.options.length; i += 1) {
    const a = next.options[i];
    const b = existing.options[i];
    if (
      a.id !== b.id ||
      a.name !== b.name.trim() ||
      a.archived !== b.archived
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Direct fetch to backend modifier endpoint — bypasses backendFetch wrapper
 * to guarantee exact Content-Type and Authorization headers, no interference.
 */
async function modifierFetch(
  path: string,
  method: 'POST' | 'PUT',
  body: Record<string, unknown>,
  token: string
): Promise<Response> {
  const url = `${BACKEND_BASE}/api/v1${path}`;
  return fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

// ── GET ───────────────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const token = getAdminToken(req) || (await getServerAdminToken()) || '';
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

    const [presetsRes, modifiersRes, optionGroupsRes] = await Promise.all([
      backendFetch('/admin/presets', { method: 'GET' }, h),
      backendFetch('/admin/modifiers', { method: 'GET' }, h),
      backendFetch('/admin/option-groups', { method: 'GET' }, h),
    ]);

    if (!presetsRes.ok) {
      const errRaw = await parseSafeJson(presetsRes);
      const err = extractProblemFields(errRaw, 'Failed to load presets');
      return NextResponse.json(
        {
          success: false,
          ...(err.code ? { code: err.code } : {}),
          detail: err.detail,
        },
        { status: presetsRes.status }
      );
    }

    if (!optionGroupsRes.ok) {
      const errRaw = await parseSafeJson(optionGroupsRes);
      const err = extractProblemFields(errRaw, 'Failed to load option groups');
      return NextResponse.json(
        {
          success: false,
          ...(err.code ? { code: err.code } : {}),
          detail: err.detail,
        },
        { status: optionGroupsRes.status }
      );
    }

    const rawPresetsJson = await parseSafeJson(presetsRes);
    const rawModifiersJson = modifiersRes.ok ? await parseSafeJson(modifiersRes) : [];
    const rawOptionGroupsJson = await parseSafeJson(optionGroupsRes);

    const rawPresets = Array.isArray(rawPresetsJson) ? rawPresetsJson : [];
    const rawModifiers = Array.isArray(rawModifiersJson) ? rawModifiersJson : [];
    const rawOptionGroups = Array.isArray(rawOptionGroupsJson)
      ? rawOptionGroupsJson
      : [];

    const modById: Record<string, Record<string, unknown>> = {};
    for (const m of rawModifiers) {
      if (isRecord(m) && typeof m.id === 'string') {
        modById[m.id] = m;
      }
    }

    const optionGroups: AdminOptionGroup[] = rawOptionGroups
      .filter((g): g is RawBackendOptionGroup => isRecord(g))
      .map(normalizeAdminOptionGroup);

    const presets = rawPresets
      .filter((p): p is Record<string, unknown> => isRecord(p))
      .map((p) => {
        const priceObj = isRecord(p.price) ? p.price : undefined;
        const allowedModIds = Array.isArray(p.allowedModifierIds)
          ? p.allowedModifierIds.map(String)
          : [];
        const optionGroupIds = Array.isArray(p.optionGroupIds)
          ? p.optionGroupIds.map(String)
          : [];

        return {
          id: String(p.id ?? ''),
          name: String(p.name ?? ''),
          description: typeof p.description === 'string' ? p.description : '',
          components: Array.isArray(p.components) ? p.components.map(String) : [],
          priceKobo:
            typeof p.basePrice === 'number'
              ? p.basePrice
              : typeof priceObj?.amountMinor === 'number'
                ? priceObj.amountMinor
                : 0,
          imageUrl: typeof p.imageUrl === 'string' ? p.imageUrl : '',
          isAvailable: !p.archived,
          extras: allowedModIds
            .map((mid: string) => {
              const m = modById[mid];
              if (!m || m.archived) return null;
              const unitPriceObj = isRecord(m.unitPrice) ? m.unitPrice : undefined;
              return {
                id: String(m.id ?? mid),
                name: String(m.name ?? ''),
                priceKobo: unitPriceObj
                  ? Number(unitPriceObj.amountMinor ?? 0)
                  : Number(m.unitPrice ?? 0),
              };
            })
            .filter(Boolean),
          optionGroupIds,
          createdAt:
            typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
          updatedAt:
            typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
        };
      });

    return NextResponse.json({
      success: true,
      presets,
      optionGroups,
      versions: [],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load catalog';
    return NextResponse.json({ success: false, detail: message }, { status: 502 });
  }
}

// ── Shared modifier upsert logic ─────────────────────────────────────────────
interface DraftExtraInput {
  id?: string;
  name?: string;
  priceKobo?: number;
  maxQuantity?: number;
}

async function upsertExtras(
  extras: DraftExtraInput[],
  token: string
): Promise<{ ids: string[]; error: string | null }> {
  const ids: string[] = [];

  for (const extra of extras) {
    if (!String(extra.name || '').trim()) continue;

    // kobo value — already stored as kobo in editingPreset.extras[].priceKobo
    const unitPrice = Math.round(Number(extra.priceKobo ?? 0));
    const maxQuantity = extra.maxQuantity ? Number(extra.maxQuantity) : 5;
    const isExisting = extra.id && !String(extra.id).startsWith('ext-');

    if (isExisting) {
      // Update existing modifier
      const body = {
        name: String(extra.name).trim().slice(0, 120),
        unitPrice,
        maxQuantity,
      };
      console.log(`[modifier] PUT ${extra.id}:`, JSON.stringify(body));
      const r = await modifierFetch(`/admin/modifiers/${extra.id}`, 'PUT', body, token);
      const raw = await parseSafeJson(r);
      console.log(`[modifier] PUT ${extra.id} → ${r.status}:`, JSON.stringify(raw));
      if (extra.id) ids.push(extra.id); // link regardless — update failure shouldn't block save
      continue;
    }

    // Create new modifier with unique slug id
    const modId = `${toSlug(String(extra.name || ''))}-${Date.now().toString(36)}`;
    const body = {
      id: modId,
      name: String(extra.name).trim().slice(0, 120),
      unitPrice,
      maxQuantity,
    };
    console.log(`[modifier] POST new:`, JSON.stringify(body));
    const r = await modifierFetch('/admin/modifiers', 'POST', body, token);
    const raw = await parseSafeJson(r);
    console.log(`[modifier] POST ${modId} → ${r.status}:`, JSON.stringify(raw));

    if (r.ok) {
      ids.push(modId);
    } else {
      const err = extractProblemFields(raw, `HTTP ${r.status}`);
      return { ids, error: `Failed to save extra "${extra.name}": ${err.detail}` };
    }
  }

  return { ids, error: null };
}

// ── Shared option-group upsert logic ──────────────────────────────────────────
interface DraftOptionInput {
  id?: string;
  name?: string;
  archived?: boolean;
}

interface DraftOptionGroupInput {
  id?: string;
  name?: string;
  required?: boolean;
  defaultOptionId?: string | null;
  archived?: boolean;
  options?: DraftOptionInput[];
}

interface UpsertOptionGroupsResult {
  idMap: Map<string, string>;
  savedGroups: AdminOptionGroup[];
  error: string | null;
  status?: number;
  code?: string;
  violations?: RFCViolation[];
}

/**
 * Persists new option groups via `POST /admin/option-groups` and updates
 * modified existing groups via `PUT /admin/option-groups/{id}`.
 * Unchanged existing groups are skipped so routine product edits emit zero
 * option-group writes. Stops on the first backend failure and forwards its
 * `detail`, `code`, and field `violations`.
 */
async function upsertOptionGroups(
  groups: DraftOptionGroupInput[],
  token: string
): Promise<UpsertOptionGroupsResult> {
  const idMap = new Map<string, string>();
  const savedGroups: AdminOptionGroup[] = [];

  if (!Array.isArray(groups) || groups.length === 0) {
    return { idMap, savedGroups, error: null };
  }

  const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const existingRes = await backendFetch('/admin/option-groups', { method: 'GET' }, h);
  if (!existingRes.ok) {
    const errRaw = await parseSafeJson(existingRes);
    const err = extractProblemFields(errRaw, 'Failed to load existing option groups');
    return {
      idMap,
      savedGroups,
      error: err.detail,
      status: existingRes.status,
      code: err.code,
      violations: err.violations,
    };
  }

  const existingRaw = await parseSafeJson(existingRes);
  const existingList = Array.isArray(existingRaw)
    ? existingRaw
        .filter((g): g is RawBackendOptionGroup => isRecord(g))
        .map(normalizeAdminOptionGroup)
    : [];

  const existingById = new Map<string, AdminOptionGroup>();
  const takenGroupIds = new Set<string>();
  for (const g of existingList) {
    if (g.id) {
      existingById.set(g.id, g);
      takenGroupIds.add(g.id);
    }
  }

  for (const draft of groups) {
    const rawDraftId = typeof draft.id === 'string' ? draft.id.trim() : '';
    const isNewGroup = !rawDraftId || rawDraftId.startsWith(NEW_GROUP_ID_PREFIX);
    const existingGroup = !isNewGroup ? existingById.get(rawDraftId) : undefined;
    const groupName = String(draft.name ?? '').trim();

    const takenOptionIds = new Set<string>(
      existingGroup ? existingGroup.options.map((o) => o.id) : []
    );
    const optionIdMap = new Map<string, string>();
    const normalizedOptions: AdminPrepOption[] = [];

    for (const opt of Array.isArray(draft.options) ? draft.options : []) {
      const rawOptId = typeof opt.id === 'string' ? opt.id.trim() : '';
      const isNewOption = !rawOptId || rawOptId.startsWith(NEW_OPTION_ID_PREFIX);
      const optName = String(opt.name ?? '').trim();

      if (isNewOption) {
        if (!optName) continue;
        const finalOptId = buildUniqueSlug(optName, takenOptionIds, 'option');
        if (rawOptId) {
          optionIdMap.set(rawOptId, finalOptId);
        }
        normalizedOptions.push({
          id: finalOptId,
          name: optName,
          archived: Boolean(opt.archived),
        });
      } else {
        takenOptionIds.add(rawOptId);
        optionIdMap.set(rawOptId, rawOptId);
        normalizedOptions.push({
          id: rawOptId,
          name: optName,
          archived: Boolean(opt.archived),
        });
      }
    }

    const rawDefaultId =
      typeof draft.defaultOptionId === 'string' && draft.defaultOptionId.trim()
        ? draft.defaultOptionId.trim()
        : null;
    const defaultOptionId = rawDefaultId
      ? (optionIdMap.get(rawDefaultId) ?? rawDefaultId)
      : null;
    const required = draft.required === undefined ? true : Boolean(draft.required);

    if (isNewGroup) {
      const finalGroupId = buildUniqueSlug(groupName, takenGroupIds, 'group');
      const postBody = {
        id: finalGroupId,
        name: groupName,
        required,
        defaultOptionId,
        options: normalizedOptions,
      };
      console.log('[option-groups] POST new:', JSON.stringify(postBody));
      const r = await backendFetch(
        '/admin/option-groups',
        { method: 'POST', body: JSON.stringify(postBody) },
        h
      );
      const raw = await parseSafeJson(r);
      console.log(`[option-groups] POST ${finalGroupId} → ${r.status}:`, JSON.stringify(raw));

      if (!r.ok) {
        const err = extractProblemFields(
          raw,
          `Failed to create option group "${groupName || finalGroupId}"`
        );
        return {
          idMap,
          savedGroups,
          error: err.detail,
          status: r.status,
          code: err.code,
          violations: err.violations,
        };
      }

      const persistedGroup: AdminOptionGroup =
        isRecord(raw) && typeof raw.id === 'string'
          ? normalizeAdminOptionGroup(raw as RawBackendOptionGroup)
          : {
              id: finalGroupId,
              name: groupName,
              required,
              defaultOptionId,
              archived: false,
              options: normalizedOptions,
            };

      if (rawDraftId) {
        idMap.set(rawDraftId, persistedGroup.id);
      }
      savedGroups.push(persistedGroup);
      continue;
    }

    // Existing option group: preserve ID and PUT only if any field changed
    idMap.set(rawDraftId, rawDraftId);
    const changed =
      !existingGroup ||
      hasOptionGroupChanged(
        {
          name: groupName,
          required,
          defaultOptionId,
          options: normalizedOptions,
        },
        existingGroup
      );

    if (!changed) {
      continue;
    }

    const putBody = {
      name: groupName,
      required,
      defaultOptionId,
      options: normalizedOptions,
    };
    console.log(`[option-groups] PUT ${rawDraftId}:`, JSON.stringify(putBody));
    const r = await backendFetch(
      `/admin/option-groups/${encodeURIComponent(rawDraftId)}`,
      { method: 'PUT', body: JSON.stringify(putBody) },
      h
    );
    const raw = await parseSafeJson(r);
    console.log(`[option-groups] PUT ${rawDraftId} → ${r.status}:`, JSON.stringify(raw));

    if (!r.ok) {
      const err = extractProblemFields(
        raw,
        `Failed to update option group "${groupName || rawDraftId}"`
      );
      return {
        idMap,
        savedGroups,
        error: err.detail,
        status: r.status,
        code: err.code,
        violations: err.violations,
      };
    }

    const persistedGroup: AdminOptionGroup =
      isRecord(raw) && typeof raw.id === 'string'
        ? normalizeAdminOptionGroup(raw as RawBackendOptionGroup)
        : {
            id: rawDraftId,
            name: groupName,
            required,
            defaultOptionId,
            archived: Boolean(existingGroup?.archived),
            options: normalizedOptions,
          };
    savedGroups.push(persistedGroup);
  }

  return { idMap, savedGroups, error: null };
}

function resolveOptionGroupIds(
  rawGroupIds: unknown,
  idMap: Map<string, string>
): string[] | undefined {
  if (!Array.isArray(rawGroupIds)) return undefined;
  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const rawId of rawGroupIds) {
    const key = typeof rawId === 'string' ? rawId.trim() : '';
    if (!key) continue;
    const mapped = idMap.get(key) ?? key;
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      resolved.push(mapped);
    }
  }
  return resolved;
}

// ── POST: create preset ───────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const token = getAdminToken(req) || (await getServerAdminToken()) || '';
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const body = await req.json();
    const { type = 'preset', ...data } = body;

    // Standalone modifier create
    if (type === 'modifier') {
      const mb = {
        id: data.id || `${toSlug(data.name)}-${Date.now().toString(36)}`,
        name: String(data.name).trim().slice(0, 120),
        unitPrice: Math.round(Number(data.unitPrice ?? data.priceKobo ?? 0)),
        maxQuantity: data.maxQuantity ? Number(data.maxQuantity) : 5,
      };
      const r = await modifierFetch('/admin/modifiers', 'POST', mb, token);
      const raw = await parseSafeJson(r);
      if (!r.ok) {
        const err = extractProblemFields(raw, 'Failed to create modifier');
        return NextResponse.json(
          { success: false, ...(err.code ? { code: err.code } : {}), detail: err.detail },
          { status: r.status }
        );
      }
      return NextResponse.json({ success: true, data: raw });
    }

    // Step 1a — create extras as modifiers
    const validExtras: DraftExtraInput[] = (data.extras || []).filter(
      (e: DraftExtraInput) => String(e.name || '').trim()
    );
    const { ids: allowedModifierIds, error: extrasError } = await upsertExtras(
      validExtras,
      token
    );
    if (extrasError) {
      return NextResponse.json({ success: false, detail: extrasError }, { status: 400 });
    }

    // Step 1b — create/update preparation option groups
    const rawOptionGroups: DraftOptionGroupInput[] = Array.isArray(data.optionGroups)
      ? data.optionGroups
      : [];
    const groupUpsert = await upsertOptionGroups(rawOptionGroups, token);
    if (groupUpsert.error) {
      return NextResponse.json(
        {
          success: false,
          ...(groupUpsert.code ? { code: groupUpsert.code } : {}),
          detail: groupUpsert.error,
          ...(groupUpsert.violations?.length ? { violations: groupUpsert.violations } : {}),
          ...(groupUpsert.savedGroups.length > 0
            ? {
                savedOptionGroups: groupUpsert.savedGroups,
                idMapping: Object.fromEntries(groupUpsert.idMap),
              }
            : {}),
        },
        { status: groupUpsert.status || 400 }
      );
    }

    const resolvedOptionGroupIds = resolveOptionGroupIds(
      data.optionGroupIds,
      groupUpsert.idMap
    );

    // Step 2 — create preset
    const presetId = data.id || toSlug(data.name);
    const pb: Record<string, unknown> = { id: presetId, name: data.name };
    if (data.description) pb.description = data.description;
    if (Array.isArray(data.components) && data.components.length) pb.components = data.components;
    if (data.priceKobo !== undefined) pb.basePrice = Number(data.priceKobo);
    if (data.imageUrl && String(data.imageUrl).startsWith('http')) pb.imageUrl = data.imageUrl;
    if (allowedModifierIds.length > 0) pb.allowedModifierIds = allowedModifierIds;
    if (resolvedOptionGroupIds !== undefined) pb.optionGroupIds = resolvedOptionGroupIds;

    console.log(`[catalog POST] preset body:`, JSON.stringify(pb));
    const pr = await backendFetch(
      '/admin/presets',
      { method: 'POST', body: JSON.stringify(pb) },
      h
    );
    const pRaw = await parseSafeJson(pr);
    console.log(`[catalog POST] preset → ${pr.status}:`, JSON.stringify(pRaw));

    if (!pr.ok) {
      const pErr = extractProblemFields(pRaw, 'Failed to create preset');
      return NextResponse.json(
        {
          success: false,
          ...(pErr.code ? { code: pErr.code } : {}),
          detail: pErr.detail,
          ...(pErr.violations.length > 0 ? { violations: pErr.violations } : {}),
          ...(groupUpsert.savedGroups.length > 0
            ? {
                savedOptionGroups: groupUpsert.savedGroups,
                idMapping: Object.fromEntries(groupUpsert.idMap),
              }
            : {}),
          ...(resolvedOptionGroupIds !== undefined ? { resolvedOptionGroupIds } : {}),
        },
        { status: pr.status }
      );
    }

    return NextResponse.json({ success: true, data: pRaw });
  } catch (err: unknown) {
    console.error('[catalog POST] exception:', err);
    const message = err instanceof Error ? err.message : 'Failed to create preset';
    return NextResponse.json({ success: false, detail: message }, { status: 502 });
  }
}

// ── PUT: update preset ────────────────────────────────────────────────────────
export async function PUT(req: NextRequest) {
  try {
    const token = getAdminToken(req) || (await getServerAdminToken()) || '';
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const body = await req.json();
    const { type = 'preset', id, ...data } = body;

    // Standalone modifier update
    if (type === 'modifier') {
      const mb = {
        name: String(data.name).trim().slice(0, 120),
        unitPrice: Math.round(Number(data.unitPrice ?? data.priceKobo ?? 0)),
        maxQuantity: data.maxQuantity ? Number(data.maxQuantity) : 5,
      };
      const r = await modifierFetch(`/admin/modifiers/${id}`, 'PUT', mb, token);
      const raw = await parseSafeJson(r);
      if (!r.ok) {
        const err = extractProblemFields(raw, 'Failed to update modifier');
        return NextResponse.json(
          { success: false, ...(err.code ? { code: err.code } : {}), detail: err.detail },
          { status: r.status }
        );
      }
      return NextResponse.json({ success: true, data: raw });
    }

    // Step 1a — upsert extras as modifiers
    const validExtras: DraftExtraInput[] = (data.extras || []).filter(
      (e: DraftExtraInput) => String(e.name || '').trim()
    );
    const { ids: allowedModifierIds, error: extrasError } = await upsertExtras(
      validExtras,
      token
    );
    if (extrasError) {
      return NextResponse.json({ success: false, detail: extrasError }, { status: 400 });
    }

    // Step 1b — upsert preparation option groups
    const rawOptionGroups: DraftOptionGroupInput[] = Array.isArray(data.optionGroups)
      ? data.optionGroups
      : [];
    const groupUpsert = await upsertOptionGroups(rawOptionGroups, token);
    if (groupUpsert.error) {
      return NextResponse.json(
        {
          success: false,
          ...(groupUpsert.code ? { code: groupUpsert.code } : {}),
          detail: groupUpsert.error,
          ...(groupUpsert.violations?.length ? { violations: groupUpsert.violations } : {}),
          ...(groupUpsert.savedGroups.length > 0
            ? {
                savedOptionGroups: groupUpsert.savedGroups,
                idMapping: Object.fromEntries(groupUpsert.idMap),
              }
            : {}),
        },
        { status: groupUpsert.status || 400 }
      );
    }

    const resolvedOptionGroupIds =
      resolveOptionGroupIds(data.optionGroupIds, groupUpsert.idMap) ?? [];

    // Step 2 — update preset
    const pb: Record<string, unknown> = { name: data.name };
    if (data.description !== undefined) pb.description = data.description;
    if (Array.isArray(data.components)) pb.components = data.components;
    if (data.priceKobo !== undefined) pb.basePrice = Number(data.priceKobo);
    if (data.imageUrl && String(data.imageUrl).startsWith('http')) pb.imageUrl = data.imageUrl;
    pb.allowedModifierIds = allowedModifierIds; // always send — clears removed extras when empty
    pb.optionGroupIds = resolvedOptionGroupIds; // always send — clears unticked groups when empty

    console.log(`[catalog PUT] preset ${id} body:`, JSON.stringify(pb));
    const pr = await backendFetch(
      `/admin/presets/${id}`,
      { method: 'PUT', body: JSON.stringify(pb) },
      h
    );
    const pRaw = await parseSafeJson(pr);
    console.log(`[catalog PUT] preset → ${pr.status}:`, JSON.stringify(pRaw));

    if (!pr.ok) {
      const pErr = extractProblemFields(pRaw, 'Failed to update preset');
      return NextResponse.json(
        {
          success: false,
          ...(pErr.code ? { code: pErr.code } : {}),
          detail: pErr.detail,
          ...(pErr.violations.length > 0 ? { violations: pErr.violations } : {}),
          ...(groupUpsert.savedGroups.length > 0
            ? {
                savedOptionGroups: groupUpsert.savedGroups,
                idMapping: Object.fromEntries(groupUpsert.idMap),
              }
            : {}),
          resolvedOptionGroupIds,
        },
        { status: pr.status }
      );
    }

    return NextResponse.json({ success: true, data: pRaw });
  } catch (err: unknown) {
    console.error('[catalog PUT] exception:', err);
    const message = err instanceof Error ? err.message : 'Failed to update preset';
    return NextResponse.json({ success: false, detail: message }, { status: 502 });
  }
}

// ── PATCH: toggle availability ────────────────────────────────────────────────
export async function PATCH(req: NextRequest) {
  try {
    const token = getAdminToken(req) || (await getServerAdminToken()) || '';
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const { type = 'preset', id, isAvailable, archived } = await req.json();

    if (!id) return NextResponse.json({ success: false, detail: 'id is required' }, { status: 400 });

    const shouldArchive = archived === true || isAvailable === false;
    const path =
      type === 'modifier'
        ? `/admin/modifiers/${id}/archive?archived=${shouldArchive}`
        : `/admin/presets/${id}/archive?archived=${shouldArchive}`;

    const r = await backendFetch(path, { method: 'POST' }, h);
    const raw = await parseSafeJson(r);
    if (!r.ok) {
      const err = extractProblemFields(raw, 'Failed');
      return NextResponse.json({ success: false, detail: err.detail }, { status: r.status });
    }
    return NextResponse.json({ success: true, data: raw });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed';
    return NextResponse.json({ success: false, detail: message }, { status: 502 });
  }
}

// ── DELETE: archive preset or modifier ───────────────────────────────────────
export async function DELETE(req: NextRequest) {
  try {
    const token = getAdminToken(req) || (await getServerAdminToken()) || '';
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const type = searchParams.get('type') || 'preset';

    if (!id) return NextResponse.json({ success: false, detail: 'id is required' }, { status: 400 });

    const path = type === 'modifier' ? `/admin/modifiers/${id}` : `/admin/presets/${id}`;
    const r = await backendFetch(path, { method: 'DELETE' }, h);
    const raw = await parseSafeJson(r);
    if (!r.ok) {
      const err = extractProblemFields(raw, 'Failed to delete');
      return NextResponse.json({ success: false, detail: err.detail }, { status: r.status });
    }
    return NextResponse.json({ success: true, data: raw });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete';
    return NextResponse.json({ success: false, detail: message }, { status: 502 });
  }
}
