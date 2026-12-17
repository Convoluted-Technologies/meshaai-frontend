"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { formatMinorCurrency } from "@/lib/currency";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  formatOrderStatus,
  getOrderStatusBadgeClass,
  isAdminRefundableOrderStatus,
} from "@/lib/orderStatus";
import type {
  AdminPaymentTransaction,
  AdminPaymentTransactionPage,
  AdminRefundPage,
  AdminRefundRecord,
  Order,
  OrderPaymentAttemptStatus,
} from "@/lib/types";
import type { AdminRefundModalTarget } from "@/components/admin/AdminRefundModal";
import { ExchangeRatesSection } from "@/components/admin/ExchangeRatesSection";

export interface PaymentsSectionProps {
  /** Incrementing signal from parent after refund/order mutations so tables stay fresh. */
  refreshSignal?: number;
  /** Opens the shared accessible AdminRefundModal when an eligible order is selected. */
  onOpenRefundModal: (target: AdminRefundModalTarget) => void;
}

type PaymentsSubTab = "transactions" | "refunds" | "exchange-rates";
type TxStatusFilter = "ALL" | OrderPaymentAttemptStatus;

const TX_STATUS_FILTERS: ReadonlyArray<{ id: TxStatusFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "INITIATED", label: "Initiated" },
  { id: "PENDING", label: "Pending" },
  { id: "SUCCESSFUL", label: "Successful" },
  { id: "MISMATCH", label: "Mismatch" },
  { id: "FAILED", label: "Failed" },
  { id: "ABANDONED", label: "Abandoned" },
] as const;

const VERIFIABLE_STATUSES: ReadonlySet<OrderPaymentAttemptStatus> = new Set([
  "INITIATED",
  "PENDING",
  "MISMATCH",
  "FAILED",
  "ABANDONED",
]);

const PAGE_SIZE = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/**
 * Super Admin Payments & Refunds Portal (`components/admin/PaymentsSection.tsx`).
 * Displays filtered/paginated `PaymentTransactionResponseDto` ledger rows with live
 * gateway re-verification (`POST /api/admin/payments/[id]/verify`), `MISMATCH` alerts,
 * policy-verified Refund triggers, and the `RefundResponseDto` audit history tab.
 */
export function PaymentsSection({
  refreshSignal = 0,
  onOpenRefundModal,
}: PaymentsSectionProps) {
  const [subTab, setSubTab] = useState<PaymentsSubTab>("transactions");

  // ── Transactions Ledger State ──────────────────────────────────────────────
  const [txOrderCode, setTxOrderCode] = useState("");
  const [txReference, setTxReference] = useState("");
  const [txGateway, setTxGateway] = useState("");
  const [txStatus, setTxStatus] = useState<TxStatusFilter>("ALL");
  const [txPage, setTxPage] = useState(0);
  const [transactions, setTransactions] = useState<AdminPaymentTransaction[]>([]);
  const [txTotalElements, setTxTotalElements] = useState(0);
  const [txTotalPages, setTxTotalPages] = useState(0);
  const [txLoading, setTxLoading] = useState(true);
  const [txError, setTxError] = useState<string | null>(null);

  // Per-row actions & feedback banners (replaces window.alert)
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [lookingUpRefundCode, setLookingUpRefundCode] = useState<string | null>(
    null
  );
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // ── Refund Audit History State ─────────────────────────────────────────────
  const [refundOrderCodeFilter, setRefundOrderCodeFilter] = useState("");
  const [refundPage, setRefundPage] = useState(0);
  const [refunds, setRefunds] = useState<AdminRefundRecord[]>([]);
  const [refundTotalElements, setRefundTotalElements] = useState(0);
  const [refundTotalPages, setRefundTotalPages] = useState(0);
  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  const txAbortRef = useRef<AbortController | null>(null);
  const txSeqRef = useRef(0);
  const refundAbortRef = useRef<AbortController | null>(null);
  const refundSeqRef = useRef(0);

  const latestQueryRef = useRef({
    txOrderCode,
    txReference,
    txGateway,
    txStatus,
    txPage,
    refundOrderCodeFilter,
    refundPage,
    subTab,
  });
  useEffect(() => {
    latestQueryRef.current = {
      txOrderCode,
      txReference,
      txGateway,
      txStatus,
      txPage,
      refundOrderCodeFilter,
      refundPage,
      subTab,
    };
  }, [
    txOrderCode,
    txReference,
    txGateway,
    txStatus,
    txPage,
    refundOrderCodeFilter,
    refundPage,
    subTab,
  ]);

  useEffect(() => {
    return () => {
      txAbortRef.current?.abort();
      refundAbortRef.current?.abort();
    };
  }, []);

  const fetchTransactions = useCallback(
    async (params: {
      orderCode: string;
      reference: string;
      gateway: string;
      status: TxStatusFilter;
      page: number;
    }) => {
      txAbortRef.current?.abort();
      const controller = new AbortController();
      txAbortRef.current = controller;
      const seq = ++txSeqRef.current;

      setTxLoading(true);
      setTxError(null);

      try {
        const qs = new URLSearchParams();
        qs.set("page", String(params.page));
        qs.set("size", String(PAGE_SIZE));
        qs.set("sort", "createdAt,desc");
        if (params.orderCode.trim()) {
          qs.set("orderCode", params.orderCode.trim().toUpperCase());
        }
        if (params.reference.trim()) {
          qs.set("reference", params.reference.trim());
        }
        if (params.gateway.trim()) {
          qs.set("gateway", params.gateway.trim().toLowerCase());
        }
        if (params.status !== "ALL") {
          qs.set("status", params.status);
        }

        const res = await adminFetch(`/api/admin/payments?${qs.toString()}`, {
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted || txSeqRef.current !== seq) return;

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setTxError(
            resolveErrorMessage(problem, "Unable to load payment transactions.")
          );
          return;
        }

        const pageData = isRecord(data)
          ? (data as Partial<AdminPaymentTransactionPage>)
          : {};
        const items = Array.isArray(pageData.items) ? pageData.items : [];
        setTransactions(items);
        setTxTotalElements(
          typeof pageData.totalElements === "number"
            ? pageData.totalElements
            : items.length
        );
        setTxTotalPages(
          typeof pageData.totalPages === "number"
            ? pageData.totalPages
            : items.length > 0
              ? 1
              : 0
        );
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          isAbortError(err) ||
          txSeqRef.current !== seq
        ) {
          return;
        }
        setTxError("Network error while loading payment transactions.");
      } finally {
        if (txSeqRef.current === seq) {
          txAbortRef.current = null;
          setTxLoading(false);
        }
      }
    },
    []
  );

  const fetchRefunds = useCallback(
    async (params: { orderCode: string; page: number }) => {
      refundAbortRef.current?.abort();
      const controller = new AbortController();
      refundAbortRef.current = controller;
      const seq = ++refundSeqRef.current;

      setRefundLoading(true);
      setRefundError(null);

      try {
        const qs = new URLSearchParams();
        qs.set("page", String(params.page));
        qs.set("size", String(PAGE_SIZE));
        qs.set("sort", "createdAt,desc");
        if (params.orderCode.trim()) {
          qs.set("orderCode", params.orderCode.trim().toUpperCase());
        }

        const res = await adminFetch(
          `/api/admin/payments/refunds?${qs.toString()}`,
          { signal: controller.signal }
        );
        const data: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted || refundSeqRef.current !== seq) return;

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setRefundError(
            resolveErrorMessage(problem, "Unable to load refund history.")
          );
          return;
        }

        const pageData = isRecord(data) ? (data as Partial<AdminRefundPage>) : {};
        const items = Array.isArray(pageData.items) ? pageData.items : [];
        setRefunds(items);
        setRefundTotalElements(
          typeof pageData.totalElements === "number"
            ? pageData.totalElements
            : items.length
        );
        setRefundTotalPages(
          typeof pageData.totalPages === "number"
            ? pageData.totalPages
            : items.length > 0
              ? 1
              : 0
        );
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          isAbortError(err) ||
          refundSeqRef.current !== seq
        ) {
          return;
        }
        setRefundError("Network error while loading refund audit history.");
      } finally {
        if (refundSeqRef.current === seq) {
          refundAbortRef.current = null;
          setRefundLoading(false);
        }
      }
    },
    []
  );

  // Initial load & refreshSignal synchronization
  useEffect(() => {
    const q = latestQueryRef.current;
    void fetchTransactions({
      orderCode: q.txOrderCode,
      reference: q.txReference,
      gateway: q.txGateway,
      status: q.txStatus,
      page: q.txPage,
    });
    if (q.subTab === "refunds" || refreshSignal > 0) {
      void fetchRefunds({
        orderCode: q.refundOrderCodeFilter,
        page: q.refundPage,
      });
    }
  }, [refreshSignal, fetchTransactions, fetchRefunds]);

  function handleSelectSubTab(nextSubTab: PaymentsSubTab) {
    setSubTab(nextSubTab);
    setActionError(null);
    setActionSuccess(null);
    if (nextSubTab === "refunds") {
      void fetchRefunds({
        orderCode: refundOrderCodeFilter,
        page: refundPage,
      });
    }
  }

  function handleApplyTxFilters(e: React.FormEvent) {
    e.preventDefault();
    setTxPage(0);
    setActionError(null);
    setActionSuccess(null);
    void fetchTransactions({
      orderCode: txOrderCode,
      reference: txReference,
      gateway: txGateway,
      status: txStatus,
      page: 0,
    });
  }

  function handleResetTxFilters() {
    setTxOrderCode("");
    setTxReference("");
    setTxGateway("");
    setTxStatus("ALL");
    setTxPage(0);
    setActionError(null);
    setActionSuccess(null);
    void fetchTransactions({
      orderCode: "",
      reference: "",
      gateway: "",
      status: "ALL",
      page: 0,
    });
  }

  function handleTxStatusClick(nextStatus: TxStatusFilter) {
    setTxStatus(nextStatus);
    setTxPage(0);
    setActionError(null);
    void fetchTransactions({
      orderCode: txOrderCode,
      reference: txReference,
      gateway: txGateway,
      status: nextStatus,
      page: 0,
    });
  }

  function handleTxPageChange(nextPage: number) {
    setTxPage(nextPage);
    void fetchTransactions({
      orderCode: txOrderCode,
      reference: txReference,
      gateway: txGateway,
      status: txStatus,
      page: nextPage,
    });
  }

  function handleApplyRefundFilter(e: React.FormEvent) {
    e.preventDefault();
    setRefundPage(0);
    void fetchRefunds({
      orderCode: refundOrderCodeFilter,
      page: 0,
    });
  }

  function handleResetRefundFilter() {
    setRefundOrderCodeFilter("");
    setRefundPage(0);
    void fetchRefunds({ orderCode: "", page: 0 });
  }

  function handleRefundPageChange(nextPage: number) {
    setRefundPage(nextPage);
    void fetchRefunds({
      orderCode: refundOrderCodeFilter,
      page: nextPage,
    });
  }

  async function handleVerifyTransaction(tx: AdminPaymentTransaction) {
    if (verifyingId !== null) return;
    setVerifyingId(tx.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      const res = await adminFetch(
        `/api/admin/payments/${encodeURIComponent(String(tx.id))}/verify`,
        {
          method: "POST",
        }
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        setActionError(
          resolveErrorMessage(
            problem,
            `Verification failed for ${tx.reference}.`
          )
        );
        return;
      }

      const updated =
        isRecord(data) && isRecord(data.transaction)
          ? (data.transaction as unknown as AdminPaymentTransaction)
          : (data as unknown as AdminPaymentTransaction);

      if (updated && typeof updated.id === "number") {
        setTransactions((prev) =>
          prev.map((row) => (row.id === updated.id ? updated : row))
        );
        setActionSuccess(
          `Verified ${updated.reference}: status is now ${formatOrderStatus(
            updated.status
          )}.`
        );
      } else {
        void fetchTransactions({
          orderCode: txOrderCode,
          reference: txReference,
          gateway: txGateway,
          status: txStatus,
          page: txPage,
        });
      }
    } catch {
      setActionError("Network error communicating with payment verification.");
    } finally {
      setVerifyingId(null);
    }
  }

  /**
   * Resolves the numeric order `id` and verifies policy eligibility
   * (`CONFIRMED`, `PREPARING`, `CANCELLED` per RefundPolicy) before opening modal.
   */
  async function handleTriggerRefundFromTx(tx: AdminPaymentTransaction) {
    if (lookingUpRefundCode !== null) return;
    setLookingUpRefundCode(tx.orderCode);
    setActionError(null);
    setActionSuccess(null);

    try {
      const res = await adminFetch(
        `/api/admin/orders?code=${encodeURIComponent(tx.orderCode)}&page=0&size=5`
      );
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = isRecord(data) ? data : null;
        setActionError(
          resolveErrorMessage(
            problem,
            `Unable to look up order #${tx.orderCode}.`
          )
        );
        return;
      }

      const ordersList: Order[] =
        isRecord(data) && Array.isArray(data.orders)
          ? (data.orders as Order[])
          : [];
      const matchedOrder = ordersList.find(
        (o) => o.code?.toUpperCase() === tx.orderCode.toUpperCase()
      );

      if (!matchedOrder) {
        setActionError(`Order #${tx.orderCode} could not be found.`);
        return;
      }

      if (!isAdminRefundableOrderStatus(matchedOrder.status)) {
        const guidance =
          matchedOrder.status === "PAID" || matchedOrder.status === "SCHEDULED"
            ? "Customers should cancel paid/scheduled orders directly to trigger an automatic full refund."
            : matchedOrder.status === "OUT_FOR_DELIVERY" ||
                matchedOrder.status === "DELIVERED"
              ? "Dispatched and delivered orders cannot be refunded."
              : "This order status is not eligible for an admin refund.";
        setActionError(
          `Order #${matchedOrder.code} is ${formatOrderStatus(
            matchedOrder.status
          )}. ${guidance}`
        );
        return;
      }

      onOpenRefundModal({
        orderId: matchedOrder.id,
        orderCode: matchedOrder.code,
        currency: matchedOrder.currency || tx.expectedCurrency,
        totalMinor: matchedOrder.totalKobo || tx.expectedAmount,
        status: matchedOrder.status,
      });
    } catch {
      setActionError(
        `Network error looking up order #${tx.orderCode} for refund.`
      );
    } finally {
      setLookingUpRefundCode(null);
    }
  }

  return (
    <section className="space-y-6" aria-label="Payments and Refunds">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
            <CreditCard className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>Payments &amp; Refunds</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Live gateway transactions, verification reconciliation, refund ledger, and currency exchange rates
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => handleSelectSubTab("transactions")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
              subTab === "transactions"
                ? "bg-amber-500 text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Transactions ({txTotalElements})</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectSubTab("refunds")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
              subTab === "refunds"
                ? "bg-amber-500 text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            }`}
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refund History</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectSubTab("exchange-rates")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
              subTab === "exchange-rates"
                ? "bg-amber-500 text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exchange Rates</span>
          </button>
        </div>
      </div>

      {/* Inline feedback banners */}
      {actionSuccess && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/35 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-emerald-700 hover:text-emerald-950 dark:text-emerald-300 dark:hover:text-white font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-4 py-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-700 hover:text-red-950 dark:text-red-300 dark:hover:text-white font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          SUB-TAB 1: PAYMENT TRANSACTIONS LEDGER
      ══════════════════════════════════════════════════════════════════════ */}
      {subTab === "transactions" && (
        <div className="space-y-4">
          {/* Status filter pills */}
          <div
            role="group"
            aria-label="Filter transactions by status"
            className="flex flex-wrap items-center gap-1.5"
          >
            {TX_STATUS_FILTERS.map((st) => (
              <button
                key={st.id}
                type="button"
                aria-pressed={txStatus === st.id}
                onClick={() => handleTxStatusClick(st.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                  txStatus === st.id
                    ? "bg-amber-500 text-slate-950 border-amber-500"
                    : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:border-slate-600 dark:hover:text-slate-200"
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {/* Search Inputs & Refresh */}
          <form
            onSubmit={handleApplyTxFilters}
            className="flex flex-wrap items-center gap-2.5"
          >
            <input
              type="text"
              placeholder="Order code (e.g. MSH-…)"
              value={txOrderCode}
              onChange={(e) => setTxOrderCode(e.target.value)}
              className="w-44 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono uppercase outline-none"
            />
            <input
              type="text"
              placeholder="Attempt reference…"
              value={txReference}
              onChange={(e) => setTxReference(e.target.value)}
              className="w-56 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono outline-none"
            />
            <select
              value={txGateway}
              aria-label="Filter by payment gateway"
              onChange={(e) => setTxGateway(e.target.value)}
              className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 outline-none"
            >
              <option value="">All Gateways</option>
              <option value="flutterwave">Flutterwave</option>
            </select>
            <button
              type="submit"
              disabled={txLoading}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors disabled:opacity-50"
            >
              Search
            </button>
            {(txOrderCode || txReference || txGateway || txStatus !== "ALL") && (
              <button
                type="button"
                onClick={handleResetTxFilters}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void fetchTransactions({
                  orderCode: txOrderCode,
                  reference: txReference,
                  gateway: txGateway,
                  status: txStatus,
                  page: txPage,
                })
              }
              disabled={txLoading}
              className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${txLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </form>

          {txError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-4 py-3 text-xs text-red-800 dark:text-red-200"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
                <span>{txError}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void fetchTransactions({
                    orderCode: txOrderCode,
                    reference: txReference,
                    gateway: txGateway,
                    status: txStatus,
                    page: txPage,
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-100 font-bold shrink-0 transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {/* Transactions Table */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                  <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3 font-semibold">Reference / Gateway</th>
                    <th className="px-4 py-3 font-semibold">Order</th>
                    <th className="px-4 py-3 font-semibold">Expected</th>
                    <th className="px-4 py-3 font-semibold">Received</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Created</th>
                    <th className="px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                  {txLoading && transactions.length === 0 ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr key={idx} className="animate-pulse">
                        <td colSpan={7} className="px-4 py-4">
                          <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                        </td>
                      </tr>
                    ))
                  ) : transactions.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-12 text-center text-slate-500 italic"
                      >
                        No payment transactions match the current filters.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx) => {
                      const hasReceived =
                        typeof tx.receivedAmount === "number" &&
                        tx.receivedAmount > 0;
                      const isAmountOrCurrencyMismatch =
                        tx.status === "MISMATCH" ||
                        (hasReceived &&
                          (tx.receivedAmount !== tx.expectedAmount ||
                            (tx.receivedCurrency &&
                              tx.receivedCurrency !== tx.expectedCurrency)));
                      const canVerify = VERIFIABLE_STATUSES.has(tx.status);

                      return (
                        <tr
                          key={tx.id}
                          className={`transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                            tx.status === "MISMATCH" ? "bg-rose-50/60 dark:bg-rose-500/[0.04]" : ""
                          }`}
                        >
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-mono font-semibold text-slate-900 dark:text-slate-200 text-[11px]">
                              {tx.reference}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-600 dark:text-slate-400">
                              <span className="uppercase font-bold text-slate-700 dark:text-slate-300">
                                {tx.gateway}
                              </span>
                              {tx.gatewayTransactionId && (
                                <span className="font-mono">
                                  · GW#{tx.gatewayTransactionId}
                                </span>
                              )}
                              {tx.gatewayStatus && (
                                <span className="font-mono text-slate-500">
                                  ({tx.gatewayStatus})
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-4 py-3.5 align-top font-mono font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            #{tx.orderCode}
                          </td>

                          <td className="px-4 py-3.5 align-top font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            <span>
                              {formatMinorCurrency(
                                tx.expectedAmount,
                                tx.expectedCurrency
                              )}
                            </span>
                            <span className="ml-1 text-[10px] font-normal text-slate-500">
                              {tx.expectedCurrency}
                            </span>
                          </td>

                          <td className="px-4 py-3.5 align-top font-mono whitespace-nowrap">
                            {typeof tx.receivedAmount === "number" ? (
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={
                                    isAmountOrCurrencyMismatch
                                      ? "font-black text-rose-700 dark:text-rose-300"
                                      : "font-semibold text-emerald-700 dark:text-emerald-300"
                                  }
                                >
                                  {formatMinorCurrency(
                                    tx.receivedAmount,
                                    tx.receivedCurrency || tx.expectedCurrency
                                  )}
                                </span>
                                {tx.receivedCurrency && (
                                  <span className="text-[10px] text-slate-500">
                                    {tx.receivedCurrency}
                                  </span>
                                )}
                                {isAmountOrCurrencyMismatch && (
                                  <AlertTriangle
                                    className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0"
                                    aria-label="Amount or currency mismatch"
                                  />
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-600">—</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            <span
                              className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${getOrderStatusBadgeClass(
                                tx.status
                              )}`}
                            >
                              {formatOrderStatus(tx.status)}
                            </span>
                          </td>

                          <td className="px-4 py-3.5 align-top text-slate-600 dark:text-slate-400 text-[11px] whitespace-nowrap">
                            {tx.createdAt
                              ? new Date(tx.createdAt).toLocaleString([], {
                                  month: "short",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : "—"}
                          </td>

                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              {canVerify && (
                                <button
                                  type="button"
                                  disabled={verifyingId !== null}
                                  onClick={() => void handleVerifyTransaction(tx)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:border-amber-500/35 dark:text-amber-300 font-bold text-[11px] transition-colors disabled:opacity-50"
                                >
                                  {verifyingId === tx.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>
                                    {verifyingId === tx.id ? "Verifying…" : "Verify"}
                                  </span>
                                </button>
                              )}

                              {tx.status === "SUCCESSFUL" && (
                                <button
                                  type="button"
                                  disabled={lookingUpRefundCode !== null}
                                  onClick={() => void handleTriggerRefundFromTx(tx)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:border-red-500/30 dark:text-red-300 font-bold text-[11px] transition-colors disabled:opacity-50"
                                >
                                  {lookingUpRefundCode === tx.orderCode ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>Issue Refund</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {(txTotalPages > 1 || txPage > 0) && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Page <strong className="text-slate-900 dark:text-slate-200">{txPage + 1}</strong> of{" "}
                  <strong className="text-slate-900 dark:text-slate-200">
                    {Math.max(1, txTotalPages)}
                  </strong>{" "}
                  · {txTotalElements} total
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={txLoading || txPage <= 0}
                    onClick={() => handleTxPageChange(txPage - 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={txLoading || txPage >= txTotalPages - 1}
                    onClick={() => handleTxPageChange(txPage + 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          SUB-TAB 2: REFUND AUDIT HISTORY
      ══════════════════════════════════════════════════════════════════════ */}
      {subTab === "refunds" && (
        <div className="space-y-4">
          <form
            onSubmit={handleApplyRefundFilter}
            className="flex flex-wrap items-center gap-2.5"
          >
            <input
              type="text"
              placeholder="Filter by order code (e.g. MSH-…)"
              value={refundOrderCodeFilter}
              onChange={(e) => setRefundOrderCodeFilter(e.target.value)}
              className="w-60 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono uppercase outline-none"
            />
            <button
              type="submit"
              disabled={refundLoading}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors disabled:opacity-50"
            >
              Search
            </button>
            {refundOrderCodeFilter && (
              <button
                type="button"
                onClick={handleResetRefundFilter}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void fetchRefunds({
                  orderCode: refundOrderCodeFilter,
                  page: refundPage,
                })
              }
              disabled={refundLoading}
              className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refundLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </form>

          {refundError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-4 py-3 text-xs text-red-800 dark:text-red-200"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
                <span>{refundError}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void fetchRefunds({
                    orderCode: refundOrderCodeFilter,
                    page: refundPage,
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-100 font-bold shrink-0 transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                  <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3 font-semibold">Order</th>
                    <th className="px-4 py-3 font-semibold">Request Key</th>
                    <th className="px-4 py-3 font-semibold">Gateway / Refund ID</th>
                    <th className="px-4 py-3 font-semibold">Amount</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Reason &amp; Notes</th>
                    <th className="px-4 py-3 font-semibold">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                  {refundLoading && refunds.length === 0 ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr key={idx} className="animate-pulse">
                        <td colSpan={7} className="px-4 py-4">
                          <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                        </td>
                      </tr>
                    ))
                  ) : refunds.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-12 text-center text-slate-500 italic"
                      >
                        No refund records found.
                      </td>
                    </tr>
                  ) : (
                    refunds.map((r) => (
                      <tr
                        key={r.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3.5 align-top font-mono font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                          #{r.orderCode}
                        </td>
                        <td className="px-4 py-3.5 align-top font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {r.requestKey || `#${r.id}`}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <p className="uppercase font-bold text-slate-800 dark:text-slate-300 text-[11px]">
                            {r.gateway}
                          </p>
                          {r.gatewayRefundId && (
                            <p className="font-mono text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                              Refund: {r.gatewayRefundId}
                            </p>
                          )}
                          {r.paymentReference && (
                            <p className="font-mono text-[10px] text-slate-500 mt-0.5">
                              Ref: {r.paymentReference}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatMinorCurrency(r.amount, r.currency)}{" "}
                          <span className="text-[10px] font-normal text-slate-500">
                            {r.currency}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${getOrderStatusBadgeClass(
                              r.status
                            )}`}
                          >
                            {formatOrderStatus(r.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 align-top max-w-xs">
                          <p className="text-slate-700 dark:text-slate-300">
                            {r.reason || <span className="text-slate-400 dark:text-slate-500">—</span>}
                          </p>
                          {r.failureReason && (
                            <p className="mt-1 text-[11px] text-red-700 dark:text-red-300 font-medium">
                              Failure: {r.failureReason}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top text-slate-600 dark:text-slate-400 text-[11px] whitespace-nowrap">
                          {r.createdAt
                            ? new Date(r.createdAt).toLocaleString([], {
                                month: "short",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {(refundTotalPages > 1 || refundPage > 0) && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Page <strong className="text-slate-900 dark:text-slate-200">{refundPage + 1}</strong>{" "}
                  of{" "}
                  <strong className="text-slate-900 dark:text-slate-200">
                    {Math.max(1, refundTotalPages)}
                  </strong>{" "}
                  · {refundTotalElements} total
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={refundLoading || refundPage <= 0}
                    onClick={() => handleRefundPageChange(refundPage - 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={refundLoading || refundPage >= refundTotalPages - 1}
                    onClick={() => handleRefundPageChange(refundPage + 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          SUB-TAB 3: CURRENCY EXCHANGE RATES
      ══════════════════════════════════════════════════════════════════════ */}
      {subTab === "exchange-rates" && <ExchangeRatesSection />}
    </section>
  );
}
