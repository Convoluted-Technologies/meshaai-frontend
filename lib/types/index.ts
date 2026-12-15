export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'SCHEDULED'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED';

export type AdminRole = 'SUPER_ADMIN' | 'OPS';

export interface PresetExtra {
  id: string;
  name: string;
  priceKobo: number;
  priceFormatted?: string;   // e.g. "£1.20" — straight from backend
  imageUrl?: string;
}

export interface SelectedExtra {
  extraId: string;
  name: string;
  priceKobo: number;
  priceFormatted?: string;
  quantity?: number;
}

export interface PresetPrepOption {
  id: string;
  name: string;
}

export interface PresetOptionGroup {
  id: string;
  name: string;
  required: boolean;
  defaultOptionId: string;
  options: PresetPrepOption[];
}

export interface AdminPrepOption {
  id: string;
  name: string;
  archived: boolean;
}

export interface AdminOptionGroup {
  id: string;
  name: string;
  required: boolean;
  defaultOptionId: string | null;
  archived: boolean;
  options: AdminPrepOption[];
}

export interface SelectedPrepOption {
  groupId: string;
  groupName?: string;
  optionId: string;
  optionName?: string;
}

export interface OrderItemOption {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
}

export interface PresetMeal {
  id: string;
  name: string;
  description: string;
  components: string[];
  extras?: PresetExtra[];
  optionGroups?: PresetOptionGroup[];
  optionGroupIds?: string[];
  priceKobo: number;
  priceFormatted?: string;   // e.g. "£3.50" — straight from backend, always correct currency
  currencyCode?: string;     // e.g. "GBP"
  imageUrl: string;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PresetVersionHistory {
  versionId: string;
  timestamp: string;
  presetSnapshot: PresetMeal[];
  changeReason: string;
  changedBy: string;
}

export interface OrderItem {
  presetId: string;
  presetName: string;
  unitPriceKobo: number;
  qty: number;
  extras?: SelectedExtra[];
  options?: OrderItemOption[];
  extrasTotalKobo: number;
  totalKobo: number;
}

export interface OrderLocation {
  lat: number;
  lng: number;
  address: string;
  landmark: string;
  distanceKm?: number;
}

export interface RiderInfo {
  name: string;
  phone: string;
  assignedAt: string;
}

export interface DeliveryProof {
  code: string;
  verified: boolean;
  verifiedAt?: string;
}

export interface AuditTrail {
  id: string;
  fromState: OrderStatus | 'NONE';
  toState: OrderStatus;
  timestamp: string;
  actor: string;
  reason: string;
}

export interface Order {
  id: string;
  code: string;
  customerName?: string;
  phone: string;
  customerId?: string;
  items: OrderItem[];
  subtotalKobo: number;
  deliveryFeeKobo: number;
  totalKobo: number;
  currency?: string;
  totalFormatted?: string;
  location: OrderLocation;
  note?: string;
  status: OrderStatus;
  paymentStatus?: OrderPaymentAttemptStatus | null;
  deliveryMode?: string;
  scheduledFor?: string;
  paymentTxRef: string;
  idempotencyKey?: string;
  rider?: RiderInfo;
  deliveryProof?: DeliveryProof;
  auditTrail: AuditTrail[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomerUser {
  id: string;
  phone: string;
  email?: string;
  name?: string;
  savedLocations?: OrderLocation[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  role: AdminRole;
  passwordHash: string;
  createdAt: string;
}

export interface SystemSettings {
  shopName: string;
  isOrderingPaused: boolean;
  operatingHours: {
    open: string; // e.g. "07:00"
    close: string; // e.g. "22:00"
    daysOfWeek: number[]; // 0=Sun, 1=Mon, ..., 6=Sat
  };
  deliveryZone: {
    centerLat: number;
    centerLng: number;
    maxRadiusKm: number;
  };
  deliveryFee: {
    type: 'FLAT' | 'DISTANCE_BANDED';
    flatFeeKobo: number;
    baseDistanceKm: number;
    perKmKobo: number;
  };
  limits: {
    maxQtyPerLine: number;
    maxQtyPerOrder: number;
  };
  paymentExpiryMinutes: number;
}

export interface QuoteRequestItem {
  presetId: string;
  qty: number;
  extras?: SelectedExtra[];
  options?: Array<{
    groupId: string;
    optionId: string;
  }>;
}

export interface QuoteRequest {
  items: QuoteRequestItem[];
  location?: {
    lat: number;
    lng: number;
  };
  currency?: string;
}

export interface QuoteScheduledFor {
  utc?: string;
  local?: string;
}

export interface QuoteResponse {
  quoteId?: string;
  kitchenId?: number;
  kitchenName?: string;
  currency?: string;
  mode?: 'NOW' | 'PRE_ORDER' | string;
  scheduledFor?: QuoteScheduledFor;
  expiresAt?: string;
  items: Array<{
    presetId: string;
    presetName: string;
    unitPriceKobo: number;
    qty: number;
    extras?: SelectedExtra[];
    options?: OrderItemOption[];
    extrasTotalKobo: number;
    totalKobo: number;
    totalFormatted?: string;
  }>;
  subtotalKobo: number;
  deliveryFeeKobo: number;
  grandTotalKobo: number;
  subtotalFormatted?: string;
  deliveryFeeFormatted?: string;
  grandTotalFormatted?: string;
  deliveryDistanceKm?: number;
  isWithinZone: boolean;
  zoneMessage?: string;
}

export interface PriceDto {
  currency: string;
  amount: number;
  formatted: string;
}

export interface ModifierOption {
  id: string;
  name: string;
  price: PriceDto;
}

export interface ModifierGroup {
  id: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  options: ModifierOption[];
}

export interface MenuCatalogItem {
  id: string;
  name: string;
  description: string;
  available: boolean;
  basePrice: PriceDto;
  modifierGroups?: ModifierGroup[];
  imageUrl?: string;
  components?: string[];
}

export interface MenuCategory {
  id: string;
  name: string;
  items: MenuCatalogItem[];
}

export interface CatalogResponse {
  currency: string;
  categories?: MenuCategory[];
  presets?: PresetMeal[];
}

export interface DeliveryCheckResponse {
  serviceable: boolean;
  kitchenId?: number;
  kitchenName?: string;
  distanceKm?: number;
  deliveryFee?: PriceDto;
  mode?: 'NOW' | 'PRE_ORDER';
  scheduledFor?: {
    utc: string;
    local: string;
    timezone: string;
  };
  ruleApplied?: {
    ruleId: number;
    ruleName: string;
    type: string;
  };
  reason?: 'OUT_OF_ZONE' | 'KITCHEN_PAUSED' | 'ORDERING_PAUSED' | string;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  customer?: {
    id: number | string;
    phone: string;
    fullName?: string | null;
    email?: string | null;
    isNewCustomer?: boolean;
  };
  admin?: {
    id: number | string;
    email: string;
    fullName?: string;
  };
}

export interface Kitchen {
  id: number | string;
  code?: string;
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  openTime: string;
  closeTime: string;
  radiusKm: number;
  operatorName: string;
  operatorPhone: string;
  active: boolean;
  paused?: boolean;
  alarmWebhookConfigured?: boolean;
  maxRiders?: number;
}

export interface KitchenCreatePayload {
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  openTime: string;
  closeTime: string;
  radiusKm: number;
  operatorName: string;
  operatorPhone: string;
  active: boolean;
  paused?: boolean;
  alarmWebhookUrl?: string;
}

export interface KitchenUpdatePayload {
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  openTime: string;
  closeTime: string;
  radiusKm: number;
  operatorName: string;
  operatorPhone: string;
  active: boolean;
  paused?: boolean;
  alarmWebhookUrl?: string;
}

export type DeliveryFeeRuleType = 'DISTANCE_BAND' | 'FREE_WINDOW';

export interface DeliveryFeeRule {
  id: number;
  name: string;
  ruleType: DeliveryFeeRuleType;
  priority: number;
  minDistanceKm?: number | null;
  maxDistanceKm?: number | null;
  amountMinor?: number | null;
  currency: string;
  startTimeUtc?: string | null;
  endTimeUtc?: string | null;
  kitchenId?: number | null;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DeliveryFeeRuleCreatePayload {
  name: string;
  ruleType: DeliveryFeeRuleType;
  priority?: number;
  minDistanceKm?: number | null;
  maxDistanceKm?: number | null;
  amountMinor?: number | null;
  currency?: string;
  startTimeUtc?: string | null;
  endTimeUtc?: string | null;
  kitchenId?: number | null;
  active?: boolean;
}

export type DeliveryFeeRuleUpdatePayload = DeliveryFeeRuleCreatePayload;

export interface ExchangeRate {
  currency: string;
  rateToNgn: number;
  updatedAt: string;
}

export interface RFCViolation {
  field?: string;
  pointer?: string;
  message?: string;
  defaultMessage?: string;
}

export interface RFCProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code?: string;
  correlationId?: string;
  errors?: Record<string, string[]>;
  violations?: RFCViolation[];
}

export interface QueuePrice {
  amountMinor: number;
  currency: string;
  formatted: string;
}

export type QueueDeliveryMode = 'NOW' | 'PRE_ORDER';

export interface QueueOrderModifier {
  modifierId: string;
  modifierName: string;
  quantity: number;
  unitPrice?: QueuePrice;
  subtotal?: QueuePrice;
}

export interface QueueOrderItem {
  presetId: string;
  presetName: string;
  quantity: number;
  unitPrice?: QueuePrice;
  subtotal?: QueuePrice;
  modifiers?: QueueOrderModifier[];
  options?: OrderItemOption[];
}

export interface QueueOrder {
  id: number | string;
  code: string;
  status: string;
  deliveryMode: QueueDeliveryMode;
  viewOnly: boolean;
  ageMinutes: number | null;
  confirmedAt?: string | null;
  scheduledFor?: string | null;
  createdAt: string;
  customerNote?: string | null;
  kitchenId?: number;
  kitchenName?: string | null;
  items: QueueOrderItem[];
  // Optional fields only if enriched/added in future backend versions
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryLandmark?: string | null;
  subtotal?: QueuePrice;
  deliveryFee?: QueuePrice;
  total?: QueuePrice;
}

export interface QueueResponse {
  orders: QueueOrder[];
  nextOpeningAt: string | null;
}

// ─── Admin & Kitchen OPS Session Metadata (non-sensitive; JWTs live in httpOnly cookies) ─
export interface AdminSessionUser {
  id: number | string;
  username: string;
  email: string;
  role: string;
  kitchenId: number | null;
}

export interface AdminAuthRefreshResponse {
  success: true;
  admin: AdminSessionUser;
}

// ─── Kitchen-Scoped Riders (synced 1:1 with backend RiderDto / RiderCreateRequest) ───
export interface RiderGuarantor {
  fullName: string;
  phone: string;
  nin: string;
}

export interface Rider {
  id: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  kitchenId: number;
  kitchenName?: string | null;
  nin: string;
  guarantor?: RiderGuarantor | null;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * One-time creation/reset response shape returned by `POST /api/v1/admin/riders`
 * and `POST /api/v1/admin/riders/{id}/reset-pin`.
 * `generatedPin` is a 4-digit string (may start with `0`, e.g. `"0042"`) returned
 * strictly once and never persisted in table state or browser storage.
 */
export interface RiderWithGeneratedPin extends Rider {
  generatedPin?: string | null;
}

export interface RiderPinLoginPayload {
  phone: string;
  /** Exact 4-digit numeric string (preserves leading zeros, e.g. "0042"). */
  pin: string;
}

export interface RiderCreatePayload {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  kitchenId?: number;
  nin: string;
  guarantor: RiderGuarantor;
}

// ─── Rider Portal Auth & Session (synced 1:1 with backend /api-docs/public) ──
export interface RiderProfile {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  kitchenId: number;
}

export interface RiderOtpResponse {
  phone: string;
  message: string;
  expiresInSeconds: number;
}

export interface RiderAuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  rider: RiderProfile;
}

export interface RiderAuthVerifyResponse {
  success: true;
  rider: RiderProfile;
}

export type RiderTab = 'active' | 'transit' | 'completed';
export type RiderPoolTab = RiderTab;

// ─── Rider Delivery Pool & Actions (synced 1:1 with /api-docs/public) ────────
export interface RiderPoolOrder {
  id: number;
  code: string;
  status: OrderStatus;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryLandmark?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  confirmedAt?: string | null;
  createdAt?: string | null;
}

export interface RiderPoolResponse {
  orders: RiderPoolOrder[];
  nextOpeningAt: string | null;
}

export interface RiderDeliveredPayload {
  latitude: number;
  longitude: number;
}

export interface RiderCancelPayload {
  reason: string;
}

export interface RiderOrderActionResponse {
  order: RiderPoolOrder;
}

// ─── Customer & Admin Feedback (synced 1:1 with /api-docs/public & /admin) ──
export type FeedbackCategory =
  | 'GENERAL_ENQUIRY'
  | 'COMPLAINT'
  | 'SUGGESTION'
  | 'COMPLIMENT';

export interface FeedbackCreatePayload {
  category: FeedbackCategory;
  name: string;
  email: string;
  orderCode?: string;
  subject: string;
  message: string;
}

export interface FeedbackItem {
  id: number;
  category: FeedbackCategory;
  name: string;
  email: string;
  orderCode?: string | null;
  subject: string;
  message: string;
  customerId?: number | null;
  createdAt: string;
}

export interface FeedbackPageResponse {
  items: FeedbackItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
  empty: boolean;
}

// ─── Customer Payment Return & Super Admin Payments / Refunds (OpenAPI 1:1) ──
export type OrderPaymentAttemptStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'SUCCESSFUL'
  | 'FAILED'
  | 'ABANDONED'
  | 'MISMATCH';

export interface CustomerOrderStatusResponse {
  code: string;
  status: OrderStatus;
  total?: {
    amountMinor: number;
    currency: string;
    formatted: string;
  } | null;
  deliveryMode?: 'NOW' | 'PRE_ORDER' | string | null;
  scheduledFor?: string | null;
  paymentStatus?: OrderPaymentAttemptStatus | null;
}

export interface AdminPaymentTransaction {
  id: number;
  gateway: string;
  reference: string;
  orderCode: string;
  kitchenId?: number | null;
  expectedAmount: number;
  expectedCurrency: string;
  receivedAmount?: number | null;
  receivedCurrency?: string | null;
  gatewayTransactionId?: string | null;
  gatewayStatus?: string | null;
  checkoutUrl?: string | null;
  status: OrderPaymentAttemptStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentTransactionPage {
  items: AdminPaymentTransaction[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
  empty: boolean;
}

export type AdminRefundStatus = 'PENDING' | 'COMPLETED' | 'FAILED';

export interface AdminRefundRecord {
  id: number;
  orderCode: string;
  requestKey?: string | null;
  gateway: string;
  paymentReference?: string | null;
  gatewayTransactionId?: string | null;
  gatewayRefundId?: string | null;
  kitchenId?: number | null;
  amount: number;
  currency: string;
  reason?: string | null;
  status: AdminRefundStatus;
  failureReason?: string | null;
  createdAt: string;
}

export interface AdminRefundPage {
  items: AdminRefundRecord[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
  empty: boolean;
}

export interface AdminOrderRefundPayload {
  amountMinor?: number;
  reason?: string;
}

// ─── Admin Exchange Rates (synced 1:1 with AdminExchangeRateController) ────
export interface AdminExchangeRate {
  id: number;
  baseCurrency: string;
  quoteCurrency: string;
  rate: number;
  updatedAt: string;
  updatedBy: string;
}

export interface AdminExchangeRateUpdatePayload {
  rate: number;
}



