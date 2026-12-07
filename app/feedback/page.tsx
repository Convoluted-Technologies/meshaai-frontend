"use client";

import { useState } from "react";
import {
  MessageCircle,
  AlertTriangle,
  Lightbulb,
  Star,
  Mail,
  Phone,
  Clock,
  CheckCircle2,
  Loader2,
  Send,
  AlertCircle,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import {
  clearCustomerSession,
  getStoredAccessToken,
  getStoredCustomerSession,
  getStoredRefreshToken,
  storeAuthTokens,
} from "@/lib/api/backendClient";
import { resolveErrorMessage } from "@/lib/errorCodes";
import type { RFCViolation } from "@/lib/types";

type FeedbackType = "general" | "complaint" | "suggestion" | "compliment";

interface FeedbackProblemShape {
  code?: string;
  errorCode?: string;
  detail?: string;
  message?: string;
  title?: string;
  violations?: RFCViolation[];
  errors?: Record<string, string[]> | RFCViolation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Formats an RFC 7807 backend validation or rate-limit response cleanly while
 * appending field-level violation hints when present.
 */
function formatFeedbackError(status: number, data: unknown): string {
  const payload: FeedbackProblemShape | null = isRecord(data)
    ? (data as FeedbackProblemShape)
    : null;
  const code = payload?.code || payload?.errorCode;

  if (status === 429 || code === "RATE_LIMIT_EXCEEDED") {
    return "Too many submissions. Please wait a few minutes before trying again.";
  }

  const baseMessage = resolveErrorMessage(
    payload,
    "Failed to submit feedback. Please try again.",
  );

  const violations = Array.isArray(payload?.violations)
    ? payload.violations
    : Array.isArray(payload?.errors)
      ? payload.errors
      : null;

  if (violations && violations.length > 0) {
    const details = violations
      .map((v) => {
        const field = v.field || v.pointer;
        const msg = v.message || v.defaultMessage;
        if (field && msg) return `${field}: ${msg}`;
        return msg || field || "";
      })
      .filter(Boolean);
    if (details.length > 0) {
      return `${baseMessage} (${details.join("; ")})`;
    }
  }

  if (payload && isRecord(payload.errors)) {
    const details = Object.entries(payload.errors)
      .flatMap(([field, msgs]) =>
        Array.isArray(msgs) ? msgs.map((m) => `${field}: ${String(m)}`) : [],
      )
      .filter(Boolean);
    if (details.length > 0) {
      return `${baseMessage} (${details.join("; ")})`;
    }
  }

  return baseMessage;
}

const feedbackTypes: {
  value: FeedbackType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { value: "general", label: "General", icon: MessageCircle },
  { value: "complaint", label: "Complaint", icon: AlertTriangle },
  { value: "suggestion", label: "Suggestion", icon: Lightbulb },
  { value: "compliment", label: "Compliment", icon: Star },
];

const inputCls =
  "w-full rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-900 ring-1 ring-neutral-200 outline-none transition placeholder:text-neutral-400 focus:bg-white focus:ring-2 focus:ring-[#e31b23]/50";

export default function FeedbackPage() {
  const [type, setType] = useState<FeedbackType>("general");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [orderCode, setOrderCode] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess(false);

    if (!name.trim() || !email.trim() || !message.trim() || !subject.trim()) {
      setError("Please fill in all required fields.");
      return;
    }

    setSubmitting(true);
    try {
      const requestBody = JSON.stringify({
        type,
        name,
        email,
        orderCode,
        subject,
        message,
      });

      const sendFeedback = (bearerToken?: string | null) => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (bearerToken) {
          headers["Authorization"] = `Bearer ${bearerToken}`;
        }
        return fetch("/api/feedback", {
          method: "POST",
          headers,
          body: requestBody,
        });
      };

      const initialToken =
        getStoredAccessToken() || getStoredCustomerSession()?.token || null;
      let res = await sendFeedback(initialToken);

      // If a stale customer token triggers 401 on this public endpoint, refresh once or fall back anonymously
      if (res.status === 401 && initialToken) {
        let refreshedToken: string | null = null;
        const refreshToken = getStoredRefreshToken();
        if (refreshToken) {
          try {
            const refreshRes = await fetch("/api/auth/session/refresh", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ refreshToken }),
            });
            if (refreshRes.ok) {
              const refreshData = (await refreshRes.json().catch(() => ({}))) as {
                accessToken?: string;
                refreshToken?: string;
              };
              if (refreshData.accessToken) {
                storeAuthTokens(
                  refreshData.accessToken,
                  refreshData.refreshToken || refreshToken,
                );
                refreshedToken = refreshData.accessToken;
              }
            }
          } catch {
            // Fall through to anonymous submission
          }
        }

        if (refreshedToken) {
          res = await sendFeedback(refreshedToken);
        }
        if (res.status === 401) {
          clearCustomerSession();
          res = await sendFeedback(null);
        }
      }

      const data: unknown = await res.json().catch(() => ({}));

      if (res.ok || res.status === 201) {
        setSuccess(true);
        setName("");
        setEmail("");
        setOrderCode("");
        setSubject("");
        setMessage("");
        setType("general");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        setError(formatFeedbackError(res.status, data));
      }
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const contacts = [
    {
      icon: Mail,
      label: "Email",
      value: "hello.meeshaai@gmail.com",
      href: "mailto:hello.meeshaai@gmail.com",
    },
    {
      icon: Phone,
      label: "Call",
      value: "+234 801 234 5678",
      href: "tel:+2348012345678",
    },
    { icon: Clock, label: "We reply within", value: "24–48 hours" },
  ];

  return (
    <div className="min-h-screen bg-[#fafaf9] text-neutral-900">
      <Navbar />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-8 sm:py-14">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:gap-14">
          {/* Left: intro + contact */}
          <aside className="space-y-8 lg:sticky lg:top-8 lg:self-start">
            <div className="space-y-4">
              <h1 className="text-4xl font-black leading-[1.05] tracking-tight sm:text-5xl">
                Tell us how we're doing.
              </h1>
              <p className="max-w-md text-base leading-relaxed text-neutral-600">
                A question, a complaint, an idea or a kind word. We read every
                message.
              </p>
            </div>

            <ul className="space-y-3">
              {contacts.map(({ icon: Icon, label, value, href }) => {
                const body = (
                  <>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#e31b23]/10 text-[#e31b23]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs text-neutral-500">
                        {label}
                      </span>
                      <span className="block truncate text-sm font-bold">
                        {value}
                      </span>
                    </span>
                  </>
                );
                return (
                  <li key={label}>
                    {href ? (
                      <a
                        href={href}
                        className="flex items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-black/5 transition hover:shadow-md"
                      >
                        {body}
                      </a>
                    ) : (
                      <div className="flex items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-black/5">
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200/70">
              <h3 className="flex items-center gap-2 text-sm font-bold text-amber-900">
                <Lightbulb className="h-4 w-4" /> Before you send
              </h3>
              <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-amber-900/80">
                <li>Be specific so we can help faster</li>
                <li>Add your order code if it's about an order</li>
                <li>Check spam if our reply doesn't arrive</li>
                <li>For urgent issues, call us</li>
              </ul>
            </div>
          </aside>

          {/* Right: form */}
          <div className="space-y-4">
            {success && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200"
              >
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-sm font-bold text-emerald-900">
                    Feedback received
                  </p>
                  <p className="text-sm text-emerald-800/80">
                    Thank you. We'll get back to you within 24–48 hours.
                  </p>
                </div>
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-2xl bg-red-50 p-4 text-sm font-medium text-[#e31b23] ring-1 ring-red-200"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                {error}
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              className="space-y-6 rounded-3xl bg-white p-6 ring-1 ring-black/5 sm:p-8"
            >
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold">
                  What's this about?
                </legend>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {feedbackTypes.map(({ value, label, icon: Icon }) => {
                    const active = type === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setType(value)}
                        className={`flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3.5 text-xs font-semibold ring-1 transition ${
                          active
                            ? "bg-[#e31b23]/5 text-[#e31b23] ring-2 ring-[#e31b23]"
                            : "bg-white text-neutral-600 ring-neutral-200 hover:ring-neutral-300"
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="name" className="text-sm font-semibold">
                    Your name
                  </label>
                  <input
                    id="name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Adaeze Okonkwo"
                    required
                    className={inputCls}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="email" className="text-sm font-semibold">
                    Email
                  </label>
                  <input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="orderCode" className="text-sm font-semibold">
                  Order code{" "}
                  <span className="font-normal text-neutral-400">Optional</span>
                </label>
                <input
                  id="orderCode"
                  type="text"
                  value={orderCode}
                  onChange={(e) => setOrderCode(e.target.value.toUpperCase())}
                  placeholder="MSH-ABC123"
                  className={`${inputCls} font-mono uppercase`}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="subject" className="text-sm font-semibold">
                    Subject
                  </label>
                  <span
                    className={`text-xs tabular-nums ${subject.length >= 140 ? "font-semibold text-amber-600" : "text-neutral-400"}`}
                  >
                    {subject.length}/150
                  </span>
                </div>
                <input
                  id="subject"
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value.slice(0, 150))}
                  placeholder="A short summary"
                  maxLength={150}
                  required
                  className={inputCls}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="message" className="text-sm font-semibold">
                    Message
                  </label>
                  <span className="text-xs tabular-nums text-neutral-400">
                    {message.length}/1000
                  </span>
                </div>
                <textarea
                  id="message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Tell us what's on your mind"
                  required
                  maxLength={1000}
                  rows={6}
                  className={`${inputCls} resize-none`}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#e31b23] text-sm font-bold text-white shadow-lg shadow-[#e31b23]/25 transition hover:bg-[#c9151c] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" /> Sending…
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" /> Send feedback
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
