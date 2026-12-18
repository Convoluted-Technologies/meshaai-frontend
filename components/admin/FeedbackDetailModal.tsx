"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Hash,
  Loader2,
  Mail,
  MessageSquare,
  User,
  X,
} from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type { FeedbackCategory, FeedbackItem } from "@/lib/types";

export interface FeedbackDetailModalProps {
  /** Selected feedback database ID, or `null` when closed. */
  feedbackId: number | null;
  /** Preview row from the list so metadata renders immediately while hydrating. */
  previewItem: FeedbackItem | null;
  onClose: () => void;
}

const CATEGORY_META: Record<
  FeedbackCategory,
  { label: string; badgeClass: string }
> = {
  COMPLAINT: {
    label: "Complaint",
    badgeClass:
      "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/35",
  },
  GENERAL_ENQUIRY: {
    label: "General Enquiry",
    badgeClass:
      "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30",
  },
  SUGGESTION: {
    label: "Suggestion",
    badgeClass:
      "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  },
  COMPLIMENT: {
    label: "Compliment",
    badgeClass:
      "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function extractFeedbackDetail(data: unknown): FeedbackItem | null {
  if (!isRecord(data)) return null;
  if (isRecord(data.feedback) && typeof data.feedback.id === "number") {
    return data.feedback as unknown as FeedbackItem;
  }
  if (typeof data.id === "number" && typeof data.subject === "string") {
    return data as unknown as FeedbackItem;
  }
  return null;
}

async function copyOrderCode(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted clipboard contexts
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export function getFeedbackCategoryMeta(category: string): {
  label: string;
  badgeClass: string;
} {
  if (category in CATEGORY_META) {
    return CATEGORY_META[category as FeedbackCategory];
  }
  return {
    label: category.replace(/_/g, " "),
    badgeClass:
      "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/50 dark:text-slate-300 dark:border-slate-600",
  };
}

/**
 * Builds an RFC 6068 `mailto:` link keeping `@` unencoded between local-part
 * and domain while stripping CR/LF characters from recipient and subject.
 */
function buildFeedbackMailtoHref(
  email: string,
  subject: string
): string | null {
  const cleanEmail = email.replace(/[\r\n]+/g, "").trim();
  const atIndex = cleanEmail.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === cleanEmail.length - 1 || /\s/.test(cleanEmail)) {
    return null;
  }
  const local = cleanEmail.slice(0, atIndex);
  const domain = cleanEmail.slice(atIndex + 1);
  const cleanSubject = subject.replace(/[\r\n]+/g, " ").trim();
  return `mailto:${encodeURIComponent(local)}@${encodeURIComponent(domain)}?subject=${encodeURIComponent(`Re: ${cleanSubject}`)}`;
}

/**
 * Accessible detail modal fetching `GET /api/admin/feedback/[id]` on open,
 * displaying copyable `orderCode` (without switching tabs) and a `mailto:` reply action.
 */
export function FeedbackDetailModal({
  feedbackId,
  previewItem,
  onClose,
}: FeedbackDetailModalProps) {
  if (feedbackId === null) {
    return null;
  }

  return (
    <FeedbackDetailModalContent
      key={feedbackId}
      feedbackId={feedbackId}
      previewItem={previewItem}
      onClose={onClose}
    />
  );
}

function FeedbackDetailModalContent({
  feedbackId,
  previewItem,
  onClose,
}: {
  feedbackId: number;
  previewItem: FeedbackItem | null;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<FeedbackItem | null>(previewItem);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const titleId = useId();

  const loadDetail = useCallback(
    async (externalSignal?: AbortSignal) => {
      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

      setLoading(true);
      setError(null);
      try {
        const res = await adminFetch(
          `/api/admin/feedback/${encodeURIComponent(String(feedbackId))}`,
          { signal: controller.signal }
        );
        const data: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;

        if (!res.ok) {
          const problem = isRecord(data) ? data : null;
          setError(
            resolveErrorMessage(
              problem,
              "Unable to load full feedback details."
            )
          );
          return;
        }

        const loaded = extractFeedbackDetail(data);
        if (loaded) {
          setDetail(loaded);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError("Network error while loading feedback details.");
      } finally {
        externalSignal?.removeEventListener("abort", onExternalAbort);
        if (fetchControllerRef.current === controller) {
          fetchControllerRef.current = null;
        }
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [feedbackId]
  );

  // Fetch authoritative record from GET /api/admin/feedback/[id] when mounted
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void loadDetail(controller.signal);
      }
    });
    return () => {
      controller.abort();
      fetchControllerRef.current?.abort();
    };
  }, [loadDetail]);

  // Move focus into dialog on open and restore previous focus on close
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialogRef.current?.focus();

    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      previousFocus?.focus();
    };
  }, []);

  // Support Escape key dismissal
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleCopyOrderCode(code: string) {
    const ok = await copyOrderCode(code);
    if (!ok) return;
    setCopiedCode(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedCode(false);
    }, 2500);
  }

  const record = detail ?? previewItem;
  const catMeta = record ? getFeedbackCategoryMeta(record.category) : null;
  const createdLabel = record?.createdAt
    ? new Date(record.createdAt).toLocaleString()
    : "—";
  const mailtoHref = record?.email
    ? buildFeedbackMailtoHref(record.email, record.subject || "Customer Feedback")
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-400">
                Feedback #{feedbackId}
              </span>
              {catMeta && (
                <span
                  className={`inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${catMeta.badgeClass}`}
                >
                  {catMeta.label}
                </span>
              )}
              {loading && (
                <Loader2
                  className="w-3.5 h-3.5 animate-spin text-amber-600 dark:text-amber-400"
                  aria-label="Refreshing feedback details"
                />
              )}
            </div>
            <h3
              id={titleId}
              className="font-black text-slate-900 dark:text-white text-base leading-snug break-words"
            >
              {record?.subject || "Customer Feedback"}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback details"
            className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs text-slate-700 dark:text-slate-300 max-h-[75vh] overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 px-3.5 py-2.5 text-red-800 dark:text-red-200"
            >
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="px-2.5 py-1 rounded-lg bg-red-100 hover:bg-red-200 text-red-800 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-100 font-bold shrink-0 transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {record && (
            <>
              {/* Sender & timestamp */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="space-y-1 min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Customer
                  </p>
                  <p className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{record.name || "Customer"}</span>
                  </p>
                  {record.email && (
                    <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                      {record.email}
                    </p>
                  )}
                  {typeof record.customerId === "number" && (
                    <p className="font-mono text-[10px] text-slate-500">
                      Customer ID: #{record.customerId}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Submitted
                  </p>
                  <p className="text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{createdLabel}</span>
                  </p>

                  {record.orderCode && (
                    <div className="pt-0.5 flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-md">
                        <Hash className="w-3 h-3" aria-hidden="true" />
                        <span className="select-all">{record.orderCode}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyOrderCode(record.orderCode!)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 transition-colors"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Message Body */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span>Message</span>
                </p>
                <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                  {record.message}
                </p>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          {mailtoHref && (
            <a
              href={mailtoHref}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors"
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reply via Email</span>
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
