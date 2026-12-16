const express = require('express');
const router = express.Router();

const paymentController = require('../controllers/paymentController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const vendorDetection = require('../middlewares/vendorDetection');
const ensureVendorDataCached = require('../middlewares/ensureVendorDataCached');
const validate = require('../middlewares/validate');
const checkModuleAssigned = require('../middlewares/checkModuleAssigned');
const {
    paymentInitiateLimiter,
    paymentStatusLimiter,
    paymentCustomerLimiter,
    paymentAdminLimiter,
    paymentWebhookLimiter
} = require('../middlewares/rateLimiters');
const { orderIdParamSchema, refundIdParamSchema, transactionIdParamSchema, gatewayCallbackParamSchema, reportCheckoutIssueSchema } = require('../middlewares/validations/paymentValidations');

const vendorContext = [authenticate, vendorDetection, ensureVendorDataCached];

// --- Customer routes ---
router.post(
    '/:orderId/initiate',
    ...vendorContext,
    authorize('user'),
    paymentInitiateLimiter,
    validate(orderIdParamSchema, 'params'),
    paymentController.initiateOnlinePayment
);

router.post(
    '/:orderId/cod',
    ...vendorContext,
    authorize('user'),
    paymentCustomerLimiter,
    validate(orderIdParamSchema, 'params'),
    paymentController.selectCashOnDelivery
);

// What checkout can offer (COD, QR / bank details, admin WhatsApp) - customers only.
router.get('/options', ...vendorContext, authorize('user'), paymentCustomerLimiter, paymentController.getCheckoutPaymentOptions);

// Checkout had no way to pay (COD off, bank details not loaded / not set up):
// the customer reports it - emailed to the platform owner (PLATFORM_OWNER_EMAIL).
router.post('/report-checkout-issue', ...vendorContext, authorize('user'), paymentCustomerLimiter, validate(reportCheckoutIssueSchema, 'body'), paymentController.reportCheckoutIssue);

router.post(
    '/:orderId/manual-transfer',
    ...vendorContext,
    authorize('user'),
    paymentCustomerLimiter,
    validate(orderIdParamSchema, 'params'),
    paymentController.selectManualTransfer
);

router.get(
    '/:orderId/status',
    ...vendorContext,
    authorize('user'),
    paymentStatusLimiter,
    validate(orderIdParamSchema, 'params'),
    paymentController.getPaymentStatus
);

// --- Admin routes ---
// The gateway refunds (Razorpay / Stripe / PayTabs) of one order.
router.get(
    '/admin/orders/:orderId/refunds',
    ...vendorContext,
    authorize('admin'),
    checkModuleAssigned('ORDERS'),
    paymentAdminLimiter,
    validate(orderIdParamSchema, 'params'),
    paymentController.getOrderRefundsAdmin
);

router.post(
    '/admin/refunds/:refundId/retry',
    ...vendorContext,
    authorize('admin'),
    checkModuleAssigned('ORDERS'),
    paymentAdminLimiter,
    validate(refundIdParamSchema, 'params'),
    paymentController.retryRefundAdmin
);

router.post(
    '/admin/extra-payments/:transactionId/refund',
    ...vendorContext,
    authorize('admin'),
    checkModuleAssigned('ORDERS'),
    paymentAdminLimiter,
    validate(transactionIdParamSchema, 'params'),
    paymentController.refundExtraPaymentAdmin
);

// --- Gateway webhook (server-to-server, no authenticate/authorize - the
// gateway itself is the caller, not a logged-in user) ---
router.post(
    '/callback/:gateway',
    vendorDetection,
    paymentWebhookLimiter,
    validate(gatewayCallbackParamSchema, 'params'),
    paymentController.handleGatewayCallback
);

module.exports = router;
