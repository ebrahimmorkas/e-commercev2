// Single source of truth for supported payment gateway keys. Adding a new
// gateway (e.g. an Indian one - Razorpay, PayU, CCAvenue) means: add its key
// here, add its credential block to config/paymentGatewayConfig.js, and add
// its adapter under services/providers/payment/ implementing the same
// interface as paytabsProvider.js. Nothing else in the codebase references a
// gateway name as a literal string - WebsiteMaster.mainPaymentGateway,
// CompanyMaster.paymentGateway and Order.payment.gateway all enum off
// VALID_PAYMENT_GATEWAYS below.
const PAYMENT_GATEWAYS = {
    PAYTABS: 'paytabs',
    STRIPE: 'stripe',
    RAZORPAY: 'razorpay'
};

const VALID_PAYMENT_GATEWAYS = Object.values(PAYMENT_GATEWAYS);

// How an order actually gets paid for. ONLINE routes through whichever
// gateway resolvePaymentGateway (paymentService.js) picks; COD is settled
// outside the gateway entirely (see isCODFeatureOn).
const PAYMENT_METHODS = {
    ONLINE: 'ONLINE',
    COD: 'COD'
};

const VALID_PAYMENT_METHODS = Object.values(PAYMENT_METHODS);

// Lifecycle of a single PaymentTransaction (one per initiate attempt - a
// customer retrying a failed/abandoned payment produces a new transaction,
// not a mutation of the old one).
const PAYMENT_TRANSACTION_STATUSES = {
    INITIATED: 'INITIATED',
    SUCCESS: 'SUCCESS',
    FAILED: 'FAILED'
};

const VALID_PAYMENT_TRANSACTION_STATUSES = Object.values(PAYMENT_TRANSACTION_STATUSES);

// Gateways whose credentials the VENDOR enters themselves from Company
// Settings (checked against the gateway with a test call, live at once).
// The others are still entered by the platform owner through
// scripts/manageVendorPaymentGatewayCredentials.js.
const SELF_SERVICE_PAYMENT_GATEWAYS = [PAYMENT_GATEWAYS.RAZORPAY];

// A Razorpay Payment Link stays payable for this long. Razorpay refuses an
// expiry less than 15 minutes ahead.
const RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES = 30;

// Razorpay webhook events this app acts on - every other event is answered
// 200 and ignored, so Razorpay never retries it or disables the webhook.
const RAZORPAY_WEBHOOK_EVENTS = {
    PAYMENT_LINK_PAID: 'payment_link.paid',
    PAYMENT_LINK_EXPIRED: 'payment_link.expired',
    PAYMENT_LINK_CANCELLED: 'payment_link.cancelled',
    REFUND_PROCESSED: 'refund.processed',
    REFUND_FAILED: 'refund.failed'
};

// One PaymentRefund per money-back given through a gateway.
const PAYMENT_REFUND_STATUSES = {
    // Created before the gateway is called - a crash between the two leaves
    // this behind, and a retry of the same refund then waits for an admin
    // instead of refunding twice.
    INITIATED: 'INITIATED',
    // The gateway accepted it and is still sending the money (Razorpay).
    PENDING: 'PENDING',
    PROCESSED: 'PROCESSED',
    FAILED: 'FAILED'
};

const VALID_PAYMENT_REFUND_STATUSES = Object.values(PAYMENT_REFUND_STATUSES);

// What the refund is for - with sourceId, decides the idempotency key.
const PAYMENT_REFUND_SOURCES = {
    ORDER: 'ORDER',
    RETURN: 'RETURN',
    EXCHANGE: 'EXCHANGE',
    // A second payment of an already paid order, sent back.
    DUPLICATE: 'DUPLICATE'
};

// Gateway payments the vendor has to settle (see paymentAlertService).
const PAYMENT_ALERT_TYPES = {
    DUPLICATE: 'DUPLICATE',
    CANCELLED_ORDER: 'CANCELLED_ORDER',
    TOTAL_MISMATCH: 'TOTAL_MISMATCH',
    AMOUNT_MISMATCH: 'AMOUNT_MISMATCH'
};
const PAYMENT_ALERT_EMAIL_MODULE = 'paymentAlert';

// Background upkeep (see paymentMaintenanceService).
const PAYMENT_MAINTENANCE_INTERVAL_MS = 5 * 60 * 1000;
// An open attempt is left to the customer / webhook this long, and given up on after a week.
const PAYMENT_RECONCILE_MIN_AGE_MS = 5 * 60 * 1000;
const PAYMENT_RECONCILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_UNPAID_ORDER_EXPIRY_MINUTES = RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES;

// How long one "start a gateway payment" request holds its order's lock
// (Order.payment.initiateLockUntil). Longer than the gateway call can take,
// short enough that a crashed request doesn't block the customer for long.
const PAYMENT_INITIATE_LOCK_MS = 2 * 60 * 1000;

// Order payment statuses that mean the money already arrived.
const PAID_ORDER_PAYMENT_STATUSES = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];

// A processed gateway webhook event id is remembered this long, so a
// redelivered event is answered without being processed again (Razorpay
// retries for 24 hours).
const PAYMENT_WEBHOOK_EVENT_RETENTION_SECONDS = 30 * 24 * 60 * 60;

const VALID_PAYMENT_REFUND_SOURCES = Object.values(PAYMENT_REFUND_SOURCES);

module.exports = {
    PAYMENT_ALERT_TYPES,
    PAYMENT_ALERT_EMAIL_MODULE,
    PAYMENT_MAINTENANCE_INTERVAL_MS,
    PAYMENT_RECONCILE_MIN_AGE_MS,
    PAYMENT_RECONCILE_MAX_AGE_MS,
    MIN_UNPAID_ORDER_EXPIRY_MINUTES,
    PAYMENT_INITIATE_LOCK_MS,
    PAID_ORDER_PAYMENT_STATUSES,
    PAYMENT_WEBHOOK_EVENT_RETENTION_SECONDS,
    PAYMENT_GATEWAYS,
    SELF_SERVICE_PAYMENT_GATEWAYS,
    RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES,
    RAZORPAY_WEBHOOK_EVENTS,
    PAYMENT_REFUND_STATUSES,
    VALID_PAYMENT_REFUND_STATUSES,
    PAYMENT_REFUND_SOURCES,
    VALID_PAYMENT_REFUND_SOURCES,
    VALID_PAYMENT_GATEWAYS,
    PAYMENT_METHODS,
    VALID_PAYMENT_METHODS,
    PAYMENT_TRANSACTION_STATUSES,
    VALID_PAYMENT_TRANSACTION_STATUSES
};
