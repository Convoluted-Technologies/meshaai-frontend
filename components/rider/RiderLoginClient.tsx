"use client";

import Image from "next/image";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Phone,
  ShieldCheck,
  X,
} from "lucide-react";
import { resolveErrorMessage } from "@/lib/errorCodes";
import {
  clearClientRiderSession,
  resetRiderSessionGuard,
  sanitizeRiderProfile,
  storeRiderProfile,
} from "@/lib/riderFetch";

const PIN_LENGTH = 4;
const FOUR_DIGIT_PIN_REGEX = /^\d{4}$/;

interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  formatted: string;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Formats an E.164 Nigerian number (`+2348031234567`) into readable groups
 * (`+234 803 123 4567`) for clear outdoor phone confirmation.
 */
function formatDisplayPhone(e164: string): string {
  if (/^\+234\d{10}$/.test(e164)) {
    return `+234 ${e164.slice(4, 7)} ${e164.slice(7, 10)} ${e164.slice(10)}`;
  }
  return e164;
}

/**
 * Accepts Nigerian local inputs (`0803...`, `803...`, `234803...`) or E.164 (`+234...`)
 * and normalizes valid numbers into E.164 format before submitting to the backend.
 */
function normalizeRiderPhone(rawInput: string): NormalizedPhoneResult {
  const cleaned = rawInput.replace(/[\s\-().]/g, "").trim();
  if (!cleaned) {
    return {
      valid: false,
      e164: "",
      formatted: "",
      error: "Enter your registered rider phone number.",
    };
  }

  let candidate = cleaned;

  if (/^0\d{10}$/.test(cleaned)) {
    // Standard 11-digit Nigerian local number, e.g. 08031234567 -> +2348031234567
    candidate = `+234${cleaned.slice(1)}`;
  } else if (/^[789]\d{9}$/.test(cleaned)) {
    // 10-digit Nigerian number without leading 0, e.g. 8031234567 -> +2348031234567
    candidate = `+234${cleaned}`;
  } else if (/^234\d{10}$/.test(cleaned)) {
    // Nigerian number missing leading +
    candidate = `+${cleaned}`;
  }

  if (!/^\+\d{10,15}$/.test(candidate)) {
    return {
      valid: false,
      e164: "",
      formatted: "",
      error: "Enter a valid Nigerian number (e.g. 0803 123 4567 or +234 803 123 4567).",
    };
  }

  return {
    valid: true,
    e164: candidate,
    formatted: formatDisplayPhone(candidate),
  };
}

/**
 * Resolves exact humanized copy for Rider PIN login responses by backend `code`
 * (never regex-matching `detail`), with dedicated Rider copy for `RATE_LIMIT_EXCEEDED`,
 * `INVALID_CREDENTIALS`, `RIDER_PIN_LOCKED`, and `RIDER_INACTIVE`.
 */
function resolvePinLoginError(
  status: number,
  body: unknown
): { message: string; deactivated: boolean } {
  const payload = isRecord(body)
    ? {
        code: typeof body.code === "string" ? body.code : undefined,
        errorCode:
          typeof body.errorCode === "string" ? body.errorCode : undefined,
        detail: typeof body.detail === "string" ? body.detail : undefined,
        message: typeof body.message === "string" ? body.message : undefined,
        title: typeof body.title === "string" ? body.title : undefined,
      }
    : undefined;

  const code = payload?.code || payload?.errorCode;

  if (status === 403 && code === "RIDER_INACTIVE") {
    return {
      message:
        "Your rider account has been deactivated. Contact your kitchen manager.",
      deactivated: true,
    };
  }

  if (code === "RIDER_PIN_LOCKED" || status === 423) {
    return {
      message:
        "Too many incorrect PINs. Ask your kitchen manager to reset your PIN.",
      deactivated: false,
    };
  }

  if (code === "RATE_LIMIT_EXCEEDED" || status === 429) {
    return {
      message:
        "Too many login attempts. Please wait a few minutes and try again.",
      deactivated: false,
    };
  }

  if (code === "INVALID_CREDENTIALS" || status === 401) {
    return {
      message: "Incorrect phone number or PIN.",
      deactivated: false,
    };
  }

  return {
    message: resolveErrorMessage(
      payload,
      "Unable to sign in right now. Check your details and try again."
    ),
    deactivated: false,
  };
}

export function RiderLoginClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isExpired = searchParams.get("expired") === "1";
  const isDeactivated = searchParams.get("deactivated") === "1";

  const [noticeDismissed, setNoticeDismissed] = useState(false);

  // Form state: keep PIN strictly as a string end to end (preserves leading zeros like "0042")
  const [phoneInput, setPhoneInput] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinTouched, setPinTouched] = useState(false);
  const [showPin, setShowPin] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const phonePreview = normalizeRiderPhone(phoneInput);
  const showInlinePhoneError =
    phoneTouched && phoneInput.trim().length > 0 && !phonePreview.valid;
  const isPinValid = FOUR_DIGIT_PIN_REGEX.test(pinInput);
  const showInlinePinError =
    pinTouched && pinInput.length > 0 && !isPinValid;

  // Clear any residual client rider_profile metadata when redirected due to session end or deactivation
  useEffect(() => {
    if (isExpired || isDeactivated) {
      clearClientRiderSession();
    }
  }, [isExpired, isDeactivated]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingRef.current) return;

    setPhoneTouched(true);
    setPinTouched(true);

    const parsedPhone = normalizeRiderPhone(phoneInput);
    if (!parsedPhone.valid) {
      setErrorMessage(parsedPhone.error || "Please enter a valid phone number.");
      return;
    }

    if (!FOUR_DIGIT_PIN_REGEX.test(pinInput)) {
      setErrorMessage("Enter your 4-digit numeric PIN.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setNoticeDismissed(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/rider/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: parsedPhone.e164,
          pin: pinInput,
        }),
      });

      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        const resolved = resolvePinLoginError(res.status, data);
        if (resolved.deactivated) {
          clearClientRiderSession();
        }
        setErrorMessage(resolved.message);
        return;
      }

      const profile =
        isRecord(data) && data.rider ? sanitizeRiderProfile(data.rider) : null;

      resetRiderSessionGuard();
      if (profile) {
        storeRiderProfile(profile);
      }

      router.replace("/rider");
    } catch {
      setErrorMessage(
        "We couldn't reach Meeshaai right now. Check your connection and try again."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col justify-between px-5 pt-8 pb-8">
      <div>
        {/* Brand Header */}
        <div className="flex items-center gap-3">
          <Image
            src="/images/logo.png"
            alt="Meeshaai"
            width={44}
            height={44}
            className="h-11 w-11 rounded-2xl border border-slate-200 object-cover shadow-xs"
            priority
          />
          <div>
            <p className="text-base font-extrabold tracking-tight text-slate-900 leading-tight">
              Meeshaai Rider
            </p>
            <p className="text-xs font-medium text-slate-500">
              Delivery Partner Portal
            </p>
          </div>
        </div>

        {/* Dismissible Account Deactivated Banner (strictly from 403 RIDER_INACTIVE) */}
        {isDeactivated && !noticeDismissed && (
          <div
            role="alert"
            aria-live="assertive"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-red-950"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <div className="flex-1 text-sm leading-snug">
              <p className="font-semibold">Account deactivated</p>
              <p className="mt-0.5 text-xs text-red-800">
                Your rider account has been deactivated. Contact your kitchen
                manager.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              aria-label="Dismiss account deactivated notice"
              className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-red-700 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Dismissible Session Ended Banner (from 401 refresh failure or retry 401) */}
        {!isDeactivated && isExpired && !noticeDismissed && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-amber-950"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
              aria-hidden="true"
            />
            <div className="flex-1 text-sm leading-snug">
              <p className="font-semibold">
                Your session has ended. Please log in again.
              </p>
              <p className="mt-0.5 text-xs text-amber-800">
                Sign in with your phone number and 4-digit PIN to get back on
                the road.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              aria-label="Dismiss session ended notice"
              className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-amber-700 hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Phone + 4-Digit PIN Login Form */}
        <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-5">
          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              Ready to roll?
            </h1>
            <p className="text-sm leading-relaxed text-slate-600">
              Sign in with your registered rider phone number and 4-digit PIN.
            </p>
          </div>

          {/* Phone Number */}
          <div className="space-y-2">
            <label
              htmlFor="rider-phone"
              className="block text-sm font-semibold text-slate-800"
            >
              Phone number
            </label>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-4 flex items-center text-slate-400">
                <Phone className="h-4 w-4" aria-hidden="true" />
              </span>
              <input
                id="rider-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                autoFocus
                placeholder="0803 123 4567"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                onBlur={() => setPhoneTouched(true)}
                disabled={submitting}
                aria-invalid={showInlinePhoneError}
                aria-describedby="rider-phone-helper"
                className="min-h-[52px] w-full rounded-2xl border border-slate-300 bg-white pl-11 pr-16 text-base font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 transition-colors focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/20 disabled:bg-slate-50 disabled:text-slate-500"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3.5 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-500"
              >
                +234
              </span>
            </div>

            <div id="rider-phone-helper" className="min-h-[20px] text-xs">
              {showInlinePhoneError ? (
                <p className="font-medium text-red-600">{phonePreview.error}</p>
              ) : phonePreview.valid ? (
                <p className="text-slate-500">
                  Signing in as{" "}
                  <span className="font-semibold text-slate-800">
                    {phonePreview.formatted}
                  </span>
                </p>
              ) : (
                <p className="text-slate-500">
                  Enter your Nigerian number (e.g. 0803 123 4567 or +234 803 123 4567).
                </p>
              )}
            </div>
          </div>

          {/* 4-Digit Masked Numeric PIN (strict string end-to-end; never type="number") */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="rider-pin"
                className="block text-sm font-semibold text-slate-800"
              >
                4-digit PIN
              </label>
              <span
                className={`font-mono text-xs font-semibold tabular-nums ${
                  isPinValid ? "text-emerald-600" : "text-slate-400"
                }`}
              >
                {pinInput.length}/{PIN_LENGTH}
              </span>
            </div>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-4 flex items-center text-slate-400">
                <KeyRound className="h-4 w-4" aria-hidden="true" />
              </span>
              <input
                id="rider-pin"
                name="pin"
                type={showPin ? "text" : "password"}
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={PIN_LENGTH}
                autoComplete="current-password"
                spellCheck={false}
                placeholder="••••"
                value={pinInput}
                onChange={(e) => {
                  // Keep PIN strictly as a 4-char digit string so leading zeros (e.g. "0042") are preserved
                  const digitsOnly = e.target.value
                    .replace(/\D/g, "")
                    .slice(0, PIN_LENGTH);
                  setPinInput(digitsOnly);
                  if (errorMessage) setErrorMessage(null);
                }}
                onPaste={(e: ClipboardEvent<HTMLInputElement>) => {
                  // Intercept paste before HTML maxLength={4} can clip whitespace/formatting around digits
                  e.preventDefault();
                  const pasted = e.clipboardData.getData("text");
                  const digitsOnly = pasted
                    .replace(/\D/g, "")
                    .slice(0, PIN_LENGTH);
                  if (digitsOnly.length > 0) {
                    setPinInput(digitsOnly);
                    if (errorMessage) setErrorMessage(null);
                  }
                }}
                onBlur={() => setPinTouched(true)}
                disabled={submitting}
                aria-invalid={showInlinePinError}
                aria-describedby="rider-pin-helper"
                className="min-h-[52px] w-full rounded-2xl border border-slate-300 bg-white pl-11 pr-14 font-mono text-lg font-bold tracking-[0.35em] text-slate-900 placeholder:tracking-[0.25em] placeholder:font-normal placeholder:text-slate-400 transition-colors focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/20 disabled:bg-slate-50 disabled:text-slate-500"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                disabled={submitting}
                aria-label={showPin ? "Hide 4-digit PIN" : "Show 4-digit PIN"}
                aria-pressed={showPin}
                className="absolute right-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-red-600/30 disabled:opacity-50"
              >
                {showPin ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            <div id="rider-pin-helper" className="min-h-[20px] text-xs">
              {showInlinePinError ? (
                <p className="font-medium text-red-600">
                  Enter all 4 digits of your rider PIN.
                </p>
              ) : (
                <p className="text-slate-500">
                  Forgot your PIN? Ask your kitchen manager to reset it.
                </p>
              )}
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-800"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <p className="leading-snug">{errorMessage}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 text-base font-bold text-white shadow-sm transition-colors hover:bg-red-700 active:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Signing you in…</span>
              </>
            ) : (
              <>
                <span>Sign In</span>
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </>
            )}
          </button>
        </form>
      </div>

      {/* Reassuring Security Footnote */}
      <div className="mt-10 flex items-center justify-center gap-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <span>Active Meeshaai riders only · Separate from customer accounts</span>
      </div>
    </div>
  );
}
