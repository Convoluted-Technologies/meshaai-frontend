"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Phone,
  ShieldCheck,
} from "lucide-react";

export interface RiderPinRevealModalProps {
  /** Whether the one-time PIN was generated during rider onboarding or via Reset PIN. */
  mode: "onboard" | "reset";
  riderName: string;
  riderPhone: string;
  /** Exact 4-digit PIN string (preserves leading zeros like "0042"). */
  generatedPin: string;
  onDone: () => void;
}

/**
 * Copies `text` to the clipboard using the Async Clipboard API with a hidden
 * textarea fallback for non-HTTPS local preview environments.
 */
async function copyExactString(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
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
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Non-dismissible one-time Rider PIN confirmation modal shared across both
 * rider onboarding (`POST /api/admin/riders`) and PIN resets
 * (`POST /api/admin/riders/{id}/reset-pin`) on `/ops` and `/mshsuper`.
 *
 * Intentionally blocks backdrop clicks and `Escape` dismissal so operators cannot
 * accidentally close the modal before copying or handing off the one-time PIN.
 */
export function RiderPinRevealModal({
  mode,
  riderName,
  riderPhone,
  generatedPin,
  onDone,
}: RiderPinRevealModalProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Move focus into the alertdialog on mount and restore prior focus on unmount
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialogRef.current?.focus();

    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      previouslyFocused?.focus();
    };
  }, []);

  // Intercept Escape so parent listeners or accidental keypresses cannot dismiss the one-time PIN
  useEffect(() => {
    function blockEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("keydown", blockEscape, true);
    return () => window.removeEventListener("keydown", blockEscape, true);
  }, []);

  async function handleCopyPin() {
    setCopyFailed(false);
    const ok = await copyExactString(generatedPin);
    if (!ok) {
      setCopyFailed(true);
      return;
    }

    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 3000);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="rider-pin-reveal-title"
        aria-describedby="rider-pin-reveal-notice"
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 shadow-2xl overflow-hidden outline-none"
      >
        {/* Header (deliberately no close X button) */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-500/5">
          <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3
              id="rider-pin-reveal-title"
              className="font-black text-slate-900 dark:text-white text-base leading-tight"
            >
              {mode === "reset"
                ? "New Rider PIN Generated"
                : "Rider Onboarded — One-Time PIN"}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              One-time credential handoff
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Rider Identity */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-1">
            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{riderName}</p>
            {riderPhone && (
              <p className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-700 dark:text-amber-400">
                <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{riderPhone}</span>
              </p>
            )}
          </div>

          {/* Prominent 4-digit PIN display + one-click exact string copy */}
          <div className="rounded-2xl bg-amber-50/80 dark:bg-slate-950 border-2 border-amber-300 dark:border-amber-500/35 px-5 py-5 text-center space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-900/80 dark:text-slate-400">
              4-Digit Login PIN
            </p>
            <p
              data-testid="rider-generated-pin"
              className="font-mono text-4xl font-black tracking-[0.35em] text-slate-950 dark:text-amber-300 select-all pl-[0.35em]"
            >
              {generatedPin}
            </p>

            <div className="pt-1 flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyPin()}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  copied
                    ? "bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35"
                    : "bg-white hover:bg-slate-100 text-slate-800 border-slate-300 shadow-xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 dark:border-slate-700"
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>PIN Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy PIN</span>
                  </>
                )}
              </button>

              {copyFailed && (
                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  Clipboard access was blocked — select and copy the PIN above manually.
                </p>
              )}
            </div>
          </div>

          {/* Mandatory one-time warning */}
          <div
            id="rider-pin-reveal-notice"
            className="flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
          >
            <AlertTriangle
              className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              Share this 4-digit PIN with the rider now — it will not be shown
              again.
            </span>
          </div>

          {/* Reset-specific session revocation & lockout unlock notice */}
          {mode === "reset" && (
            <div className="flex items-start gap-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <ShieldCheck
                className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                Prior rider sessions have been signed out and any PIN lockout has
                been cleared.
              </span>
            </div>
          )}

          {/* Explicit acknowledgement action */}
          <div className="pt-1">
            <button
              type="button"
              onClick={onDone}
              className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-black shadow-lg shadow-amber-500/20 transition-colors"
            >
              I&apos;ve shared this PIN — Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
