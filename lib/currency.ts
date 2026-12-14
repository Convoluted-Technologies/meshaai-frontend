/**
 * lib/currency.ts
 * Shared minor-unit currency formatting and major-unit input parsing helpers
 * for multi-currency checkouts, payment return displays, and admin refunds.
 */

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  CAD: 'CA$',
  GHS: 'GH₵',
  KES: 'KSh ',
};

const VALID_MAJOR_DECIMAL_REGEX = /^\d+(?:\.\d{1,2})?$/;

/**
 * Normalizes a currency code to uppercase 3-letter format, defaulting to `NGN`.
 */
export function normalizeCurrencyCode(currency?: string | null): string {
  const cleaned = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return cleaned || 'NGN';
}

/**
 * Formats integer minor units (kobo, cents, pence, pesewas) into a human-readable string.
 */
export function formatMinorCurrency(
  amountMinor: number | null | undefined,
  currency?: string | null
): string {
  const code = normalizeCurrencyCode(currency);
  const symbol = CURRENCY_SYMBOLS[code] ?? `${code} `;
  const minor = typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0;
  const major = minor / 100;
  const isWhole = minor % 100 === 0;

  if (code === 'NGN' && isWhole) {
    return `${symbol}${major.toLocaleString()}`;
  }

  return `${symbol}${major.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface MajorToMinorResult {
  valid: boolean;
  /** Undefined when input is blank (signals full remaining balance refund). */
  amountMinor?: number;
  error?: string;
}

/**
 * Converts a major-unit string (e.g. `"1500"` NGN or `"12.50"` GBP) into exact
 * integer minor units without binary floating-point rounding drift.
 * Blank strings return `{ valid: true, amountMinor: undefined }`.
 */
export function parseMajorToMinor(rawInput: string): MajorToMinorResult {
  const cleaned = rawInput.replace(/,/g, '').trim();
  if (!cleaned) {
    return { valid: true, amountMinor: undefined };
  }

  if (!VALID_MAJOR_DECIMAL_REGEX.test(cleaned)) {
    return {
      valid: false,
      error: 'Enter a valid non-negative amount with at most 2 decimal places (e.g. 1500 or 12.50).',
    };
  }

  const [wholePart, fracPart = ''] = cleaned.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const amountMinor = Number(wholePart) * 100 + Number(paddedFrac);

  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return {
      valid: false,
      error: 'Partial refund amount must be greater than zero, or leave blank for a full refund.',
    };
  }

  return { valid: true, amountMinor };
}
