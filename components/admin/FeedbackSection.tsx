"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Eye,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type {
  FeedbackCategory,
  FeedbackItem,
  FeedbackPageResponse,
} from "@/lib/types";
import {
  FeedbackDetailModal,
  getFeedbackCategoryMeta,
} from "@/components/admin/FeedbackDetailModal";

export type FeedbackCategoryFilter = "ALL" | FeedbackCategory;
export type FeedbackSortOption =
  | "createdAt,desc"
  | "createdAt,asc"
  | "category,asc"
  | "category,desc";

export interface FeedbackSectionProps {
  /** Initial page-0 latest items fetched when `/mshsuper` boots (or refreshes). */
  initialItems: FeedbackItem[];
  initialTotalElements: number;
  initialTotalPages: number;
  initialError: string | null;
  /** Epoch ms watermark from before opening the Feedback tab (highlights "New" rows). */
  previousSeenAtMs: number | null;
  /** True while the parent's initial/refresh summary fetch is in flight. */
  parentLoading: boolean;
  /** Updates `lastSeenAt` in `localStorage` and clears nav badge / banner. */
  onMarkAllSeen: (newestIso?: string | null) => void;
  /** Syncs parent summary snapshot when the unfiltered first page refreshes. */
  onLatestSync: (payload: {
    items: FeedbackItem[];
    totalElements: number;
    totalPages: number;
  }) => void;
}

const CATEGORY_FILTERS: ReadonlyArray<{
  id: FeedbackCategoryFilter;
  label: string;
}> = [
  { id: "ALL", label: "All" },
  { id: "COMPLAINT", label: "Complaints" },
  { id: "GENERAL_ENQUIRY", label: "General" },
  { id: "SUGGESTION", label: "Suggestions" },
  { id: "COMPLIMENT", label: "Compliments" },
] as const;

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
 * Converts a local `YYYY-MM-DD` date input value to start-of-day or end-of-day
 * ISO-8601 UTC bounds expected by `GET /api/v1/admin/feedback`.
 */
function toIsoBound(dateValue: string, bound: "start" | "end"): string | null {
  const local =
    bound === "start"
      ? new Date(`${dateValue}T00:00:00`)
      : new Date(`${dateValue}T23:59:59.999`);
  return Number.isFinite(local.getTime()) ? local.toISOString() : null;
}

/**
 * Super Admin Customer Feedback Inbox for `/mshsuper` (`GET /api/admin/feedback`
 * and `GET /api/admin/feedback/[id]`) with category/date filters, sorting,
 * pagination, manual Refresh (no background polling), and unseen indicators.
 */
export function FeedbackSection({
  initialItems,
  initialTotalElements,
  initialTotalPages,
  initialError,
  previousSeenAtMs,
  parentLoading,
  onMarkAllSeen,
  onLatestSync,
}: FeedbackSectionProps) {
  const [categoryFilter, setCategoryFilter] =
    useState<FeedbackCategoryFilter>("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<FeedbackSortOption>("createdAt,desc");
  const [page, setPage] = useState(0);

  const [hasCustomQuery, setHasCustomQuery] = useState(false);
  const [localItems, setLocalItems] = useState<FeedbackItem[]>([]);
  const [localTotalElements, setLocalTotalElements] = useState(0);
  const [localTotalPages, setLocalTotalPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedItem, setSelectedItem] = useState<FeedbackItem | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  const displayedItems = hasCustomQuery ? localItems : initialItems;
  const displayedTotalElements = hasCustomQuery
    ? localTotalElements
    : initialTotalElements;
  const displayedTotalPages = hasCustomQuery
    ? localTotalPages
    : initialTotalPages;
  const displayedError = hasCustomQuery ? error : error ?? initialError;
  const isBusy = loading || (!hasCustomQuery && parentLoading);

  const loadPage = useCallback(
    async (params: {
      nextCategory: FeedbackCategoryFilter;
      nextFrom: string;
      nextTo: string;
      nextSort: FeedbackSortOption;
      nextPage: number;
    }) => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      const seq = ++requestSeqRef.current;

      if (params.nextFrom && params.nextTo && params.nextFrom > params.nextTo) {
        setHasCustomQuery(true);
        setLoading(false);
        setError("Start date cannot be later than end date.");
        return;
      }

      const fromIso = params.nextFrom
        ? toIsoBound(params.nextFrom, "start")
        : null;
      const toIso = params.nextTo ? toIsoBound(params.nextTo, "end") : null;
      if ((params.nextFrom && !fromIso) || (params.nextTo && !toIso)) {
        setHasCustomQuery(true);
        setLoading(false);
        setError("Please select valid start and end dates.");
        return;
      }

      const controller = new AbortController();
      controllerRef.current = controller;

      setHasCustomQuery(true);
      setLoading(true);
      setError(null);

      try {
        const qs = new URLSearchParams();
        qs.set("page", String(params.nextPage));
        qs.set("size", String(PAGE_SIZE));
        qs.set("sort", params.nextSort);
        if (params.nextCategory !== "ALL") {
          qs.set("category", params.nextCategory);
        }
        if (fromIso) {
          qs.set("from", fromIso);
        }
        if (toIso) {
          qs.set("to", toIso);
        }

        const res = await adminFetch(`/api/admin/feedback?${qs.toString()}`, {
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted || requestSeqRef.current !== seq) return;

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setError(
            resolveErrorMessage(
              problem,
              "Unable to load customer feedback right now."
            )
          );
          return;
        }

        const payload = isRecord(data)
          ? (data as Partial<FeedbackPageResponse>)
          : {};
        const nextItems = Array.isArray(payload.items) ? payload.items : [];
        const nextTotalElements =
          typeof payload.totalElements === "number"
            ? payload.totalElements
            : nextItems.length;
        const nextTotalPages =
          typeof payload.totalPages === "number"
            ? payload.totalPages
            : nextItems.length > 0
              ? 1
              : 0;

        setLocalItems(nextItems);
        setLocalTotalElements(nextTotalElements);
        setLocalTotalPages(nextTotalPages);

        // Keep top-level `/mshsuper` latest cache synchronized when viewing default page 0
        const isDefaultFeed =
          params.nextCategory === "ALL" &&
          !params.nextFrom &&
          !params.nextTo &&
          params.nextSort === "createdAt,desc" &&
          params.nextPage === 0;

        if (isDefaultFeed) {
          onLatestSync({
            items: nextItems,
            totalElements: nextTotalElements,
            totalPages: nextTotalPages,
          });
        }
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          isAbortError(err) ||
          requestSeqRef.current !== seq
        ) {
          return;
        }
        setError("Network error while loading customer feedback.");
      } finally {
        if (requestSeqRef.current === seq) {
          controllerRef.current = null;
          setLoading(false);
        }
      }
    },
    [onLatestSync]
  );

  function handleCategoryChange(nextCategory: FeedbackCategoryFilter) {
    setCategoryFilter(nextCategory);
    setPage(0);
    void loadPage({
      nextCategory,
      nextFrom: fromDate,
      nextTo: toDate,
      nextSort: sortBy,
      nextPage: 0,
    });
  }

  function handleFromDateChange(value: string) {
    setFromDate(value);
    setPage(0);
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: value,
      nextTo: toDate,
      nextSort: sortBy,
      nextPage: 0,
    });
  }

  function handleToDateChange(value: string) {
    setToDate(value);
    setPage(0);
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: fromDate,
      nextTo: value,
      nextSort: sortBy,
      nextPage: 0,
    });
  }

  function handleSortChange(nextSort: FeedbackSortOption) {
    setSortBy(nextSort);
    setPage(0);
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: fromDate,
      nextTo: toDate,
      nextSort,
      nextPage: 0,
    });
  }

  function handlePageChange(nextPage: number) {
    setPage(nextPage);
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: fromDate,
      nextTo: toDate,
      nextSort: sortBy,
      nextPage,
    });
  }

  function handleManualRefresh() {
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: fromDate,
      nextTo: toDate,
      nextSort: sortBy,
      nextPage: page,
    });
  }

  function handleClearDates() {
    setFromDate("");
    setToDate("");
    setPage(0);
    void loadPage({
      nextCategory: categoryFilter,
      nextFrom: "",
      nextTo: "",
      nextSort: sortBy,
      nextPage: 0,
    });
  }

  function isRowNew(item: FeedbackItem): boolean {
    if (previousSeenAtMs === null) return true;
    const createdMs = Date.parse(item.createdAt);
    return Number.isFinite(createdMs) && createdMs > previousSeenAtMs;
  }

  const newestDisplayedIso = displayedItems.reduce<string | null>((best, item) => {
    const ms = Date.parse(item.createdAt);
    if (!Number.isFinite(ms)) return best;
    if (!best) return item.createdAt;
    return ms > Date.parse(best) ? item.createdAt : best;
  }, null);

  return (
    <section className="space-y-5" aria-label="Customer feedback inbox">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
            <MessageSquare className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>Customer Feedback</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {displayedTotalElements} total submission
            {displayedTotalElements !== 1 ? "s" : ""} · complaints, enquiries,
            suggestions, and compliments
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => onMarkAllSeen(newestDisplayedIso)}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 hover:text-slate-900 dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Mark all seen</span>
          </button>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filters & Sort Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div
          role="group"
          aria-label="Filter feedback by category"
          className="flex flex-wrap gap-1.5"
        >
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={categoryFilter === cat.id}
              onClick={() => handleCategoryChange(cat.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                categoryFilter === cat.id
                  ? "bg-amber-500 text-slate-950 border-amber-500"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:border-slate-600 dark:hover:text-slate-200"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:ml-auto text-xs">
          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="text-[11px] font-semibold">From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => handleFromDateChange(e.target.value)}
              className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
            />
          </label>

          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="text-[11px] font-semibold">To</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => handleToDateChange(e.target.value)}
              className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
            />
          </label>

          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={handleClearDates}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700 text-[11px] font-semibold transition-colors"
            >
              Clear dates
            </button>
          )}

          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="sr-only">Sort feedback</span>
            <select
              value={sortBy}
              onChange={(e) =>
                handleSortChange(e.target.value as FeedbackSortOption)
              }
              aria-label="Sort feedback"
              className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 focus:border-amber-500 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
            >
              <option value="createdAt,desc">Newest first</option>
              <option value="createdAt,asc">Oldest first</option>
              <option value="category,asc">Category (A–Z)</option>
              <option value="category,desc">Category (Z–A)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Error Alert */}
      {displayedError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-4 py-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
            <span>{displayedError}</span>
          </div>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-100 font-bold shrink-0 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* Feedback Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
              <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Subject & Message</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Order Code</th>
                <th className="px-4 py-3 font-semibold">Submitted</th>
                <th className="px-4 py-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {isBusy && displayedItems.length === 0 ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={6} className="px-4 py-4">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : displayedItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-12 text-center text-slate-500 italic"
                  >
                    {displayedError
                      ? "Unable to load feedback. Click Retry above."
                      : "No feedback submissions match the current filters."}
                  </td>
                </tr>
              ) : (
                displayedItems.map((item) => {
                  const catMeta = getFeedbackCategoryMeta(item.category);
                  const rowIsNew = isRowNew(item);
                  const isComplaint = item.category === "COMPLAINT";

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        isComplaint ? "bg-red-50/50 dark:bg-red-500/[0.03]" : ""
                      }`}
                    >
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${catMeta.badgeClass}`}
                          >
                            {catMeta.label}
                          </span>
                          {rowIsNew && (
                            <span className="inline-flex items-center text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                              New
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top max-w-md">
                        <button
                          type="button"
                          onClick={() => setSelectedItem(item)}
                          className="text-left group focus:outline-none focus:underline"
                        >
                          <p className="font-bold text-slate-900 dark:text-white group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors line-clamp-1">
                            {item.subject}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 mt-0.5">
                            {item.message}
                          </p>
                        </button>
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">{item.name}</p>
                        <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {item.email}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap font-mono text-[11px]">
                        {item.orderCode ? (
                          <span className="text-amber-700 dark:text-amber-300 font-bold">
                            {item.orderCode}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap text-slate-600 dark:text-slate-400">
                        {item.createdAt
                          ? new Date(item.createdAt).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedItem(item)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {(displayedTotalPages > 1 || page > 0) && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
            <span>
              Page <strong className="text-slate-900 dark:text-slate-200">{page + 1}</strong> of{" "}
              <strong className="text-slate-900 dark:text-slate-200">
                {Math.max(1, displayedTotalPages)}
              </strong>{" "}
              · {displayedTotalElements} total
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy || page <= 0}
                onClick={() => handlePageChange(page - 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={isBusy || page >= displayedTotalPages - 1}
                onClick={() => handlePageChange(page + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Feedback Detail Modal */}
      <FeedbackDetailModal
        feedbackId={selectedItem ? selectedItem.id : null}
        previewItem={selectedItem}
        onClose={() => setSelectedItem(null)}
      />
    </section>
  );
}
