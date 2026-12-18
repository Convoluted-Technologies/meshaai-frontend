"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle } from "lucide-react";
import {
  AdminOptionGroup,
  AdminRefundRecord,
  AdminSessionUser,
  FeedbackItem,
  FeedbackPageResponse,
  Kitchen,
  Order,
  OrderStatus,
  PresetMeal,
  PresetVersionHistory,
} from "@/lib/types";
import {
  ADMIN_SESSION_STORAGE_KEY,
  adminFetch,
  clearClientAdminSession,
  LEGACY_OPS_TOKEN_KEY,
  logoutAdminSession,
  OPS_USER_STORAGE_KEY,
  resetAdminSessionGuard,
  sanitizeAdminSessionUser,
} from "@/lib/adminFetch";
import { formatMinorCurrency } from "@/lib/currency";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  ADMIN_TRANSITION_STATUSES,
  getOrderStatusBadgeClass,
  isAdminRefundableOrderStatus,
} from "@/lib/orderStatus";
import { KitchensTab } from "@/components/admin/KitchensTab";
import { DeliveryFeeRulesSection } from "@/components/admin/DeliveryFeeRulesSection";
import { RidersSection } from "@/components/admin/RidersSection";
import { FeedbackSection } from "@/components/admin/FeedbackSection";
import { PaymentsSection } from "@/components/admin/PaymentsSection";
import {
  DRAFT_GROUP_ID_PREFIX,
  ProductOptionGroupsSection,
  validateSelectedOptionGroups,
} from "@/components/admin/ProductOptionGroupsSection";
import {
  AdminRefundModal,
  type AdminRefundModalTarget,
} from "@/components/admin/AdminRefundModal";
import {
  PortalThemeProvider,
  PortalThemeToggle,
} from "@/components/admin/PortalThemeProvider";

const FEEDBACK_LAST_SEEN_KEY = "Meeshaai_admin_feedback_last_seen_at";
const FEEDBACK_EPOCH_ISO = "1970-01-01T00:00:00.000Z";

function readStoredFeedbackLastSeenMs(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(FEEDBACK_LAST_SEEN_KEY);
    if (!raw) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredFeedbackLastSeenIso(iso: string): number | null {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(FEEDBACK_LAST_SEEN_KEY, new Date(parsed).toISOString());
    } catch {
      // Ignore storage quota exceptions
    }
  }
  return parsed;
}

function getNewestFeedbackIso(items: FeedbackItem[]): string | null {
  let bestIso: string | null = null;
  let bestMs = -Infinity;
  for (const item of items) {
    const ms = Date.parse(item.createdAt);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      bestIso = item.createdAt;
    }
  }
  return bestIso;
}

// ─── Status colour helper (shared with /ops) ─────────────────────────────────
const statusBadge = getOrderStatusBadgeClass;

function cloneAdminOptionGroups(groups: AdminOptionGroup[]): AdminOptionGroup[] {
  return groups.map((group) => ({
    ...group,
    options: (group.options || []).map((opt) => ({ ...opt })),
  }));
}

function formatProductSaveError(
  data: Record<string, unknown>,
  fallback: string
): string {
  const detail =
    typeof data.detail === "string" && data.detail.trim()
      ? data.detail.trim()
      : fallback;

  const violations = Array.isArray(data.violations) ? data.violations : [];
  if (violations.length === 0) {
    return detail;
  }

  const lines = violations.map((raw) => {
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      const v = raw as Record<string, unknown>;
      const field =
        typeof v.field === "string"
          ? v.field
          : typeof v.pointer === "string"
            ? v.pointer
            : "field";
      const msg =
        typeof v.message === "string"
          ? v.message
          : typeof v.defaultMessage === "string"
            ? v.defaultMessage
            : JSON.stringify(v);
      return `• ${field}: ${msg}`;
    }
    return `• ${String(raw)}`;
  });

  return `${detail}\n\nField errors:\n${lines.join("\n")}`;
}

// ─── Tiny Stat Card ──────────────────────────────────────────────────────────
function StatCard({
  icon,
  label,
  value,
  sub,
  accent = "amber",
}: {
  icon: string;
  label: string;
  value: string;
  sub?: string;
  accent?: "amber" | "emerald" | "blue" | "violet";
}) {
  const colors = {
    amber:
      "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:border-amber-500/20 dark:text-amber-400",
    emerald:
      "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/20 dark:text-emerald-400",
    blue:
      "bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-500/10 dark:border-blue-500/20 dark:text-blue-400",
    violet:
      "bg-violet-50 border-violet-200 text-violet-700 dark:bg-violet-500/10 dark:border-violet-500/20 dark:text-violet-400",
  };
  return (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-5 flex items-start gap-4">
      <div
        className={`w-11 h-11 rounded-xl flex items-center justify-center text-xl shrink-0 border ${colors[accent]}`}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">{label}</p>
        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 truncate">{value}</p>
        {sub && <p className="text-[11px] text-slate-500 mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────
function AdminPageContent() {
  // ── Auth ──────────────────────────────────────────────────────────────────
  const router = useRouter();
  const searchParams = useSearchParams();
  const isSessionExpiredParam = searchParams.get("expired") === "1";

  const [loggedIn, setLoggedIn] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [expiredBannerDismissed, setExpiredBannerDismissed] = useState(false);
  const [adminUser, setAdminUser] = useState<AdminSessionUser | null>(null);

  // Restore non-sensitive session metadata on mount (JWTs live exclusively in httpOnly cookies)
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        localStorage.removeItem(LEGACY_OPS_TOKEN_KEY);
        if (isSessionExpiredParam) {
          clearClientAdminSession();
          return;
        }
        const rawLastSeen = readStoredFeedbackLastSeenMs();
        if (rawLastSeen !== null) {
          feedbackLastSeenRef.current = rawLastSeen;
          setFeedbackLastSeenMs(rawLastSeen);
          setFeedbackVisitSeenAtMs(rawLastSeen);
        }
        const raw = localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
        if (!raw) return;
        const parsed: unknown = JSON.parse(raw);
        const saved = sanitizeAdminSessionUser(parsed);
        if (saved && saved.role !== "OPS") {
          // Strip any legacy raw JWT persisted inside the old session object
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "token" in parsed
          ) {
            localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(saved));
          }
          setAdminUser(saved);
          setLoggedIn(true);
        }
      } catch {
        // Ignore corrupt localStorage entries
      }
    });
    return () => {
      active = false;
    };
  }, [isSessionExpiredParam]);

  // ── Navigation ────────────────────────────────────────────────────────────
  type Tab = "dashboard" | "orders" | "products" | "payments" | "customers" | "kitchens" | "riders" | "feedback" | "users";
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  const activeTabRef = useRef<Tab>("dashboard");

  // ── Data ──────────────────────────────────────────────────────────────────
  const [orders, setOrders] = useState<Order[]>([]);
  const [presets, setPresets] = useState<PresetMeal[]>([]);
  const [optionGroups, setOptionGroups] = useState<AdminOptionGroup[]>([]);
  const [versions, setVersions] = useState<PresetVersionHistory[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>(null);

  // ── Customer Feedback & Unread Notification State ─────────────────────────
  const [feedbackItems, setFeedbackItems] = useState<FeedbackItem[]>([]);
  const [feedbackTotalElements, setFeedbackTotalElements] = useState(0);
  const [feedbackTotalPages, setFeedbackTotalPages] = useState(0);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackLastSeenMs, setFeedbackLastSeenMs] = useState<number | null>(null);
  const feedbackLastSeenRef = useRef<number | null>(null);
  const [feedbackVisitSeenAtMs, setFeedbackVisitSeenAtMs] = useState<number | null>(null);
  const [feedbackBannerDismissed, setFeedbackBannerDismissed] = useState(false);

  // ── Orders UI ─────────────────────────────────────────────────────────────
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [orderSearch, setOrderSearch] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);

  // ── Products UI ───────────────────────────────────────────────────────────
  const [productDrawer, setProductDrawer] = useState<
    "closed" | "create" | "edit"
  >("closed");
  const [editingPreset, setEditingPreset] = useState<Partial<PresetMeal>>({});
  const [draftOptionGroups, setDraftOptionGroups] = useState<AdminOptionGroup[]>([]);
  const [productError, setProductError] = useState<string | null>(null);
  const [componentsRaw, setComponentsRaw] = useState(""); // raw string while typing
  const [productSearch, setProductSearch] = useState("");
  const [productSaving, setProductSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  // ── Refunds & Payments Portal Sync ────────────────────────────────────────
  const [refundModalTarget, setRefundModalTarget] =
    useState<AdminRefundModalTarget | null>(null);
  const [paymentsRefreshSignal, setPaymentsRefreshSignal] = useState(0);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);

  // ── Kitchens UI ───────────────────────────────────────────────────────────
  const [kitchens, setKitchens] = useState<Kitchen[]>([]);
  const [kitchensLoading, setKitchensLoading] = useState(false);
  const [kitchensError, setKitchensError] = useState<string | null>(null);

  // ── Users (OPS) UI ────────────────────────────────────────────────────────
  const [opsUsers, setOpsUsers] = useState<any[]>([]);
  const [userDrawer, setUserDrawer] = useState(false);
  const [editingUser, setEditingUser] = useState<any>({
    fullName: "", email: "", role: "OPS", kitchenId: "", password: "",
  });
  const [userSaving, setUserSaving] = useState(false);
  const [userDeactivateConfirm, setUserDeactivateConfirm] = useState<number | null>(null);
  const [createdUserPassword, setCreatedUserPassword] = useState<string | null>(null);

  // ────────────────────────────────────────────────────────────────────────
  // Auth helpers
  // ────────────────────────────────────────────────────────────────────────
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError("");
    setLoginLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json().catch(() => ({}));
      const user = sanitizeAdminSessionUser(data.user);
      if (res.ok && user) {
        resetAdminSessionGuard();
        try {
          // Ensure no legacy raw JWT ever lingers in localStorage
          localStorage.removeItem(LEGACY_OPS_TOKEN_KEY);
        } catch {}

        // OPS users go to their dedicated dashboard (metadata only; JWT lives in httpOnly cookies)
        if (user.role === "OPS") {
          try {
            localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
            localStorage.setItem(OPS_USER_STORAGE_KEY, JSON.stringify(user));
          } catch {}
          router.push("/ops");
          return;
        }

        // Persist non-sensitive admin metadata so refresh keeps UI context
        try {
          localStorage.removeItem(OPS_USER_STORAGE_KEY);
          localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(user));
        } catch {}
        setAdminUser(user);
        setLoggedIn(true);
        if (isSessionExpiredParam) {
          router.replace("/mshsuper");
        }
      } else {
        setLoginError(
          (typeof data.detail === "string" && data.detail.trim()) ||
            resolveErrorMessage(data, "Invalid credentials. Please try again.")
        );
      }
    } catch {
      setLoginError("Network error. Please try again.");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutAdminSession();
      setLoggedIn(false);
      setAdminUser(null);
      activeTabRef.current = "dashboard";
      setActiveTab("dashboard");
      setFeedbackItems([]);
      setFeedbackTotalElements(0);
      setFeedbackTotalPages(0);
      setFeedbackError(null);
      setFeedbackBannerDismissed(false);
      router.replace("/mshsuper");
    } finally {
      setSigningOut(false);
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  // Data fetchers
  // ────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!loggedIn) return;
    fetchAll();
    const es = new EventSource("/api/admin/events");
    es.addEventListener("NEW_ORDER", () => { fetchOrders(); fetchDashboard(); });
    es.addEventListener("ORDER_UPDATED", () => { fetchOrders(); fetchDashboard(); });
    es.addEventListener("ORDER_PAID", () => { fetchOrders(); fetchDashboard(); });
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);

  function fetchAll() {
    fetchOrders();
    fetchCatalog();
    fetchCustomers();
    fetchDashboard();
    fetchKitchens();
    fetchOpsUsers();
    void fetchFeedbackSummary();
    setPaymentsRefreshSignal((n) => n + 1);
  }

  /**
   * Fetches page 0 of customer feedback once on `/mshsuper` login/boot (no
   * background polling) so the Feedback tab badge and alert banner stay accurate.
   */
  async function fetchFeedbackSummary() {
    setFeedbackLoading(true);
    setFeedbackError(null);
    try {
      const res = await adminFetch(
        "/api/admin/feedback?page=0&size=20&sort=createdAt,desc"
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? (data as { code?: string; detail?: string; message?: string; title?: string })
            : null;
        setFeedbackError(
          resolveErrorMessage(problem, "Unable to load customer feedback.")
        );
        return;
      }

      const payload =
        typeof data === "object" && data !== null && !Array.isArray(data)
          ? (data as Partial<FeedbackPageResponse>)
          : {};
      const items = Array.isArray(payload.items) ? payload.items : [];
      setFeedbackItems(items);
      setFeedbackTotalElements(
        typeof payload.totalElements === "number"
          ? payload.totalElements
          : items.length
      );
      setFeedbackTotalPages(
        typeof payload.totalPages === "number"
          ? payload.totalPages
          : items.length > 0
            ? 1
            : 0
      );
      setFeedbackBannerDismissed(false);

      if (activeTabRef.current === "feedback") {
        const newestIso = getNewestFeedbackIso(items);
        if (newestIso) {
          const previous = feedbackLastSeenRef.current;
          const parsed = writeStoredFeedbackLastSeenIso(newestIso);
          if (parsed !== null) {
            const effectiveMs = previous !== null ? Math.max(previous, parsed) : parsed;
            feedbackLastSeenRef.current = effectiveMs;
            setFeedbackVisitSeenAtMs(previous);
            setFeedbackLastSeenMs(effectiveMs);
          }
        }
      }
    } catch {
      setFeedbackError("Network error while loading customer feedback.");
    } finally {
      setFeedbackLoading(false);
    }
  }

  const markFeedbackSeen = useCallback(
    (newestIso?: string | null, keepVisitHighlights = false) => {
      const targetIso =
        newestIso ||
        getNewestFeedbackIso(feedbackItems) ||
        FEEDBACK_EPOCH_ISO;
      const previous = feedbackLastSeenMs;
      const updated = writeStoredFeedbackLastSeenIso(targetIso);
      const effectiveMs =
        updated !== null
          ? previous !== null
            ? Math.max(previous, updated)
            : updated
          : previous;

      if (keepVisitHighlights) {
        setFeedbackVisitSeenAtMs(previous);
      } else {
        setFeedbackVisitSeenAtMs(effectiveMs);
      }
      if (effectiveMs !== null) {
        feedbackLastSeenRef.current = effectiveMs;
        setFeedbackLastSeenMs(effectiveMs);
      }
      setFeedbackBannerDismissed(true);
    },
    [feedbackItems, feedbackLastSeenMs]
  );

  const handleLatestFeedbackSync = useCallback(
    (payload: {
      items: FeedbackItem[];
      totalElements: number;
      totalPages: number;
    }) => {
      setFeedbackItems(payload.items);
      setFeedbackTotalElements(payload.totalElements);
      setFeedbackTotalPages(payload.totalPages);
      setFeedbackError(null);

      // Advance visit watermark only when genuinely newer feedback arrives so toggling
      // category filters back to All does not prematurely clear current-visit "New" pills.
      const newestIso = getNewestFeedbackIso(payload.items);
      if (newestIso) {
        const previous = feedbackLastSeenRef.current;
        const parsed = Date.parse(newestIso);
        if (Number.isFinite(parsed) && (previous === null || parsed > previous)) {
          const written = writeStoredFeedbackLastSeenIso(newestIso);
          if (written !== null) {
            feedbackLastSeenRef.current = written;
            setFeedbackVisitSeenAtMs(previous);
            setFeedbackLastSeenMs(written);
          }
        }
      }
    },
    []
  );

  function handleSelectTab(nextTab: Tab) {
    activeTabRef.current = nextTab;
    if (nextTab === "feedback") {
      markFeedbackSeen(getNewestFeedbackIso(feedbackItems), true);
    }
    setActiveTab(nextTab);
  }

  async function fetchOrders() {
    const res = await adminFetch("/api/admin/orders").catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => ({}));
    if (data.orders) setOrders(data.orders);
  }

  async function fetchCatalog() {
    const res = await adminFetch("/api/admin/catalog").catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data.presets)) setPresets(data.presets);
    if (Array.isArray(data.optionGroups)) setOptionGroups(data.optionGroups);
    if (Array.isArray(data.versions)) setVersions(data.versions);
  }

  async function fetchCustomers() {
    const res = await adminFetch("/api/admin/customers").catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => ({}));
    if (data.customers) setCustomers(data.customers);
  }

  async function fetchDashboard() {
    const res = await adminFetch("/api/admin/dashboard").catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => ({}));
    if (data.metrics) setMetrics(data.metrics);
  }

  async function fetchKitchens() {
    setKitchensLoading(true);
    setKitchensError(null);
    try {
      const res = await adminFetch("/api/admin/kitchens");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setKitchensError(
          resolveErrorMessage(data, "Failed to load kitchens.")
        );
        return;
      }
      if (Array.isArray(data.kitchens)) {
        setKitchens(data.kitchens);
      }
    } catch {
      setKitchensError("Network error while loading kitchens.");
    } finally {
      setKitchensLoading(false);
    }
  }

  async function fetchOpsUsers() {
    const res = await adminFetch("/api/admin/users").catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => ({}));
    if (data.users) setOpsUsers(data.users);
  }

  // ────────────────────────────────────────────────────────────────────────
  // Order actions
  // ────────────────────────────────────────────────────────────────────────
  async function handleUpdateStatus(orderId: string, status: OrderStatus) {
    const reason = prompt(`Reason for → ${status}:`, `Admin set ${status}`);
    if (reason === null) return;
    const res = await adminFetch(`/api/admin/orders/${orderId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, reason }),
    });
    const data = await res.json();
    if (res.ok) {
      fetchOrders();
      fetchDashboard();
      if (selectedOrder?.id === orderId) setSelectedOrder(data.order);
    } else {
      alert(data.detail || "Status transition failed");
    }
  }

  function handleRefundSuccess(refund: AdminRefundRecord) {
    setRefundModalTarget(null);
    setRefundNotice(
      `Refund #${refund.id} for order #${refund.orderCode} (${formatMinorCurrency(
        refund.amount,
        refund.currency
      )} · ${refund.status}) recorded.`
    );
    fetchOrders();
    fetchDashboard();
    setPaymentsRefreshSignal((n) => n + 1);
  }

  // ────────────────────────────────────────────────────────────────────────
  // Product (Catalog) CRUD
  // ────────────────────────────────────────────────────────────────────────
  function closeProductDrawer() {
    if (productSaving) return;
    setProductError(null);
    setProductDrawer("closed");
  }

  function openCreateProduct() {
    setEditingPreset({
      name: "",
      description: "",
      components: [],
      priceKobo: 150000,
      imageUrl: "",
      isAvailable: true,
      extras: [],
      optionGroupIds: [],
    });
    setComponentsRaw("");
    setDraftOptionGroups(cloneAdminOptionGroups(optionGroups));
    setProductError(null);
    setProductDrawer("create");
  }

  function openEditProduct(preset: PresetMeal) {
    setEditingPreset({
      ...preset,
      extras: (preset.extras || []).map((ex) => ({ ...ex })),
      optionGroupIds: [...(preset.optionGroupIds || [])],
    });
    setComponentsRaw(preset.components?.join(", ") || "");
    setDraftOptionGroups(cloneAdminOptionGroups(optionGroups));
    setProductError(null);
    setProductDrawer("edit");
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    if (productSaving) return;
    setProductError(null);

    if (!editingPreset.name?.trim()) {
      setProductError("Product name is required.");
      return;
    }

    const selectedGroupIds = Array.isArray(editingPreset.optionGroupIds)
      ? editingPreset.optionGroupIds
      : [];
    const groupValidationError = validateSelectedOptionGroups(
      draftOptionGroups,
      selectedGroupIds
    );
    if (groupValidationError) {
      setProductError(groupValidationError);
      return;
    }

    // Only submit non-archived groups that remain ticked for this product;
    // any edits to unticked groups are ignored cleanly on save.
    const selectedSet = new Set(selectedGroupIds);
    const activeGroupIdsSet = new Set(draftOptionGroups.map((g) => g.id));
    const cleanOptionGroupIds = selectedGroupIds.filter(
      (id) => !id.startsWith(DRAFT_GROUP_ID_PREFIX) || activeGroupIdsSet.has(id)
    );
    const optionGroupsToSave = draftOptionGroups
      .filter((group) => selectedSet.has(group.id) && !group.archived)
      .map((group) => ({
        ...group,
        name: group.name.trim(),
        options: group.options.map((opt) => ({
          ...opt,
          name: opt.name.trim(),
        })),
      }));

    // Flush the raw components string in case the field was never blurred
    const finalComponents = componentsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const presetToSave = {
      ...editingPreset,
      components: finalComponents,
      optionGroupIds: cleanOptionGroupIds,
      optionGroups: optionGroupsToSave,
    };

    setProductSaving(true);
    const isEdit = productDrawer === "edit" && !!editingPreset.id;
    try {
      const res = await adminFetch("/api/admin/catalog", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit
            ? { type: "preset", id: editingPreset.id, ...presetToSave }
            : { type: "preset", ...presetToSave }
        ),
      });
      const data: unknown = await res.json().catch(() => ({}));
      const payload =
        typeof data === "object" && data !== null && !Array.isArray(data)
          ? (data as Record<string, unknown>)
          : {};

      if (res.ok) {
        await fetchCatalog();
        setProductError(null);
        setProductDrawer("closed");
        return;
      }

      // If option groups were created/updated before the preset save failed,
      // sync persisted IDs into draft & catalog state so retrying Save never re-POSTs new groups.
      const savedGroupsRaw = Array.isArray(payload.savedOptionGroups)
        ? (payload.savedOptionGroups as AdminOptionGroup[])
        : [];
      const idMappingRaw =
        typeof payload.idMapping === "object" &&
        payload.idMapping !== null &&
        !Array.isArray(payload.idMapping)
          ? (payload.idMapping as Record<string, string>)
          : null;

      if (savedGroupsRaw.length > 0 && idMappingRaw) {
        const savedById = new Map<string, AdminOptionGroup>();
        for (const sg of savedGroupsRaw) {
          savedById.set(sg.id, sg);
        }

        setOptionGroups((prev) => {
          const next = prev.map((group) => {
            const persisted = savedById.get(group.id);
            return persisted ? cloneAdminOptionGroups([persisted])[0] : group;
          });
          const knownIds = new Set(next.map((g) => g.id));
          for (const sg of savedGroupsRaw) {
            if (!knownIds.has(sg.id)) {
              next.push(cloneAdminOptionGroups([sg])[0]);
            }
          }
          return next;
        });

        setDraftOptionGroups((prev) =>
          prev.map((group) => {
            const persistedId = idMappingRaw[group.id] ?? group.id;
            const persisted = savedById.get(persistedId);
            return persisted ? cloneAdminOptionGroups([persisted])[0] : group;
          })
        );
        setEditingPreset((prev) => ({
          ...prev,
          optionGroupIds: (prev.optionGroupIds || []).map(
            (gid) => idMappingRaw[gid] ?? gid
          ),
        }));
        void fetchCatalog();
      }

      console.error("[handleSaveProduct] full error response:", JSON.stringify(payload, null, 2));
      setProductError(
        formatProductSaveError(
          payload,
          isEdit ? "Failed to update product" : "Failed to create product"
        )
      );
    } catch {
      setProductError("Network error while saving product. Please try again.");
    } finally {
      setProductSaving(false);
    }
  }

  async function handleToggleAvailability(id: string, current: boolean) {
    const res = await adminFetch("/api/admin/catalog", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isAvailable: !current }),
    });
    if (res.ok) fetchCatalog();
  }

  async function handleDeleteProduct(id: string) {
    const res = await adminFetch(`/api/admin/catalog?id=${encodeURIComponent(id)}&type=preset`, {
      method: "DELETE",
    });
    if (res.ok) {
      fetchCatalog();
      setDeleteConfirm(null);
    } else {
      const data = await res.json().catch(() => ({}));
      alert(data.detail || "Failed to delete product");
    }
  }

  async function handleRollback(versionId: string) {
    if (!confirm(`Roll back catalog to version ${versionId}?`)) return;
    const res = await adminFetch("/api/admin/catalog/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ versionId }),
    });
    if (res.ok) {
      fetchCatalog();
    } else {
      alert("Rollback failed");
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  // OPS Users CRUD
  // ────────────────────────────────────────────────────────────────────────
  async function handleCreateOpsUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser.fullName?.trim()) { alert("Full name is required."); return; }
    if (!editingUser.email?.trim()) { alert("Email is required."); return; }
    if (editingUser.role === "OPS" && !editingUser.kitchenId) {
      alert("OPS users must be assigned to a kitchen."); return;
    }
    setUserSaving(true);
    const payload: any = {
      fullName: editingUser.fullName.trim(),
      email: editingUser.email.trim(),
      role: editingUser.role,
    };
    if (editingUser.role === "OPS" && editingUser.kitchenId) {
      payload.kitchenId = Number(editingUser.kitchenId);
    }
    if (editingUser.password?.trim()) {
      payload.password = editingUser.password.trim();
    }
    const res = await adminFetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    setUserSaving(false);
    if (res.ok) {
      fetchOpsUsers();
      setUserDrawer(false);
      setEditingUser({ fullName: "", email: "", role: "OPS", kitchenId: "", password: "" });
      // Show generated password if backend auto-generated one
      if (data.user?.generatedPassword) {
        setCreatedUserPassword(data.user.generatedPassword);
      }
    } else {
      alert(data.detail || "Failed to create user");
    }
  }

  async function handleDeactivateUser(userId: number) {
    const res = await adminFetch(`/api/admin/users/${userId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      fetchOpsUsers();
      setUserDeactivateConfirm(null);
    } else {
      const data = await res.json();
      alert(data.detail || "Failed to deactivate user");
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  // Customers
  // ────────────────────────────────────────────────────────────────────────
  async function handleBlockCustomer(phone: string, isBlocked: boolean) {
    const res = await adminFetch(
      `/api/admin/customers/${encodeURIComponent(phone)}/block`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ block: !isBlocked }),
      }
    );
    if (res.ok) fetchCustomers();
    else alert("Error updating customer restriction");
  }

  // ────────────────────────────────────────────────────────────────────────
  // Derived data
  // ────────────────────────────────────────────────────────────────────────
  const formatNGN = (kobo: number) => `₦${(kobo / 100).toLocaleString()}`;

  const filteredOrders = orders.filter((o) => {
    if (statusFilter !== "ALL" && o.status !== statusFilter) return false;
    if (orderSearch) {
      const q = orderSearch.toLowerCase();
      return (
        o.code.toLowerCase().includes(q) ||
        o.phone.includes(q) ||
        o.location?.address?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredProducts = presets.filter((p) =>
    !productSearch ||
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    p.description?.toLowerCase().includes(productSearch.toLowerCase())
  );

  // ────────────────────────────────────────────────────────────────────────
  // LOGIN SCREEN
  // ────────────────────────────────────────────────────────────────────────
  if (!loggedIn) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          {/* Logo area */}
          <div className="text-center mb-8">
            <div className="w-16 h-16 rounded-2xl bg-amber-500 flex items-center justify-center text-3xl mx-auto shadow-xl shadow-amber-500/30 mb-4">
              ⚡
            </div>
            <h1 className="text-2xl font-black text-white">Meeshaai Admin</h1>
            <p className="text-sm text-slate-400 mt-1">
              Operator console · Sign in to continue
            </p>
          </div>

          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="p-6 border-b border-slate-800">
              <h2 className="font-bold text-white">Sign In</h2>
            </div>

            <form onSubmit={handleLogin} className="p-6 space-y-4">
              {isSessionExpiredParam && !expiredBannerDismissed && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-2.5 bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs px-3.5 py-2.5 rounded-xl"
                >
                  <div className="flex items-start gap-2">
                    <span className="shrink-0 mt-0.5" aria-hidden="true">⚠</span>
                    <span>Session expired — please sign in again</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpiredBannerDismissed(true)}
                    aria-label="Dismiss session expired notice"
                    className="text-amber-300/80 hover:text-amber-100 text-xs font-bold px-1 transition-colors shrink-0"
                  >
                    ✕
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                  Email Address
                </label>
                <input
                  type="text"
                  placeholder="admin@Meeshaai.com"
                  value={loginEmail}
                  onChange={(e) => { setLoginEmail(e.target.value); setLoginError(""); }}
                  autoComplete="username"
                  className="w-full text-sm bg-slate-950 border border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 text-slate-100 outline-none transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPw ? "text" : "password"}
                    placeholder="••••••••"
                    value={loginPassword}
                    onChange={(e) => { setLoginPassword(e.target.value); setLoginError(""); }}
                    autoComplete="current-password"
                    className="w-full text-sm bg-slate-950 border border-slate-700 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 pr-14 text-slate-100 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-200 px-1 transition-colors"
                  >
                    {showPw ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {loginError && (
                <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/20 text-red-400 text-xs px-3 py-2.5 rounded-xl">
                  <span className="shrink-0 mt-0.5">⚠</span>
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black rounded-xl text-sm transition-all shadow-lg shadow-amber-500/25 mt-2"
              >
                {loginLoading ? "Signing in…" : "Sign In to Console"}
              </button>
            </form>
          </div>

          <p className="text-center text-xs text-slate-600 mt-5">
            Meeshaai Operator Console · Restricted Access
          </p>
        </div>
      </div>
    );
  }

  // ────────────────────────────────────────────────────────────────────────
  // MAIN DASHBOARD
  // ────────────────────────────────────────────────────────────────────────

  const unreadFeedbackItems = feedbackItems.filter((item) => {
    if (feedbackLastSeenMs === null) return true;
    const ms = Date.parse(item.createdAt);
    return Number.isFinite(ms) && ms > feedbackLastSeenMs;
  });
  const unreadFeedbackCount = unreadFeedbackItems.length;
  const unreadComplaintsCount = unreadFeedbackItems.filter(
    (item) => item.category === "COMPLAINT"
  ).length;
  const feedbackBadge: number | string | undefined =
    unreadFeedbackCount === 0
      ? undefined
      : unreadFeedbackCount >= feedbackItems.length &&
          feedbackTotalElements > feedbackItems.length
        ? `${unreadFeedbackCount}+`
        : unreadFeedbackCount;

  const TABS: { id: Tab; icon: string; label: string; badge?: number | string }[] = [
    { id: "dashboard", icon: "📊", label: "Dashboard" },
    { id: "orders", icon: "📦", label: "Orders", badge: orders.filter((o) => o.status === "PAID" || o.status === "CONFIRMED").length || undefined },
    { id: "products", icon: "🍳", label: "Products" },
    { id: "payments", icon: "💳", label: "Payments" },
    { id: "customers", icon: "👥", label: "Customers" },
    { id: "kitchens", icon: "🏪", label: "Kitchens" },
    { id: "riders", icon: "🛵", label: "Riders" },
    { id: "feedback", icon: "💬", label: "Feedback", badge: feedbackBadge },
    { id: "users", icon: "🔑", label: "Users" },
  ];

  return (
    <PortalThemeProvider storageKey="meeshaai_admin_theme">
      <div className="min-h-screen bg-slate-100/90 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {/* ── Top Nav ──────────────────────────────────────────────────────── */}
        <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 dark:bg-slate-950/95 dark:border-slate-800">
          <div className="max-w-screen-xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            {/* Brand */}
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500 flex items-center justify-center text-lg font-black shrink-0 shadow-md shadow-amber-500/30">
                ⚡
              </div>
              <div className="hidden sm:block">
                <p className="text-sm font-black text-slate-900 dark:text-white leading-none">Meeshaai</p>
                <p className="text-[10px] text-slate-500 leading-none mt-0.5">Admin Console</p>
              </div>
            </div>

            {/* Tabs (desktop) */}
            <nav className="hidden md:flex items-center gap-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => handleSelectTab(t.id)}
                  className={`relative px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeTab === t.id
                      ? "bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <span>{t.icon}</span>
                  <span>{t.label}</span>
                  {t.badge ? (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center">
                      {t.badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </nav>

            {/* Right controls */}
            <div className="flex items-center gap-2 shrink-0">
              <PortalThemeToggle />
              <span className="hidden sm:inline text-xs bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-400 px-2.5 py-1 rounded-lg border dark:border-slate-700 font-mono">
                {adminUser?.role || "ADMIN"}
              </span>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleSignOut()}
                className="px-3.5 py-2 bg-white hover:bg-slate-50 border-slate-200 text-slate-700 shadow-2xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700 dark:shadow-none disabled:opacity-50 text-xs font-semibold rounded-xl border transition-colors"
              >
                {signingOut ? "Signing Out…" : "Sign Out"}
              </button>
            </div>
          </div>

          {/* Tabs (mobile) */}
          <div className="md:hidden flex items-center gap-1 px-4 pb-3 overflow-x-auto">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => handleSelectTab(t.id)}
                className={`relative px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1 shrink-0 border ${
                  activeTab === t.id
                    ? "bg-amber-500 text-slate-950 border-amber-500"
                    : "text-slate-600 bg-slate-100 hover:bg-slate-200 border-slate-200 dark:border-transparent dark:text-slate-400 dark:bg-slate-900 dark:hover:bg-slate-800"
                }`}
              >
                <span>{t.icon}</span>
                <span>{t.label}</span>
                {t.badge ? (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center">
                    {t.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </header>

        {/* ── Page Content ─────────────────────────────────────────────────── */}
        <main className="max-w-screen-xl mx-auto px-4 sm:px-6 py-8 pb-16">
          {/* Dismissible Customer Feedback Arrival Banner */}
          {activeTab !== "feedback" &&
            unreadFeedbackCount > 0 &&
            !feedbackBannerDismissed && (
              <div
                role="status"
                aria-live="polite"
                className={`mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-xs ${
                  unreadComplaintsCount > 0
                    ? "bg-red-50 border-red-200 text-red-900 dark:bg-red-500/10 dark:border-red-500/35 dark:text-red-100"
                    : "bg-amber-50 border-amber-200 text-amber-950 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-100"
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-black text-sm text-slate-900 dark:text-white">
                    {feedbackBadge ?? unreadFeedbackCount} unseen customer feedback submission
                    {unreadFeedbackCount !== 1 || typeof feedbackBadge === "string"
                      ? "s"
                      : ""}
                    {unreadComplaintsCount > 0
                      ? ` (${unreadComplaintsCount}${typeof feedbackBadge === "string" && unreadComplaintsCount >= feedbackItems.length ? "+" : ""} complaint${unreadComplaintsCount !== 1 ? "s" : ""})`
                      : ""}
                  </p>
                  <p className="text-xs text-slate-700 dark:text-inherit dark:opacity-85">
                    {unreadComplaintsCount > 0
                      ? "Urgent customer complaints are waiting for review in the Feedback inbox."
                      : "New customer enquiries, suggestions, or compliments have arrived."}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSelectTab("feedback")}
                    className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors"
                  >
                    View Feedback
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      markFeedbackSeen(getNewestFeedbackIso(feedbackItems))
                    }
                    className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 dark:bg-slate-900/80 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 font-bold text-xs transition-colors"
                  >
                    Mark all seen
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackBannerDismissed(true)}
                    aria-label="Dismiss feedback notification"
                    className="px-2 py-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}

          {refundNotice && (
            <div
              role="status"
              aria-live="polite"
              className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-100"
            >
              <span className="font-semibold">{refundNotice}</span>
              <div className="flex items-center gap-2 shrink-0">
                {activeTab !== "payments" && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab("payments")}
                    className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-300 dark:border-transparent dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 font-bold dark:text-emerald-100"
                  >
                    Open Payments
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRefundNotice(null)}
                  aria-label="Dismiss refund notice"
                  className="px-2 py-1 rounded-lg text-emerald-700 hover:text-emerald-950 dark:text-emerald-300 dark:hover:text-white"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════
              TAB: DASHBOARD
          ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "dashboard" && (
            <div className="space-y-8">
              <div>
                <h1 className="text-2xl font-black text-slate-900 dark:text-white">Dashboard</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Live overview of your store</p>
              </div>

              {/* Stat grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <StatCard
                  icon="💰"
                  label="Total Revenue"
                  value={metrics ? formatNGN(metrics.totalRevenueKobo) : "—"}
                  sub="All time"
                  accent="amber"
                />
                <StatCard
                  icon="📈"
                  label="Today's Revenue"
                  value={metrics ? formatNGN(metrics.todayRevenueKobo) : "—"}
                  sub="Since midnight"
                  accent="emerald"
                />
                <StatCard
                  icon="📦"
                  label="Total Orders"
                  value={metrics ? String(metrics.totalOrdersCount) : String(orders.length)}
                  sub={`${orders.filter((o) => o.status === "PENDING_PAYMENT" || o.status === "PAID").length} pending`}
                  accent="blue"
                />
                <StatCard
                  icon="✅"
                  label="Delivered"
                  value={metrics ? String(metrics.countsByStatus?.DELIVERED ?? "—") : String(orders.filter((o) => o.status === "DELIVERED").length)}
                  sub="Successfully fulfilled"
                  accent="violet"
                />
              </div>

              {/* Recent orders preview */}
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden">
                <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="font-bold text-slate-900 dark:text-white text-sm">Recent Orders</h2>
                  <button
                    onClick={() => handleSelectTab("orders")}
                    className="text-xs text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 font-semibold transition-colors"
                  >
                    View all →
                  </button>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {orders.slice(0, 6).map((o) => (
                    <div
                      key={o.id}
                      className="flex items-center justify-between px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-amber-700 dark:text-amber-400 text-sm">#{o.code}</span>
                        <span className="text-xs text-slate-600 dark:text-slate-400 hidden sm:inline">{o.phone}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-slate-900 dark:text-white text-sm">{formatNGN(o.totalKobo)}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(o.status)}`}>
                          {o.status}
                        </span>
                      </div>
                    </div>
                  ))}
                  {orders.length === 0 && (
                    <p className="text-slate-500 text-sm text-center py-8 italic">No orders yet.</p>
                  )}
                </div>
              </div>

              {/* Product quick stats */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-5 text-center">
                  <p className="text-3xl font-black text-slate-900 dark:text-white">{presets.length}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Total Products</p>
                </div>
                <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-5 text-center">
                  <p className="text-3xl font-black text-emerald-700 dark:text-emerald-400">
                    {presets.filter((p) => p.isAvailable).length}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Available Now</p>
                </div>
                <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-5 text-center">
                  <p className="text-3xl font-black text-red-700 dark:text-red-400">
                    {presets.filter((p) => !p.isAvailable).length}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Sold Out</p>
                </div>
              </div>
            </div>
          )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: ORDERS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "orders" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-black text-slate-900 dark:text-white">Live Orders</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {orders.length} total · real-time SSE sync
                </p>
              </div>
              <button
                onClick={fetchOrders}
                className="self-start sm:self-auto px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border-slate-200 shadow-2xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 dark:shadow-none text-xs font-semibold rounded-xl border transition-colors"
              >
                ↺ Refresh
              </button>
            </div>

            {/* Filters */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
              <div className="flex flex-wrap gap-1.5">
                {["ALL", "PENDING_PAYMENT", "PAID", "SCHEDULED", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "REFUNDED"].map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all border ${
                      statusFilter === st
                        ? "bg-amber-500 text-slate-950 border-amber-500"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:border-slate-600 dark:hover:text-slate-200 dark:hover:bg-slate-900"
                    }`}
                  >
                    {st === "ALL" ? "All" : st.replace(/_/g, " ")}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Search order, phone, address…"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                className="sm:ml-auto w-full sm:w-60 text-xs bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 outline-none transition-all"
              />
            </div>

            {/* Split layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Orders list */}
              <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-950/60 dark:border-slate-800">
                      <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                        <th className="px-4 py-3 font-semibold">Order</th>
                        <th className="px-4 py-3 font-semibold">Phone</th>
                        <th className="px-4 py-3 font-semibold">Amount</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Rider</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                      {filteredOrders.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center text-slate-500 italic">
                            No orders match this filter.
                          </td>
                        </tr>
                      ) : (
                        filteredOrders.map((o) => (
                          <tr
                            key={o.id}
                            onClick={() => setSelectedOrder(o)}
                            className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                              selectedOrder?.id === o.id ? "bg-amber-50/80 dark:bg-amber-500/8 border-l-2 border-l-amber-500" : ""
                            }`}
                          >
                            <td className="px-4 py-3 font-mono font-bold text-amber-700 dark:text-amber-400">#{o.code}</td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300 font-mono">{o.phone}</td>
                            <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                              {o.totalFormatted || formatMinorCurrency(o.totalKobo, o.currency)}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(o.status)}`}>
                                {o.status.replace(/_/g, " ")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{o.rider?.name || "—"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Order detail panel */}
              <div className="lg:col-span-5">
                {selectedOrder ? (
                  <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden sticky top-24">
                    {/* Panel header */}
                    <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex items-center justify-between">
                      <div>
                        <span className="font-mono font-black text-amber-700 dark:text-amber-400 text-lg">
                          #{selectedOrder.code}
                        </span>
                        {selectedOrder.customerName && (
                          <p className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                            {selectedOrder.customerName}
                          </p>
                        )}
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 font-mono">{selectedOrder.phone}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${statusBadge(selectedOrder.status)}`}>
                          {selectedOrder.status.replace(/_/g, " ")}
                        </span>
                        <button
                          onClick={() => setSelectedOrder(null)}
                          className="w-7 h-7 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-600 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-400 text-xs flex items-center justify-center transition-colors"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
                      {/* Delivery info */}
                      <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-800/60 dark:border-slate-700 p-3.5 space-y-1.5 text-xs">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{selectedOrder.location?.address}</p>
                        {selectedOrder.location?.landmark && (
                          <p className="text-slate-600 dark:text-slate-400">📍 {selectedOrder.location.landmark}</p>
                        )}
                        {selectedOrder.note && (
                          <p className="text-amber-700 dark:text-amber-400 italic">💬 &quot;{selectedOrder.note}&quot;</p>
                        )}
                        <p className="font-bold text-slate-900 dark:text-white mt-1">
                          {selectedOrder.totalFormatted ||
                            formatMinorCurrency(
                              selectedOrder.totalKobo,
                              selectedOrder.currency
                            )}
                        </p>
                      </div>

                      {/* Order Items & Preparation Options */}
                      {selectedOrder.items && selectedOrder.items.length > 0 && (
                        <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-800/60 dark:border-slate-700/80 p-3.5 space-y-2.5 text-xs">
                          <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                            Order Items ({selectedOrder.items.length})
                          </p>
                          <div className="space-y-2">
                            {selectedOrder.items.map((item, idx) => (
                              <div
                                key={`${item.presetId}-${idx}`}
                                className="rounded-lg bg-white border border-slate-200 dark:bg-slate-900/70 dark:border-slate-700/70 p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="font-bold text-slate-900 dark:text-white">
                                    <span className="font-mono text-amber-700 dark:text-amber-400 mr-1">
                                      {item.qty}×
                                    </span>
                                    {item.presetName}
                                  </p>
                                  <span className="font-mono font-bold text-slate-700 dark:text-slate-300 shrink-0">
                                    {formatMinorCurrency(
                                      item.totalKobo || 0,
                                      selectedOrder.currency
                                    )}
                                  </span>
                                </div>
                                {item.options && item.options.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {item.options.map((opt, optIdx) => (
                                      <span
                                        key={`${opt.groupId}-${opt.optionId}-${optIdx}`}
                                        className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/35 px-1.5 py-0.5 text-[10px] font-bold dark:text-emerald-200"
                                      >
                                        <span className="text-emerald-700 dark:text-emerald-400/90 font-semibold mr-1">
                                          {opt.groupName}:
                                        </span>
                                        <span>{opt.optionName}</span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {item.extras && item.extras.length > 0 && (
                                  <ul className="pl-2.5 border-l border-amber-400 dark:border-amber-500/35 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                                    {item.extras.map((ex, exIdx) => (
                                      <li key={`${ex.extraId}-${exIdx}`}>
                                        + {ex.name}
                                        {ex.quantity && ex.quantity > 1
                                          ? ` × ${ex.quantity}`
                                          : ""}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Rider Dispatch Info (riders self-claim from the Rider Pool) */}
                      <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-800/60 dark:border-slate-700/80 p-3.5 space-y-1 text-xs">
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                          Rider Dispatch
                        </p>
                        {selectedOrder.rider?.name ? (
                          <p className="text-slate-900 dark:text-slate-200 font-semibold">
                            {selectedOrder.rider.name}
                            {selectedOrder.rider.phone ? (
                              <span className="font-mono text-slate-600 dark:text-slate-400 font-normal ml-1.5">
                                ({selectedOrder.rider.phone})
                              </span>
                            ) : null}
                          </p>
                        ) : null}
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          Riders claim prepared orders directly from the Rider Pool and mark{" "}
                          <span className="text-slate-900 dark:text-slate-200 font-semibold">OUT FOR DELIVERY</span>{" "}
                          upon dispatch.
                        </p>
                      </div>

                      {/* Status transitions */}
                      <div className="space-y-2">
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Move to Status</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {ADMIN_TRANSITION_STATUSES.map((st) => (
                            <button
                              key={st}
                              onClick={() => handleUpdateStatus(selectedOrder.id, st)}
                              className="py-2 text-[10px] font-bold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                            >
                              → {st.replace(/_/g, " ")}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Refund (CONFIRMED, PREPARING, or CANCELLED retry per RefundPolicy) */}
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          disabled={!isAdminRefundableOrderStatus(selectedOrder.status)}
                          onClick={() =>
                            setRefundModalTarget({
                              orderId: selectedOrder.id,
                              orderCode: selectedOrder.code,
                              currency: selectedOrder.currency || "NGN",
                              totalMinor: selectedOrder.totalKobo,
                              status: selectedOrder.status,
                            })
                          }
                          className="w-full py-2.5 text-xs font-bold rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 dark:border-red-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          💳 Issue Refund
                        </button>
                        {!isAdminRefundableOrderStatus(selectedOrder.status) && (
                          <p className="text-[10px] text-slate-500 leading-relaxed text-center">
                            Admin refunds apply to CONFIRMED, PREPARING, or CANCELLED orders only.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-10 text-center">
                    <p className="text-2xl mb-3">👈</p>
                    <p className="text-sm text-slate-500">Select an order to manage it</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: PRODUCTS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "products" && (
          <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-black text-slate-900 dark:text-white">Products</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {presets.length} meal presets · manage your catalog
                </p>
              </div>
              <button
                onClick={openCreateProduct}
                className="self-start sm:self-auto flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all"
              >
                <span className="text-lg leading-none">+</span>
                <span>Add Product</span>
              </button>
            </div>

            {/* Search */}
            <input
              type="text"
              placeholder="Search products…"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              className="w-full sm:w-72 text-xs bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-3.5 py-2.5 outline-none transition-all"
            />

            {/* Product grid */}
            {filteredProducts.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none p-16 text-center">
                <p className="text-3xl mb-3">🍳</p>
                <p className="text-slate-700 dark:text-slate-400 text-sm font-medium">No products yet</p>
                <p className="text-slate-500 text-xs mt-1 mb-5">Add your first meal preset to start taking orders.</p>
                <button
                  onClick={openCreateProduct}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-xl transition-colors"
                >
                  Add First Product
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredProducts.map((preset) => (
                  <div
                    key={preset.id}
                    className="rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-slate-300 dark:bg-slate-900 dark:border-slate-800 dark:shadow-none dark:hover:border-slate-700 overflow-hidden flex flex-col group transition-colors"
                  >
                    {/* Image */}
                    {preset.imageUrl ? (
                      <div className="relative h-44 bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={preset.imageUrl}
                          alt={preset.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-transparent to-transparent" />
                        <span className="absolute bottom-3 left-3 font-mono font-black text-amber-800 bg-white/95 dark:bg-slate-950/85 dark:text-amber-400 px-2.5 py-0.5 rounded-lg shadow-xs text-base">
                          {formatNGN(preset.priceKobo)}
                        </span>
                        <span
                          className={`absolute top-3 right-3 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            preset.isAvailable
                              ? "bg-emerald-600 text-white border-emerald-500"
                              : "bg-red-600 text-white border-red-500"
                          }`}
                        >
                          {preset.isAvailable ? "Available" : "Sold Out"}
                        </span>
                      </div>
                    ) : (
                      <div className="h-20 bg-slate-50 border-b border-slate-200 dark:bg-slate-800 dark:border-slate-700 flex items-center justify-between px-4">
                        <span className="font-mono font-black text-amber-700 dark:text-amber-400 text-xl">
                          {formatNGN(preset.priceKobo)}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            preset.isAvailable
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                              : "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30"
                          }`}
                        >
                          {preset.isAvailable ? "Available" : "Sold Out"}
                        </span>
                      </div>
                    )}

                    {/* Body */}
                    <div className="p-4 flex-1 flex flex-col gap-2">
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-white text-sm">{preset.name}</h3>
                        {preset.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">{preset.description}</p>
                        )}
                      </div>

                      {/* Components */}
                      {preset.components && preset.components.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {preset.components.slice(0, 4).map((c, i) => (
                            <span
                              key={i}
                              className="text-[10px] bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-400 px-2 py-0.5 rounded-full border dark:border-slate-700"
                            >
                              {c}
                            </span>
                          ))}
                          {preset.components.length > 4 && (
                            <span className="text-[10px] text-slate-500">+{preset.components.length - 4} more</span>
                          )}
                        </div>
                      )}

                      {/* Extras & preparation option groups count */}
                      {((preset.extras && preset.extras.length > 0) ||
                        (preset.optionGroupIds && preset.optionGroupIds.length > 0)) && (
                        <p className="text-[11px] text-slate-500">
                          {[
                            preset.extras && preset.extras.length > 0
                              ? `${preset.extras.length} extra${preset.extras.length !== 1 ? "s" : ""}`
                              : null,
                            preset.optionGroupIds && preset.optionGroupIds.length > 0
                              ? `${preset.optionGroupIds.length} prep group${preset.optionGroupIds.length !== 1 ? "s" : ""}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="px-4 pb-4 flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                      <button
                        onClick={() => handleToggleAvailability(preset.id, preset.isAvailable)}
                        className={`flex-1 py-2 text-xs font-bold rounded-xl border transition-colors ${
                          preset.isAvailable
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25 dark:hover:bg-emerald-500/20"
                            : "bg-red-50 text-red-800 border-red-200 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20"
                        }`}
                      >
                        {preset.isAvailable ? "Mark Sold Out" : "Mark Available"}
                      </button>
                      <button
                        onClick={() => openEditProduct(preset)}
                        className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold rounded-xl border dark:border-slate-700 transition-colors"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => setDeleteConfirm(preset.id)}
                        className="px-3.5 py-2 bg-red-50 hover:bg-red-100 text-red-700 border-red-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 text-xs font-bold rounded-xl border dark:border-red-500/25 transition-colors"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Rollback history */}
            {versions.length > 0 && (
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden mt-8">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">📜 Version History</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Roll back to a previous catalog state</p>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {versions.map((ver) => (
                    <div key={ver.versionId} className="flex items-center justify-between px-5 py-3.5">
                      <div>
                        <span className="font-mono text-sm text-slate-900 dark:text-slate-200 font-bold">{ver.versionId}</span>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {ver.changeReason} · by {ver.changedBy} ·{" "}
                          {new Date(ver.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <button
                        onClick={() => handleRollback(ver.versionId)}
                        className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:text-amber-400 text-xs font-bold rounded-xl border dark:border-amber-500/25 transition-colors"
                      >
                        ↺ Rollback
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: PAYMENTS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "payments" && (
          <PaymentsSection
            refreshSignal={paymentsRefreshSignal}
            onOpenRefundModal={(target) => {
              setRefundNotice(null);
              setRefundModalTarget(target);
            }}
          />
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: CUSTOMERS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "customers" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-black text-slate-900 dark:text-white">Customers</h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{customers.length} registered customers</p>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-950/60 dark:border-slate-800">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3 font-semibold">Name</th>
                      <th className="px-4 py-3 font-semibold">Phone</th>
                      <th className="px-4 py-3 font-semibold">Orders</th>
                      <th className="px-4 py-3 font-semibold">Total Spent</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                    {customers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-slate-500 italic">
                          No customers found.
                        </td>
                      </tr>
                    ) : (
                      customers.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-bold text-slate-900 dark:text-white font-sans">{c.name}</td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300 font-mono">{c.phone}</td>
                          <td className="px-4 py-3 font-bold text-amber-700 dark:text-amber-400">{c.orderCount}</td>
                          <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">{formatNGN(c.totalSpentKobo)}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                c.isBlocked
                                  ? "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30"
                                  : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                              }`}
                            >
                              {c.isBlocked ? "Blocked" : "Active"}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() => handleBlockCustomer(c.phone, c.isBlocked)}
                              className={`text-xs font-bold px-3 py-1.5 rounded-lg transition-colors ${
                                c.isBlocked
                                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25 dark:hover:bg-emerald-500/20"
                                  : "bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20"
                              }`}
                            >
                              {c.isBlocked ? "Unblock" : "Block"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: KITCHENS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "kitchens" && (
          <div className="space-y-8">
            <KitchensTab
              kitchens={kitchens}
              loading={kitchensLoading}
              error={kitchensError}
              onRefresh={fetchKitchens}
            />
            <DeliveryFeeRulesSection kitchens={kitchens} />
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: RIDERS
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "riders" && (
          <RidersSection mode="super_admin" kitchens={kitchens} />
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: FEEDBACK
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "feedback" && (
          <FeedbackSection
            initialItems={feedbackItems}
            initialTotalElements={feedbackTotalElements}
            initialTotalPages={feedbackTotalPages}
            initialError={feedbackError}
            previousSeenAtMs={feedbackVisitSeenAtMs}
            parentLoading={feedbackLoading}
            onMarkAllSeen={(newestIso) => markFeedbackSeen(newestIso, false)}
            onLatestSync={handleLatestFeedbackSync}
          />
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: USERS (OPS Management)
        ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "users" && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-black text-slate-900 dark:text-white">Users</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {opsUsers.length} user{opsUsers.length !== 1 ? "s" : ""} · OPS operators and admins
                </p>
              </div>
              <button
                onClick={() => {
                  setEditingUser({ fullName: "", email: "", role: "OPS", kitchenId: "", password: "" });
                  setUserDrawer(true);
                }}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-xl transition-colors flex items-center gap-2"
              >
                <span>➕</span>
                <span>Add User</span>
              </button>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-xs dark:bg-slate-900 dark:border-slate-800 dark:shadow-none overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-950/60 dark:border-slate-800">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3 font-semibold">Name</th>
                      <th className="px-4 py-3 font-semibold">Email</th>
                      <th className="px-4 py-3 font-semibold">Role</th>
                      <th className="px-4 py-3 font-semibold">Kitchen</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Created</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                    {opsUsers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-slate-500 italic">
                          No users found. Click "Add User" to create an OPS operator.
                        </td>
                      </tr>
                    ) : (
                      opsUsers.map((u) => (
                        <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">{u.fullName}</td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300 font-mono text-[11px]">{u.email}</td>
                          <td className="px-4 py-3">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              u.role === "SUPER_ADMIN"
                                ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30"
                                : "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/30"
                            }`}>
                              {u.role === "SUPER_ADMIN" ? "Super Admin" : "OPS"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {u.kitchenName || (u.kitchenId ? `Kitchen #${u.kitchenId}` : <span className="text-slate-400 dark:text-slate-600 italic">—</span>)}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              u.active !== false
                                ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30"
                                : "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30"
                            }`}>
                              {u.active !== false ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-500 text-[11px]">
                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                          </td>
                          <td className="px-4 py-3">
                            {u.active !== false && (
                              <button
                                onClick={() => setUserDeactivateConfirm(u.id)}
                                className="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20 transition-colors"
                              >
                                Deactivate
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ══════════════════════════════════════════════════════════════════
          PRODUCT DRAWER (Add / Edit)
      ══════════════════════════════════════════════════════════════════ */}
      {productDrawer !== "closed" && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm"
            onClick={closeProductDrawer}
          />
          {/* Drawer */}
          <div className="fixed inset-y-0 right-0 z-50 w-full max-w-lg bg-white border-l border-slate-200 dark:bg-slate-900 dark:border-slate-800 shadow-2xl flex flex-col">
            {/* Drawer header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div>
                <h2 className="font-black text-slate-900 dark:text-white text-lg">
                  {productDrawer === "create" ? "Add New Product" : "Edit Product"}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {productDrawer === "create"
                    ? "Create a new meal preset for your menu"
                    : `Editing: ${editingPreset.name}`}
                </p>
              </div>
              <button
                type="button"
                disabled={productSaving}
                onClick={closeProductDrawer}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 disabled:opacity-60 flex items-center justify-center text-sm transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Drawer form */}
            <form onSubmit={handleSaveProduct} noValidate className="flex-1 overflow-y-auto">
              <div className="p-6 space-y-5">
                {/* Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Classic Egg & Bread Combo"
                    value={editingPreset.name || ""}
                    onChange={(e) => setEditingPreset({ ...editingPreset, name: e.target.value })}
                    className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                  />
                </div>

                {/* Price */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                    Price (₦) *
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 text-sm font-bold">₦</span>
                    <input
                      type="number"
                      placeholder="e.g. 1500"
                      min="0"
                      step="any"
                      value={editingPreset.priceKobo ? editingPreset.priceKobo / 100 : ""}
                      onChange={(e) => setEditingPreset({ ...editingPreset, priceKobo: Math.round(Number(e.target.value) * 100) })}
                      className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl pl-8 pr-4 py-3 font-mono outline-none transition-all"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {editingPreset.priceKobo
                      ? `= ${formatNGN(editingPreset.priceKobo)}`
                      : "Enter the price in Naira (e.g. 1500 = ₦1,500)"}
                  </p>
                </div>

                {/* Description */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                    Description
                  </label>
                  <textarea
                    placeholder="Describe this meal…"
                    value={editingPreset.description || ""}
                    onChange={(e) => setEditingPreset({ ...editingPreset, description: e.target.value })}
                    rows={3}
                    className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all resize-none"
                  />
                </div>

                {/* Components */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                    Meal Components
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 1 Loaf Bread, 2 Fried Eggs, 1 Sausage"
                    value={componentsRaw}
                    onChange={(e) => setComponentsRaw(e.target.value)}
                    onBlur={() =>
                      setEditingPreset({
                        ...editingPreset,
                        components: componentsRaw.split(",").map((s) => s.trim()).filter(Boolean),
                      })
                    }
                    className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                  />
                  <p className="text-[11px] text-slate-500">Separate each component with a comma</p>
                </div>

                {/* Image */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                    Product Image
                  </label>

                  {/* File picker */}
                  <label className="flex items-center gap-3 w-full cursor-pointer rounded-xl border-2 border-dashed border-slate-300 hover:border-amber-500/60 bg-slate-50 dark:border-slate-700 dark:hover:border-amber-500/50 dark:bg-slate-950 px-4 py-3 transition-colors group">
                    <span className="text-xl">📷</span>
                    <div className="min-w-0">
                      <p className="text-sm text-slate-700 dark:text-slate-300 font-semibold group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                        Upload from device
                      </p>
                      <p className="text-[11px] text-slate-500">JPG, PNG, WEBP up to 5 MB</p>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 5 * 1024 * 1024) {
                          setProductError("Image must be under 5 MB.");
                          e.target.value = "";
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          setEditingPreset({ ...editingPreset, imageUrl: reader.result as string });
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>

                  {/* Divider */}
                  <div className="flex items-center gap-2 py-1">
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[10px] text-slate-500 dark:text-slate-600 uppercase tracking-wider font-semibold">or paste URL</span>
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <input
                    type="url"
                    placeholder="https://images.unsplash.com/…"
                    value={editingPreset.imageUrl?.startsWith("data:") ? "" : (editingPreset.imageUrl || "")}
                    onChange={(e) => setEditingPreset({ ...editingPreset, imageUrl: e.target.value })}
                    className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                  />

                  {/* Preview */}
                  {editingPreset.imageUrl && (
                    <div className="relative mt-2 rounded-xl overflow-hidden h-36 bg-slate-100 border border-slate-200 dark:bg-slate-800 dark:border-slate-700">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={editingPreset.imageUrl}
                        alt="preview"
                        className="w-full h-full object-cover"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                      />
                      <button
                        type="button"
                        onClick={() => setEditingPreset({ ...editingPreset, imageUrl: "" })}
                        className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-black/60 hover:bg-black/80 text-white text-xs flex items-center justify-center transition-colors"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>

                {/* Availability toggle */}
                <div className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950 dark:border-slate-700 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-200">Available on Menu</p>
                    <p className="text-xs text-slate-500">Customers can see and order this product</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPreset({ ...editingPreset, isAvailable: !editingPreset.isAvailable })}
                    className={`relative w-11 h-6 rounded-full transition-colors ${
                      editingPreset.isAvailable ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        editingPreset.isAvailable ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                {/* Extras */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                      Optional Extras / Add-ons
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingPreset({
                          ...editingPreset,
                          extras: [
                            ...(editingPreset.extras || []),
                            { id: `ext-${Date.now()}`, name: "", priceKobo: 0, imageUrl: "" },
                          ],
                        })
                      }
                      className="text-xs text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 font-bold transition-colors"
                    >
                      + Add Extra
                    </button>
                  </div>

                  {(editingPreset.extras || []).length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-600 italic">No extras configured yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {(editingPreset.extras || []).map((extra, idx) => (
                        <div key={extra.id || idx} className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50 dark:border-slate-700 dark:bg-slate-950/50">
                          <div className="flex items-start gap-2">
                            <input
                              type="text"
                              placeholder="Extra name (e.g. Extra Egg)"
                              value={extra.name}
                              onChange={(e) => {
                                const updated = [...(editingPreset.extras || [])];
                                updated[idx] = { ...updated[idx], name: e.target.value };
                                setEditingPreset({ ...editingPreset, extras: updated });
                              }}
                              className="flex-1 text-xs bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 rounded-lg px-3 py-2 outline-none"
                            />
                            <div className="flex flex-col gap-0.5 shrink-0">
                              <div className="relative">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500 text-xs">₦</span>
                                <input
                                  type="number"
                                  placeholder="0"
                                  min="0"
                                  step="any"
                                  value={extra.priceKobo ? extra.priceKobo / 100 : ""}
                                  onChange={(e) => {
                                    const updated = [...(editingPreset.extras || [])];
                                    // User enters naira → store as kobo (×100)
                                    updated[idx] = { ...updated[idx], priceKobo: Math.round(Number(e.target.value) * 100) };
                                    setEditingPreset({ ...editingPreset, extras: updated });
                                  }}
                                  className="w-24 text-xs bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 rounded-lg pl-6 pr-2 py-2 font-mono outline-none"
                                />
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const updated = (editingPreset.extras || []).filter((_, i) => i !== idx);
                                setEditingPreset({ ...editingPreset, extras: updated });
                              }}
                              className="w-8 h-8 shrink-0 flex items-center justify-center bg-red-50 hover:bg-red-100 text-red-700 border-red-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 rounded-lg border dark:border-red-500/25 transition-colors"
                            >
                              ✕
                            </button>
                          </div>
                          
                          {/* Image URL field for extra */}
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-slate-500 font-semibold shrink-0">Image URL:</span>
                            <input
                              type="url"
                              placeholder="https://example.com/extra-image.jpg (optional)"
                              value={extra.imageUrl || ""}
                              onChange={(e) => {
                                const updated = [...(editingPreset.extras || [])];
                                updated[idx] = { ...updated[idx], imageUrl: e.target.value };
                                setEditingPreset({ ...editingPreset, extras: updated });
                              }}
                              className="flex-1 text-xs bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 rounded-lg px-3 py-1.5 outline-none"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Preparation Options */}
                <ProductOptionGroupsSection
                  draftGroups={draftOptionGroups}
                  selectedGroupIds={editingPreset.optionGroupIds || []}
                  presets={presets}
                  onChangeDraftGroups={setDraftOptionGroups}
                  onChangeSelectedGroupIds={(nextIds) =>
                    setEditingPreset((prev) => ({ ...prev, optionGroupIds: nextIds }))
                  }
                />
              </div>

              {/* Drawer footer */}
              <div className="sticky bottom-0 bg-white border-t border-slate-200 dark:bg-slate-900 dark:border-slate-800 px-6 py-4 space-y-3">
                {productError && (
                  <div
                    role="alert"
                    className="flex items-start gap-3 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 whitespace-pre-line"
                  >
                    <AlertCircle
                      className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="leading-relaxed">{productError}</span>
                  </div>
                )}
                <div className="flex gap-3">
                  <button
                    type="button"
                    disabled={productSaving}
                    onClick={closeProductDrawer}
                    className="flex-1 py-3 bg-white hover:bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 disabled:opacity-60 font-bold text-sm rounded-xl border transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={productSaving}
                    className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all"
                  >
                    {productSaving
                      ? "Saving…"
                      : productDrawer === "create"
                      ? "Add Product"
                      : "Save Changes"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          DELETE CONFIRM MODAL
      ══════════════════════════════════════════════════════════════════ */}
      {deleteConfirm && (
        <>
          <div className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-4">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-200 dark:bg-red-500/15 dark:border-red-500/25 flex items-center justify-center text-2xl mx-auto">
                  🗑️
                </div>
                <h3 className="font-black text-slate-900 dark:text-white text-lg">Delete Product?</h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  This product will be removed from your menu. This action cannot be undone.
                </p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteConfirm(null)}
                  className="flex-1 py-3 bg-white hover:bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 font-bold text-sm rounded-xl border transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleDeleteProduct(deleteConfirm)}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-500 text-white font-black text-sm rounded-xl shadow-lg shadow-red-600/25 transition-all"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          USER DRAWER (Create OPS / Admin)
      ══════════════════════════════════════════════════════════════════ */}
      {userDrawer && (
        <>
          <div className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm" onClick={() => setUserDrawer(false)} />
          <div className="fixed inset-y-0 right-0 z-50 w-full max-w-lg bg-white border-l border-slate-200 dark:bg-slate-900 dark:border-slate-800 shadow-2xl flex flex-col overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div>
                <h2 className="font-black text-slate-900 dark:text-white text-lg">Add New User</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Create an OPS operator or Super Admin account</p>
              </div>
              <button onClick={() => setUserDrawer(false)} className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 flex items-center justify-center text-sm transition-colors">✕</button>
            </div>

            <form onSubmit={handleCreateOpsUser} className="p-6 space-y-5 flex-1">
              {/* Role */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">Role *</label>
                <div className="grid grid-cols-2 gap-3">
                  {[{ val: "OPS", label: "🏪 OPS Operator", desc: "Kitchen-scoped access" }, { val: "SUPER_ADMIN", label: "⚡ Super Admin", desc: "Full platform access" }].map((r) => (
                    <button
                      key={r.val}
                      type="button"
                      onClick={() => setEditingUser({ ...editingUser, role: r.val })}
                      className={`p-3 rounded-xl border-2 text-left transition-all ${editingUser.role === r.val ? "border-amber-500 bg-amber-50 dark:bg-amber-500/10" : "border-slate-200 hover:border-slate-300 bg-white dark:bg-transparent dark:border-slate-700 dark:hover:border-slate-600"}`}
                    >
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{r.label}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{r.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Full Name */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">Full Name *</label>
                <input
                  type="text" required
                  value={editingUser.fullName}
                  onChange={(e) => setEditingUser({ ...editingUser, fullName: e.target.value })}
                  placeholder="e.g. Ibrahim Wuse"
                  className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                />
              </div>

              {/* Email */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">Email Address *</label>
                <input
                  type="email" required
                  value={editingUser.email}
                  onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                  placeholder="operator@kitchen.com"
                  className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                />
              </div>

              {/* Kitchen (OPS only) */}
              {editingUser.role === "OPS" && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">Assigned Kitchen *</label>
                  <select
                    required
                    value={editingUser.kitchenId}
                    onChange={(e) => setEditingUser({ ...editingUser, kitchenId: e.target.value })}
                    className="w-full text-sm bg-white border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 outline-none transition-all"
                  >
                    <option value="">Select a kitchen…</option>
                    {kitchens.map((k) => (
                      <option key={k.id} value={k.id}>{k.name}</option>
                    ))}
                  </select>
                  {kitchens.length === 0 && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400">⚠️ No kitchens found. Create a kitchen first in the Kitchens tab.</p>
                  )}
                </div>
              )}

              {/* Password (optional) */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                  Password <span className="text-slate-500 normal-case font-normal">(leave blank to auto-generate)</span>
                </label>
                <input
                  type="text"
                  value={editingUser.password}
                  onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                  placeholder="Auto-generate if empty"
                  className="w-full text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 rounded-xl px-4 py-3 font-mono outline-none transition-all"
                />
                <p className="text-[11px] text-slate-500">If left blank, a secure password will be generated and shown once after creation.</p>
              </div>

              {/* Submit */}
              <div className="flex gap-3 pt-4 sticky bottom-0 bg-white border-t border-slate-200 dark:bg-slate-900 dark:border-slate-800 -mx-6 px-6 pb-6">
                <button type="button" onClick={() => setUserDrawer(false)} className="flex-1 py-3 bg-white hover:bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border dark:border-slate-700 transition-colors">Cancel</button>
                <button type="submit" disabled={userSaving} className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-sm rounded-xl shadow-lg shadow-amber-500/25 transition-all">
                  {userSaving ? "Creating…" : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          USER DEACTIVATE CONFIRMATION
      ══════════════════════════════════════════════════════════════════ */}
      {userDeactivateConfirm !== null && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-5">
            <div>
              <h3 className="font-black text-slate-900 dark:text-white text-lg">Deactivate User?</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">This will immediately invalidate their active sessions and block access. This action can only be reversed by the backend team.</p>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setUserDeactivateConfirm(null)} className="flex-1 py-3 bg-white hover:bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border dark:border-slate-700 transition-colors">Cancel</button>
              <button onClick={() => handleDeactivateUser(userDeactivateConfirm)} className="flex-1 py-3 bg-red-600 hover:bg-red-500 text-white font-black text-sm rounded-xl shadow-lg shadow-red-600/25 transition-all">Deactivate</button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          GENERATED PASSWORD MODAL
      ══════════════════════════════════════════════════════════════════ */}
      {createdUserPassword && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-amber-300 dark:bg-slate-900 dark:border-amber-500/30 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-5">
            <div>
              <h3 className="font-black text-slate-900 dark:text-white text-lg">🔑 User Created!</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">Share this auto-generated password with the operator. <strong className="text-amber-800 dark:text-amber-400">It will not be shown again.</strong></p>
            </div>
            <div className="bg-slate-50 border border-slate-300 dark:bg-slate-950 dark:border-slate-700 rounded-xl p-4">
              <p className="text-xs text-slate-600 dark:text-slate-500 mb-1 uppercase tracking-wider font-semibold">Generated Password</p>
              <p className="font-mono text-amber-800 dark:text-amber-400 text-lg font-bold tracking-wider break-all">{createdUserPassword}</p>
            </div>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(createdUserPassword);
                setCreatedUserPassword(null);
              }}
              className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm rounded-xl transition-all"
            >
              📋 Copy & Close
            </button>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          REFUND MODAL
      ══════════════════════════════════════════════════════════════════ */}
      <AdminRefundModal
        target={refundModalTarget}
        onClose={() => setRefundModalTarget(null)}
        onSuccess={handleRefundSuccess}
      />
      </div>
    </PortalThemeProvider>
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-100/90 flex items-center justify-center">
          <div className="w-10 h-10 border-4 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        </div>
      }
    >
      <AdminPageContent />
    </Suspense>
  );
}
