/**
 * lib/errorCodes.ts
 * Contract section 7.4: Comprehensive Error Code → Toast Message mapping.
 *
 * RULE (contract section 1.4): All UI/toast logic MUST branch on the `code`
 * property (stable, machine-readable), never by regex-matching `detail` strings.
 *
 * Usage:
 *   const msg = getErrorMessage(data.code);
 *   // msg is undefined if code is unknown → show a generic fallback toast
 */

const ERROR_MESSAGES: Record<string, string> = {
  // Auth
  INVALID_PHONE_NUMBER:     'Please enter a valid phone number including country code.',
  INVALID_OTP:              'Incorrect verification code. Please check and try again.',
  OTP_EXPIRED:              'Verification code has expired. Please request a new code.',
  OTP_LOCKED:               'Too many failed attempts. Your account is temporarily locked for 15 minutes.',
  RATE_LIMIT_EXCEEDED:      'Too many requests. Please wait a moment before trying again.',
  CUSTOMER_BLOCKED:         'Your account has been restricted. Please contact Meeshaai customer support.',
  EMAIL_ALREADY_EXISTS:      'An account with this email already exists. Please use another email or log in.',
  CUSTOMER_ALREADY_REGISTERED: 'This phone number already has an account. Please log in instead.',
  SMS_DELIVERY_FAILED:      'Unable to send SMS at this moment. Please try again in 1 minute.',

  // Delivery / zone
  OUT_OF_ZONE:              'Delivery is not currently available at this location.',
  KITCHEN_PAUSED:           'The kitchen serving your area is temporarily paused. Please check back shortly.',
  ORDERING_PAUSED:          'Ordering is temporarily closed for maintenance. Please check back soon.',

  // Catalog / order
  QUOTE_EXPIRED:            'Your pricing quote has expired (15-min limit). We\'ve refreshed your cart.',
  PRESET_NOT_FOUND:         'One or more items in your cart is currently sold out or unavailable.',
  PRESET_UNAVAILABLE:       'One or more items in your cart is currently sold out or unavailable.',
  INVALID_MODIFIERS:        'Invalid modifier options selected for this meal item.',
  INVALID_OPTION_SELECTION: 'One of the selected meal preparation options is no longer available. Please remove the affected item from your cart and add it again.',
  INVALID_DEFAULT_OPTION:   'Selected default preparation option is invalid or archived. Please select an active option.',
  OPTION_GROUP_EMPTY:       'Each option group must contain at least one active option.',
  OPTION_REMOVAL_NOT_ALLOWED: 'Saved preparation options cannot be deleted—archive unused options instead.',
  DUPLICATE_OPTION_GROUP_ID: 'An option group with this ID already exists. Please use a different group name.',
  DUPLICATE_OPTION_ID:      'Duplicate option ID within this group. Use distinct option names.',
  OPTION_GROUP_NOT_FOUND:   'One of the selected option groups could not be found. Refresh and try again.',
  ORDER_NOT_PAYABLE:        'Payment cannot be initiated. This order is already paid or cancelled.',
  ORDER_CANNOT_BE_CANCELLED:'Your food is already being prepared in the kitchen and cannot be cancelled.',
  ORDER_ALREADY_CANCELLED:  'This order has already been cancelled.',
  ORDER_NOT_FOUND:          'Order not found. Please check the order code and try again.',
  INVALID_EXCHANGE_RATE:    'Foreign currency exchange rate unavailable for this checkout.',
  INVALID_CURRENCY:         'Invalid currency code. Please select a valid 3-letter currency code (e.g. NGN, USD).',
  INVALID_RATE:             'Exchange rate must be strictly greater than zero.',
  INVALID_RATE_SCALE:       'Exchange rate cannot exceed 8 decimal places.',

  // Riders & Delivery Fulfilment
  INVALID_CREDENTIALS:      'Incorrect phone number or PIN.',
  RIDER_PIN_LOCKED:         'Too many incorrect PINs. Ask your kitchen manager to reset your PIN.',
  INVALID_REFRESH_TOKEN:    'Your session has ended. Please log in again.',
  RIDER_INACTIVE:           'Your rider account has been deactivated. Contact your kitchen manager.',
  RIDER_LIMIT_REACHED:      'This kitchen has reached its maximum number of active riders. Contact an admin if you need the limit increased.',
  RIDER_ON_TRANSIT:         'This rider is currently delivering an order. They must complete or cancel the delivery before they can be deactivated.',
  RIDER_NOT_FOUND:          'Rider not found or not assigned to your kitchen.',
  RIDER_UNDERAGE:           'Rider must be at least 18 years old to be onboarded.',
  INVALID_NIN:              'Please enter a valid 11-digit National Identification Number (NIN).',
  RIDER_PHONE_ALREADY_EXISTS: 'A rider with this phone number is already registered.',
  ORDER_TAKEN:              'Another rider just picked up this order.',
  NOT_AT_CUSTOMER_LOCATION: 'You appear to be more than 100m from the delivery pin. Move closer to the customer and try again.',
  RIDER_DEACTIVATED:        'Your rider account has been deactivated. Contact your kitchen manager.',
  RIDER_UNAUTHORIZED:       'Your session has ended. Please log in again.',

  // Session
  SESSION_EXPIRED:          'Your session has ended. Please log in again.',
  SESSION_REVOKED:          'Your session has ended. Please log in again.',

  // Payments & Refunds
  PAYMENT_LINK_MISSING:     'Unable to launch Flutterwave checkout right now. Your order was saved — please retry payment or track it below.',
  PAYMENT_NOT_FOUND:        'Payment transaction not found.',
  PAYMENT_MISMATCH:         'Payment amount or currency did not match the order total. Our team is reviewing it.',
  PAYMENT_VERIFICATION_FAILED: 'Unable to verify transaction with payment gateway right now.',
  REFUND_NOT_ALLOWED:       'Only CONFIRMED, PREPARING, or CANCELLED orders can be refunded by an administrator.',
  ORDER_NOT_REFUNDABLE:     'This order status is not eligible for an administrative refund.',
  INVALID_REFUND_AMOUNT:    'Invalid refund amount. Enter a positive amount within the refundable balance, or leave blank for a full refund.',
  INVALID_PAYMENT_ID:       'Invalid payment transaction identifier.',
  INVALID_ORDER_ID:         'Invalid order identifier.',
  MISSING_IDEMPOTENCY_KEY:  'Missing idempotency key for refund request.',

  // Generic HTTP
  FEEDBACK_NOT_FOUND:       'Feedback entry not found.',
  UNAUTHORIZED:             'Authentication required to perform this action.',
  FORBIDDEN:                'You do not have permission to access this resource.',
};

/**
 * Returns the user-facing message for a backend error code.
 * Returns `undefined` for unknown codes so callers can show a generic fallback.
 */
export function getErrorMessage(code: string | undefined | null): string | undefined {
  if (!code) return undefined;
  return ERROR_MESSAGES[code];
}

/**
 * Resolves the best user-facing message from a backend error response object.
 * Prefers the stable `code` mapping; falls back to `detail` string as last resort.
 * Never returns an empty string — always returns something actionable.
 */
export function resolveErrorMessage(
  data: { code?: string; errorCode?: string; detail?: string; message?: string; title?: string } | null | undefined,
  fallback = 'An unexpected error occurred. Please try again.'
): string {
  if (!data) return fallback;
  const code = data.code || data.errorCode;
  const mapped = getErrorMessage(code);
  if (mapped) return mapped;
  // Log unrecognised code for diagnostics
  if (code) {
    console.warn(`[Meeshaai] Unrecognised error code: ${code}`, data);
  }
  return data.detail || data.message || data.title || fallback;
}
