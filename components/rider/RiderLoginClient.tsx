"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Phone,
  RotateCcw,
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

type LoginStep = "phone" | "otp";

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 60;

const NON_ENUMERATING_RIDER_MESSAGE =
  "We couldn't find an active rider account for that number. Double-check the number or contact your kitchen manager.";

const RIDER_UNAVAILABLE_CODES = new Set([
  "RIDER_NOT_FOUND",
  "RIDER_INACTIVE",
  "RIDER_DEACTIVATED",
  "RIDER_UNAUTHORIZED",
  "FORBIDDEN",
]);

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
      error: "Enter your phone number to get a login code.",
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
 * Resolves a warm, humanized error message for OTP request failures without
 * leaking whether a phone number is unregistered vs. deactivated.
 */
function resolveOtpRequestError(status: number, body: unknown): string {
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
  if (status === 403 || status === 404 || (code && RIDER_UNAVAILABLE_CODES.has(code))) {
    return NON_ENUMERATING_RIDER_MESSAGE;
  }

  return resolveErrorMessage(
    payload,
    "We couldn't send your login code right now. Please try again in a moment."
  );
}

/**
 * Resolves a warm, humanized error message for OTP verification failures.
 */
function resolveOtpVerifyError(status: number, body: unknown): string {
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
  if (status === 403 || (code && RIDER_UNAVAILABLE_CODES.has(code))) {
    return NON_ENUMERATING_RIDER_MESSAGE;
  }

  return resolveErrorMessage(
    payload,
    "That code didn't work or has expired. Check the SMS and try again."
  );
}

export function RiderLoginClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isExpired = searchParams.get("expired") === "1";

  const [expiredDismissed, setExpiredDismissed] = useState(false);
  const [step, setStep] = useState<LoginStep>("phone");

  // Step 1: Phone state
  const [phoneInput, setPhoneInput] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [requestingOtp, setRequestingOtp] = useState(false);
  const requestingRef = useRef(false);

  // Step 2: 6-digit OTP state
  const [otpDigits, setOtpDigits] = useState<string[]>(() =>
    Array.from({ length: OTP_LENGTH }, () => "")
  );
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const verifyingRef = useRef(false);
  const lastSubmittedCodeRef = useRef<string | null>(null);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [otpExpiresMinutes, setOtpExpiresMinutes] = useState<number | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  // Shared inline error feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const phonePreview = normalizeRiderPhone(phoneInput);
  const showInlinePhoneError =
    phoneTouched && phoneInput.trim().length > 0 && !phonePreview.valid;

  // Clear any residual client rider_profile metadata when redirected here with ?expired=1
  useEffect(() => {
    if (isExpired) {
      clearClientRiderSession();
    }
  }, [isExpired]);

  // Countdown timer for "Resend code"
  useEffect(() => {
    if (step !== "otp" || resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, resendSeconds]);

  // Focus first OTP box cleanly when entering Step 2
  useEffect(() => {
    if (step !== "otp") return;
    const raf = window.requestAnimationFrame(() => {
      otpInputRefs.current[0]?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [step]);

  const submitVerify = useCallback(
    async (code: string) => {
      if (verifyingRef.current) return;
      if (!/^\d{6}$/.test(code)) {
        setErrorMessage("Please enter all 6 digits from your SMS.");
        return;
      }

      verifyingRef.current = true;
      lastSubmittedCodeRef.current = code;
      setVerifyingOtp(true);
      setErrorMessage(null);
      setResendNotice(null);

      try {
        const res = await fetch("/api/rider/auth/otp/verify", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: normalizedPhone,
            code,
          }),
        });

        const data: unknown = await res.json().catch(() => ({}));

        if (!res.ok) {
          setErrorMessage(resolveOtpVerifyError(res.status, data));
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
        verifyingRef.current = false;
        setVerifyingOtp(false);
      }
    },
    [normalizedPhone, router]
  );

  async function handleRequestOtp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (requestingRef.current) return;

    setPhoneTouched(true);
    const parsed = normalizeRiderPhone(phoneInput);
    if (!parsed.valid) {
      setErrorMessage(parsed.error || "Please enter a valid phone number.");
      return;
    }

    requestingRef.current = true;
    setRequestingOtp(true);
    setErrorMessage(null);
    setResendNotice(null);

    try {
      const res = await fetch("/api/rider/auth/otp/request", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: parsed.e164 }),
      });

      const data: unknown = await res.json().catch(() => ({}));

      if (!res.ok) {
        setErrorMessage(resolveOtpRequestError(res.status, data));
        return;
      }

      const returnedPhone =
        isRecord(data) && typeof data.phone === "string" && data.phone.trim()
          ? data.phone.trim()
          : parsed.e164;

      const expiresSeconds =
        isRecord(data) &&
        typeof data.expiresInSeconds === "number" &&
        Number.isFinite(data.expiresInSeconds) &&
        data.expiresInSeconds > 0
          ? data.expiresInSeconds
          : null;

      setNormalizedPhone(returnedPhone);
      setOtpExpiresMinutes(
        expiresSeconds ? Math.max(1, Math.round(expiresSeconds / 60)) : null
      );
      setOtpDigits(Array.from({ length: OTP_LENGTH }, () => ""));
      lastSubmittedCodeRef.current = null;
      setResendSeconds(RESEND_COOLDOWN_SECONDS);
      setStep("otp");
    } catch {
      setErrorMessage(
        "We couldn't reach Meeshaai right now. Check your connection and try again."
      );
    } finally {
      requestingRef.current = false;
      setRequestingOtp(false);
    }
  }

  async function handleResendOtp() {
    if (resendSeconds > 0 || resendingOtp || requestingRef.current || !normalizedPhone) {
      return;
    }

    requestingRef.current = true;
    setResendingOtp(true);
    setErrorMessage(null);
    setResendNotice(null);

    try {
      const res = await fetch("/api/rider/auth/otp/request", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalizedPhone }),
      });

      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(resolveOtpRequestError(res.status, data));
        return;
      }

      setOtpDigits(Array.from({ length: OTP_LENGTH }, () => ""));
      lastSubmittedCodeRef.current = null;
      setResendSeconds(RESEND_COOLDOWN_SECONDS);
      setResendNotice(`Sent a fresh code to ${formatDisplayPhone(normalizedPhone)}.`);
      otpInputRefs.current[0]?.focus();
    } catch {
      setErrorMessage(
        "Couldn't resend the code right now. Check your signal and try again."
      );
    } finally {
      requestingRef.current = false;
      setResendingOtp(false);
    }
  }

  function applyDigitsAt(startIndex: number, rawDigits: string) {
    const digitsOnly = rawDigits.replace(/\D/g, "");
    if (!digitsOnly) return;

    const next = [...otpDigits];
    let cursor = startIndex;
    for (let i = 0; i < digitsOnly.length && cursor < OTP_LENGTH; i += 1) {
      next[cursor] = digitsOnly[i];
      cursor += 1;
    }

    setOtpDigits(next);
    setErrorMessage(null);
    lastSubmittedCodeRef.current = null;

    const joined = next.join("");
    if (joined.length === OTP_LENGTH && next.every((d) => /^\d$/.test(d))) {
      otpInputRefs.current[OTP_LENGTH - 1]?.focus();
      void submitVerify(joined);
    } else {
      const focusIdx = Math.min(cursor, OTP_LENGTH - 1);
      otpInputRefs.current[focusIdx]?.focus();
    }
  }

  function handleOtpChange(index: number, rawValue: string) {
    if (verifyingOtp) return;

    const digitsOnly = rawValue.replace(/\D/g, "");

    // User cleared the current box
    if (!digitsOnly) {
      const next = [...otpDigits];
      next[index] = "";
      setOtpDigits(next);
      setErrorMessage(null);
      lastSubmittedCodeRef.current = null;
      return;
    }

    // Mobile keyboards often place the caret after an existing digit instead of selecting it;
    // when that produces `<existingDigit><newDigit>`, overwrite the current box with `<newDigit>`.
    const existingDigit = otpDigits[index];
    if (
      existingDigit &&
      digitsOnly.length === 2 &&
      digitsOnly.startsWith(existingDigit)
    ) {
      applyDigitsAt(index, digitsOnly[1]);
      return;
    }

    // Multi-digit input (iOS/Android SMS autofill or pasted into box)
    if (digitsOnly.length > 1) {
      const start = digitsOnly.length >= OTP_LENGTH ? 0 : index;
      applyDigitsAt(start, digitsOnly.slice(0, OTP_LENGTH));
      return;
    }

    applyDigitsAt(index, digitsOnly);
  }

  function handleOtpKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (verifyingOtp) return;

    if (e.key === "Backspace") {
      e.preventDefault();
      const next = [...otpDigits];
      if (next[index]) {
        next[index] = "";
        setOtpDigits(next);
        setErrorMessage(null);
        lastSubmittedCodeRef.current = null;
      } else if (index > 0) {
        next[index - 1] = "";
        setOtpDigits(next);
        setErrorMessage(null);
        lastSubmittedCodeRef.current = null;
        otpInputRefs.current[index - 1]?.focus();
      }
      return;
    }

    if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
      return;
    }

    if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      e.preventDefault();
      otpInputRefs.current[index + 1]?.focus();
    }
  }

  function handleOtpPaste(index: number, e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    if (verifyingOtp) return;
    const pasted = e.clipboardData.getData("text");
    const digitsOnly = pasted.replace(/\D/g, "");
    if (!digitsOnly) return;

    const start = digitsOnly.length >= OTP_LENGTH ? 0 : index;
    applyDigitsAt(start, digitsOnly.slice(0, OTP_LENGTH));
  }

  function handleOtpFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const joined = otpDigits.join("");
    if (joined.length === OTP_LENGTH) {
      void submitVerify(joined);
    } else {
      setErrorMessage("Please enter all 6 digits from your SMS.");
    }
  }

  function handleUseDifferentNumber() {
    if (verifyingOtp) return;
    setStep("phone");
    setErrorMessage(null);
    setResendNotice(null);
    setOtpDigits(Array.from({ length: OTP_LENGTH }, () => ""));
    lastSubmittedCodeRef.current = null;
  }

  const joinedOtp = otpDigits.join("");
  const isOtpComplete = joinedOtp.length === OTP_LENGTH;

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

        {/* Dismissible Session Expired Banner */}
        {isExpired && !expiredDismissed && (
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
              <p className="font-semibold">Session ended — please sign in again</p>
              <p className="mt-0.5 text-xs text-amber-800">
                Your session ended — sign in again to get back on the road.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExpiredDismissed(true)}
              aria-label="Dismiss session ended notice"
              className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-amber-700 hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Step 1: Phone Number */}
        {step === "phone" ? (
          <form onSubmit={handleRequestOtp} noValidate className="mt-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
                Ready to roll?
              </h1>
              <p className="text-sm leading-relaxed text-slate-600">
                Enter your registered rider phone number and we&apos;ll text you a
                6-digit login code.
              </p>
            </div>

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
                  disabled={requestingOtp}
                  aria-invalid={showInlinePhoneError || Boolean(errorMessage)}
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
                    We&apos;ll send your code to{" "}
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
              disabled={requestingOtp}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 text-base font-bold text-white shadow-sm transition-colors hover:bg-red-700 active:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {requestingOtp ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>Sending code…</span>
                </>
              ) : (
                <>
                  <span>Send Login Code</span>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </>
              )}
            </button>
          </form>
        ) : (
          /* Step 2: 6-Digit OTP Verification */
          <form onSubmit={handleOtpFormSubmit} noValidate className="mt-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
                Check your texts
              </h1>
              <p className="text-sm leading-relaxed text-slate-600">
                Enter the 6-digit code we texted to{" "}
                <span className="font-bold text-slate-900">
                  {formatDisplayPhone(normalizedPhone)}
                </span>
                .
                {otpExpiresMinutes
                  ? ` It stays valid for ${otpExpiresMinutes} ${
                      otpExpiresMinutes === 1 ? "minute" : "minutes"
                    }.`
                  : ""}
              </p>
            </div>

            {resendNotice && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                <span>{resendNotice}</span>
              </div>
            )}

            <div>
              <fieldset>
                <legend className="sr-only">6-digit verification code</legend>
                <div className="grid grid-cols-6 gap-2.5">
                  {otpDigits.map((digit, index) => (
                    <input
                      key={index}
                      ref={(el) => {
                        otpInputRefs.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete={index === 0 ? "one-time-code" : "off"}
                      maxLength={OTP_LENGTH}
                      aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
                      value={digit}
                      disabled={verifyingOtp}
                      onChange={(e) => handleOtpChange(index, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(index, e)}
                      onPaste={(e) => handleOtpPaste(index, e)}
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-h-[56px] w-full rounded-2xl border border-slate-300 bg-white text-center text-xl font-extrabold tabular-nums text-slate-900 transition-colors focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/20 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  ))}
                </div>
              </fieldset>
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
              disabled={!isOtpComplete || verifyingOtp}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 text-base font-bold text-white shadow-sm transition-colors hover:bg-red-700 active:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {verifyingOtp ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>Signing you in…</span>
                </>
              ) : (
                <span>Verify &amp; Sign In</span>
              )}
            </button>

            {/* Resend + Switch Number Actions */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resendSeconds > 0 || resendingOtp || verifyingOtp}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:cursor-not-allowed disabled:text-slate-400"
              >
                {resendingOtp ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Sending a fresh code…</span>
                  </>
                ) : resendSeconds > 0 ? (
                  <span>Resend code in {resendSeconds}s</span>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Resend code</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleUseDifferentNumber}
                disabled={verifyingOtp}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Use a different number</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Reassuring Security Footnote */}
      <div className="mt-10 flex items-center justify-center gap-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <span>Active Meeshaai riders only · Separate from customer accounts</span>
      </div>
    </div>
  );
}
