const Razorpay = require('razorpay');
const {
    RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES,
    RAZORPAY_WEBHOOK_EVENTS
} = require('../../../constants/paymentGatewayConstants');

// Razorpay through its official SDK (npm "razorpay"), using Payment Links:
// the customer is redirected to a Razorpay-hosted page (cards, UPI,
// netbanking, wallets; international cards when the vendor's account has
// international payments on) and then back to the store - the same redirect
// flow as paytabsProvider/stripeProvider, so paymentService needs no
// Razorpay-specific checkout code.
//
// Every call takes `credentials` - a specific VENDOR's own key id/secret
// (paymentService resolves which vendor before calling in):
//   clientKey     = Key ID     (rzp_test_... / rzp_live_...)
//   serverKey     = Key Secret
//   webhookSecret = the secret of the webhook the vendor added in their own
//                   Razorpay Dashboard
// Each vendor has their own Razorpay account, so the money lands in that
// vendor's own bank account. No Route/split logic.

// Razorpay's failure shape: { statusCode, error: { code, description } }.
// A network failure (no response) has neither.
const describeError = (err) => {
    try {
        return err?.error?.description || err?.message || 'Razorpay could not be reached. Please try again.';
    } catch (e) {
        throw e;
    }
};

const isAuthError = (err) => {
    try {
        return err?.statusCode === 401;
    } catch (e) {
        throw e;
    }
};

const clientFor = (credentials) => {
    try {
        return new Razorpay({ key_id: credentials.clientKey, key_secret: credentials.serverKey });
    } catch (err) {
        throw err;
    }
};

// Razorpay amounts are integers in the currency's smallest unit (paise for
// INR, cents for USD, fils for 3-decimal currencies like KWD/BHD, none for
// zero-decimal ones like JPY). order.currencyDecimalPlaces is that exact
// snapshot, taken from CurrencyMaster when the order was placed.
const toSmallestUnit = (amount, decimalPlaces) => {
    try {
        return Math.round(Number(amount) * (10 ** decimalPlaces));
    } catch (err) {
        throw err;
    }
};

const fromSmallestUnit = (amount, decimalPlaces) => {
    try {
        return Number((Number(amount) / (10 ** decimalPlaces)).toFixed(decimalPlaces));
    } catch (err) {
        throw err;
    }
};

const decimalPlacesOf = (order) => {
    try {
        return Number.isInteger(order?.currencyDecimalPlaces) ? order.currencyDecimalPlaces : 2;
    } catch (err) {
        throw err;
    }
};

// 'test' / 'live' from the key id prefix, null when it has neither.
const modeOfKeyId = (keyId) => {
    try {
        const match = /^rzp_(test|live)_/.exec(String(keyId || ''));
        return match ? match[1] : null;
    } catch (err) {
        throw err;
    }
};

// Razorpay limits: reference_id 40 chars, description 2048, notes 15 keys of
// 256 chars, customer.name/contact/email must be sane or the link is refused.
const truncate = (value, max) => {
    try {
        if (value === undefined || value === null) return undefined;
        const text = String(value).trim();
        return text ? text.slice(0, max) : undefined;
    } catch (err) {
        throw err;
    }
};

// Razorpay rejects a contact that isn't a phone number - only send one that looks like it.
const cleanContact = (phone) => {
    try {
        const digits = String(phone || '').replace(/[^\d+]/g, '');
        return /^\+?\d{8,15}$/.test(digits) ? digits : undefined;
    } catch (err) {
        throw err;
    }
};

const cleanEmail = (email) => {
    try {
        const text = String(email || '').trim();
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.slice(0, 254) : undefined;
    } catch (err) {
        throw err;
    }
};

// One cheap, read-only authenticated call - succeeds only when the key id and
// secret belong together. Used when a vendor saves their keys in Company
// Settings (live at once when this passes).
const testCredentials = async ({ credentials }) => {
    try {
        return await clientFor(credentials).payments.all({ count: 1 })
            .then(() => ({ isSuccess: true }))
            .catch((err) => ({
                isSuccess: false,
                isAuthError: isAuthError(err),
                message: isAuthError(err)
                    ? 'Razorpay did not accept this Key ID and Key Secret. Copy both again from Razorpay Dashboard > Account & Settings > API Keys.'
                    : `Razorpay said: ${describeError(err)}`
            }));
    } catch (err) {
        throw err;
    }
};

// Creates a Razorpay Payment Link for one PaymentTransaction attempt, under
// the given vendor's own Razorpay account. Returns a redirect URL the
// customer's browser is sent to. `customer` = { name, email, phone } of the
// order's customer (optional - pre-fills the Razorpay page).
const createSession = async ({ order, transaction, returnUrl, credentials, customer = {} }) => {
    try {
        const decimalPlaces = decimalPlacesOf(order);
        const expireBy = Math.floor(Date.now() / 1000) + (RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES * 60);

        const customerDetails = {
            name: truncate(customer.name || order.shippingAddressSnapshot?.addressName, 100),
            email: cleanEmail(customer.email),
            contact: cleanContact(customer.phone)
        };
        Object.keys(customerDetails).forEach((key) => customerDetails[key] === undefined && delete customerDetails[key]);

        const params = {
            amount: toSmallestUnit(transaction.amount, decimalPlaces),
            currency: transaction.currencyCode,
            accept_partial: false,
            reference_id: truncate(transaction.gatewayReferenceId, 40),
            description: truncate(`Order ${order.orderNumber}`, 2048),
            expire_by: expireBy,
            // The store sends its own order emails - Razorpay's SMS/email of the link would be a duplicate.
            notify: { sms: false, email: false },
            reminder_enable: false,
            callback_url: returnUrl,
            callback_method: 'get',
            notes: {
                orderNumber: truncate(order.orderNumber, 256),
                gatewayReferenceId: truncate(transaction.gatewayReferenceId, 256)
            }
        };
        if (Object.keys(customerDetails).length > 0) {
            params.customer = customerDetails;
        }

        return await clientFor(credentials).paymentLink.create(params)
            .then((raw) => (raw?.short_url
                ? { isSuccess: true, redirectUrl: raw.short_url, gatewayTransactionRef: raw.id || null, raw }
                : { isSuccess: false, message: 'Razorpay did not return a payment link.', raw }))
            .catch((err) => ({ isSuccess: false, message: describeError(err), raw: err?.error || null }));
    } catch (err) {
        throw err;
    }
};

// The captured payment (pay_...) of a paid link - the id refunds are made against.
const capturedPaymentOf = (link) => {
    try {
        const payments = Array.isArray(link?.payments) ? link.payments : [];
        return payments.find((payment) => payment?.status === 'captured') || null;
    } catch (err) {
        throw err;
    }
};

// Server-to-server confirmation of what actually happened for a transaction,
// under the given vendor's own Razorpay account - fetches the Payment Link by
// id (never trusts the webhook/redirect fields alone). tranRef = the
// Payment Link id (plink_...).
const verifyTransaction = async ({ tranRef, credentials, order }) => {
    try {
        if (!tranRef) {
            return { isSuccess: false, isPaid: false, message: 'Missing Razorpay payment link id.' };
        }
        const decimalPlaces = decimalPlacesOf(order);

        return await clientFor(credentials).paymentLink.fetch(tranRef)
            .then((raw) => {
                const captured = capturedPaymentOf(raw);
                // Only a captured payment is money received. A link reported
                // paid without one is left open (checked again later) rather
                // than recorded against the link id, which can't be refunded.
                if (raw?.status === 'paid' && !captured?.payment_id) {
                    return { isSuccess: false, isPaid: false, message: 'Razorpay reports the link paid but no captured payment was found yet.', raw };
                }
                const isPaid = raw?.status === 'paid';
                return {
                    isSuccess: true,
                    isPaid,
                    // Still open = the customer can still pay it - not a failure yet.
                    isPending: ['created', 'partially_paid'].includes(raw?.status),
                    // Refunds need the payment id, not the link id.
                    transactionRef: captured?.payment_id || raw?.id || tranRef,
                    amount: raw?.amount_paid != null && isPaid ? fromSmallestUnit(raw.amount_paid, decimalPlaces) : fromSmallestUnit(raw?.amount || 0, decimalPlaces),
                    currencyCode: raw?.currency ? String(raw.currency).toUpperCase() : undefined,
                    statusMessage: raw?.status === 'expired' ? 'The payment link expired before it was paid.'
                        : raw?.status === 'cancelled' ? 'The payment link was cancelled.'
                            : raw?.status,
                    raw
                };
            })
            .catch((err) => ({ isSuccess: false, isPaid: false, message: describeError(err), raw: err?.error || null }));
    } catch (err) {
        throw err;
    }
};

// Cancels a still-open Payment Link, so an abandoned attempt can't be paid
// after the customer started a new one. An already paid/expired/cancelled
// link is refused by Razorpay - reported, never thrown.
const cancelSession = async ({ tranRef, credentials }) => {
    try {
        if (!tranRef) return { isSuccess: true };
        return await clientFor(credentials).paymentLink.cancel(tranRef)
            .then((raw) => ({ isSuccess: true, raw }))
            .catch((err) => ({ isSuccess: false, message: describeError(err), raw: err?.error || null }));
    } catch (err) {
        throw err;
    }
};

// X-Razorpay-Signature is an HMAC-SHA256 of the exact raw request body with
// the vendor's webhook secret. rawBody must be the bytes Razorpay sent (see
// the express.json verify hook in server.js) - re-serialising req.body would
// not match.
const verifyWebhookSignature = ({ rawBody, headers, credentials }) => {
    try {
        const signature = headers?.['x-razorpay-signature'];
        if (!credentials?.webhookSecret) {
            return { isSuccess: false, message: 'No Razorpay webhook secret is saved for this store.' };
        }
        if (!signature || !rawBody) {
            return { isSuccess: false, message: 'Missing Razorpay webhook signature.' };
        }
        const isValid = Razorpay.validateWebhookSignature(rawBody.toString('utf8'), String(signature), credentials.webhookSecret);
        return isValid ? { isSuccess: true } : { isSuccess: false, message: 'Invalid Razorpay webhook signature.' };
    } catch (err) {
        throw err;
    }
};

const PAYMENT_LINK_EVENTS = [
    RAZORPAY_WEBHOOK_EVENTS.PAYMENT_LINK_PAID,
    RAZORPAY_WEBHOOK_EVENTS.PAYMENT_LINK_EXPIRED,
    RAZORPAY_WEBHOOK_EVENTS.PAYMENT_LINK_CANCELLED
];

const REFUND_EVENTS = [
    RAZORPAY_WEBHOOK_EVENTS.REFUND_PROCESSED,
    RAZORPAY_WEBHOOK_EVENTS.REFUND_FAILED
];

// Pulls the fields we need out of a Razorpay webhook. Payment Link events
// carry our reference_id (cartId) and the link id (tranRef). Refund events
// carry the refund id - handled by paymentRefundService. Every other event
// (a vendor may subscribe to more) is ignored.
const extractReference = (payload) => {
    try {
        const event = payload?.event;
        if (PAYMENT_LINK_EVENTS.includes(event)) {
            const link = payload?.payload?.payment_link?.entity;
            return { cartId: link?.reference_id || null, tranRef: link?.id || null };
        }
        if (REFUND_EVENTS.includes(event)) {
            const refund = payload?.payload?.refund?.entity;
            return {
                cartId: null,
                tranRef: null,
                refund: {
                    gatewayRefundRef: refund?.id || null,
                    isProcessed: event === RAZORPAY_WEBHOOK_EVENTS.REFUND_PROCESSED,
                    isFailed: event === RAZORPAY_WEBHOOK_EVENTS.REFUND_FAILED
                }
            };
        }
        return { cartId: null, tranRef: null, isIgnoredEvent: true };
    } catch (err) {
        throw err;
    }
};

// Razorpay's unique id of one webhook event (the same on every redelivery).
const extractEventId = (headers) => {
    try {
        const eventId = headers?.['x-razorpay-event-id'];
        return eventId ? String(eventId).slice(0, 100) : null;
    } catch (err) {
        throw err;
    }
};

// Test-mode keys (rzp_test_...) take fake payments - see areTestPaymentsAllowed.
const isTestCredentials = ({ credentials }) => {
    try {
        return modeOfKeyId(credentials?.clientKey) === 'test';
    } catch (err) {
        throw err;
    }
};

// Razorpay refund status: 'pending' (on its way), 'processed', 'failed'.
const mapRefundStatus = (status) => {
    try {
        if (status === 'processed') return 'PROCESSED';
        if (status === 'failed') return 'FAILED';
        return 'PENDING';
    } catch (err) {
        throw err;
    }
};

// Sends `amount` of a captured payment back to the customer. paymentRef is
// the pay_... id (Order.payment.transactionId). idempotencyKey goes into the
// refund's receipt/notes so it can be matched up in the Razorpay Dashboard.
const refund = async ({ paymentRef, amount, order, credentials, idempotencyKey, note }) => {
    try {
        if (!paymentRef || !String(paymentRef).startsWith('pay_')) {
            return { isSuccess: false, message: 'This order has no Razorpay payment id to refund against.' };
        }
        const decimalPlaces = decimalPlacesOf(order);
        return await clientFor(credentials).payments.refund(paymentRef, {
            amount: toSmallestUnit(amount, decimalPlaces),
            speed: 'normal',
            receipt: truncate(idempotencyKey, 40),
            notes: {
                orderNumber: truncate(order?.orderNumber, 256),
                reason: truncate(note, 256),
                idempotencyKey: truncate(idempotencyKey, 256)
            }
        })
            .then((raw) => ({
                isSuccess: true,
                refundStatus: mapRefundStatus(raw?.status),
                gatewayRefundRef: raw?.id || null,
                raw
            }))
            .catch((err) => ({ isSuccess: false, message: describeError(err), raw: err?.error || null }));
    } catch (err) {
        throw err;
    }
};

// Current state of a refund (used when a refund webhook arrives - its
// payload is never trusted on its own).
const fetchRefund = async ({ gatewayRefundRef, credentials }) => {
    try {
        return await clientFor(credentials).refunds.fetch(gatewayRefundRef)
            .then((raw) => ({ isSuccess: true, refundStatus: mapRefundStatus(raw?.status), raw }))
            .catch((err) => ({ isSuccess: false, message: describeError(err), raw: err?.error || null }));
    } catch (err) {
        throw err;
    }
};

// Looks for a refund this app already made (matched by its receipt) on a
// payment - settles a refund whose answer was lost (crash/timeout after the
// call) without sending the money a second time.
const findRefund = async ({ paymentRef, idempotencyKey, credentials }) => {
    try {
        if (!paymentRef || !String(paymentRef).startsWith('pay_')) {
            return { isSuccess: true, found: false };
        }
        const receipt = truncate(idempotencyKey, 40);
        return await clientFor(credentials).payments.fetchMultipleRefund(paymentRef, { count: 100 })
            .then((raw) => {
                const match = (raw?.items || []).find((item) => item?.receipt === receipt);
                return match
                    ? { isSuccess: true, found: true, refundStatus: mapRefundStatus(match.status), gatewayRefundRef: match.id, raw: match }
                    : { isSuccess: true, found: false };
            })
            .catch((err) => ({ isSuccess: false, message: describeError(err) }));
    } catch (err) {
        throw err;
    }
};

module.exports = {
    findRefund,
    createSession,
    verifyTransaction,
    extractReference,
    cancelSession,
    verifyWebhookSignature,
    refund,
    fetchRefund,
    testCredentials,
    modeOfKeyId,
    extractEventId,
    isTestCredentials
};
