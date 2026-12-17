const crypto = require('crypto');
const Order = require('../models/Order');
const PaymentTransaction = require('../models/PaymentTransaction');
const PaymentWebhookEvent = require('../models/PaymentWebhookEvent');
const paymentProviderFactory = require('./providers/payment/paymentProviderFactory');
const vendorPaymentGatewayCredentialsService = require('./vendorPaymentGatewayCredentialsService');
const paymentRefundService = require('./paymentRefundService');
const invoiceService = require('./invoiceService');
const { resolvePaymentGateway, areTestPaymentsAllowed } = require('./paymentGatewayResolver');
const paymentAlertService = require('./paymentAlertService');
const {
    PAYMENT_METHODS,
    PAYMENT_TRANSACTION_STATUSES,
    PAYMENT_ALERT_TYPES,
    PAYMENT_RECONCILE_MIN_AGE_MS,
    PAYMENT_RECONCILE_MAX_AGE_MS,
    PAYMENT_INITIATE_LOCK_MS,
    PAID_ORDER_PAYMENT_STATUSES
} = require('../constants/paymentGatewayConstants');
const { ORDER_NOTIFICATION_TYPES } = require('../constants/orderRealtimeConstants');
const { notifyOrderChanged } = require('./orderRealtimeService');
const bankFieldTemplateService = require('./bankFieldTemplateService');
const platformAlertService = require('./platformAlertService');
const User = require('../models/User');
const {
    CHECKOUT_ISSUE_REASON_TEXT,
    CHECKOUT_ISSUE_REPORT_COOLDOWN_MINUTES
} = require('../constants/checkoutIssueConstants');
const logger = require('../utils/logger');
const common = require('../utils/common');

// The browser's way back to the store after paying. Live, that's the
// vendor's own domain over https. PAYMENT_RETURN_ORIGIN overrides it for
// local development (e.g. http://localhost:5173 - the Vite dev server).
const storefrontOrigin = (vendorDomain) => {
    try {
        const override = (process.env.PAYMENT_RETURN_ORIGIN || '').trim().replace(/\/+$/, '');
        return override || `https://${vendorDomain}`;
    } catch (err) {
        throw err;
    }
};

// Compares two money amounts at the order currency's precision (a float like
// 99.99000000001 must still match 99.99).
const isSameAmount = (a, b, decimalPlaces) => {
    try {
        const factor = 10 ** (Number.isInteger(decimalPlaces) ? decimalPlaces : 2);
        return Math.round(Number(a) * factor) === Math.round(Number(b) * factor);
    } catch (err) {
        throw err;
    }
};

// Puts an order freshly read from the database (lean) back into the in-memory
// document the caller holds, without marking anything changed - so a later
// save() of that document never writes stale payment fields back.
const refreshOrder = (order, savedOrder) => {
    try {
        if (savedOrder) order.init(savedOrder);
        return order;
    } catch (err) {
        throw err;
    }
};

// Test-mode gateway keys on the live server - refused (see areTestPaymentsAllowed).
const isBlockedTestCredentials = (provider, credentials) => {
    try {
        return !areTestPaymentsAllowed()
            && typeof provider.isTestCredentials === 'function'
            && provider.isTestCredentials({ credentials }) === true;
    } catch (err) {
        throw err;
    }
};

// Settles one attempt that is still open at the gateway: if it was paid after
// all, that is recorded; otherwise it is cancelled where the gateway allows it.
// isStillOpen = it may still be paid because the gateway couldn't cancel it
// just now. A gateway that can't cancel at all (PayTabs) isn't reported: its
// attempt stays open, so a late payment is still recorded by its webhook.
const closeAttempt = async (vendorId, order, attempt, provider, credentials, reason) => {
    try {
        const outcome = await applyVerifiedOutcome(vendorId, attempt, order, provider, credentials, null);
        if (outcome.isPaid) return { isPaid: true, isStillOpen: false };

        if (attempt.transactionStatus !== PAYMENT_TRANSACTION_STATUSES.INITIATED || typeof provider.cancelSession !== 'function') {
            return { isPaid: false, isStillOpen: false };
        }

        const cancelled = await provider.cancelSession({ tranRef: attempt.gatewayTransactionRef, credentials });
        if (cancelled.isSuccess) {
            await claimTransaction(attempt, {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: reason
            });
            return { isPaid: false, isStillOpen: false };
        }

        // Not cancelled - maybe paid a moment ago: check once more.
        const recheck = await applyVerifiedOutcome(vendorId, attempt, order, provider, credentials, null);
        return { isPaid: recheck.isPaid, isStillOpen: !recheck.isPaid && attempt.transactionStatus === PAYMENT_TRANSACTION_STATUSES.INITIATED };
    } catch (err) {
        throw err;
    }
};

// Before a new attempt: an earlier attempt that is still open at the gateway
// (e.g. a Razorpay link the customer left) is settled (closeAttempt), so it
// can never be paid on top of the new one.
// Returns { isPaid, isStillOpen, isInProgress }:
//   isPaid       - the order turned out to be paid
//   isStillOpen  - an earlier page couldn't be closed, so a new one must not be made
//   isInProgress - another request is still creating its page (no gateway ref yet)
const closeOpenAttempts = async (vendorId, order, provider, credentials, gatewayKey) => {
    try {
        const result = { isPaid: false, isStillOpen: false, isInProgress: false };
        const openAttempts = await PaymentTransaction.find({
            vendorId, orderId: order._id, gateway: gatewayKey, transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED
        });
        const inProgressSince = new Date(Date.now() - PAYMENT_INITIATE_LOCK_MS);
        for (const attempt of openAttempts) {
            if (!attempt.gatewayTransactionRef) {
                // Still being created by another request: its page may exist at
                // the gateway any moment, so it is never written off here.
                if (attempt.createdAt > inProgressSince) {
                    result.isInProgress = true;
                    return result;
                }
                // Older than the initiate lock: that request died before saving
                // the gateway's reference - claimed atomically, never overwritten.
                await claimTransaction(attempt, {
                    transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                    failureReason: 'The payment attempt was interrupted before it started.'
                });
                continue;
            }
            const closed = await closeAttempt(vendorId, order, attempt, provider, credentials, 'Replaced by a newer payment attempt.');
            if (closed.isPaid) {
                result.isPaid = true;
                return result;
            }
            if (closed.isStillOpen) {
                result.isStillOpen = true;
                return result;
            }
        }
        return result;
    } catch (err) {
        throw err;
    }
};

// Closes every open payment page of an order, whichever gateway it was made
// on - for when the order stops being payable at the amount the page asks for
// (cancelled, rejected, total changed). An attempt whose page is still being
// created (no gateway ref yet) is left alone: initiateOnlinePayment re-checks
// the order once it has the page.
const closeOpenPaymentsForOrder = async (vendorId, orderId, reason) => {
    try {
        const result = { isPaid: false, isStillOpen: false };
        const attempts = await PaymentTransaction.find({
            vendorId, orderId, transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED, gatewayTransactionRef: { $ne: null }
        });
        if (attempts.length === 0) return result;

        const order = await Order.findOne({ _id: orderId, vendorId });
        if (!order) return result;
        const wasPending = order.payment.status === 'PENDING';

        for (const attempt of attempts) {
            const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, attempt.gateway);
            // Keys removed: nothing can be asked or cancelled - don't block the order for good.
            if (!credentials) continue;
            const provider = paymentProviderFactory.getProvider(attempt.gateway);
            const closed = await closeAttempt(vendorId, order, attempt, provider, credentials, reason);
            result.isPaid = result.isPaid || closed.isPaid;
            result.isStillOpen = result.isStillOpen || closed.isStillOpen;
        }

        // An already expired page is recorded as FAILED on the way. Here it is
        // only being closed, so the order stays PENDING - otherwise a later
        // step could no longer mark it paid (cash, payment at delivery).
        // Atomic: only a FAILED payment goes back to PENDING, never one that
        // was paid in the meantime.
        if (wasPending && order.payment.status === 'FAILED') {
            const reopened = await Order.findOneAndUpdate(
                { _id: order._id, vendorId, 'payment.status': 'FAILED' },
                { $set: { 'payment.status': 'PENDING' } },
                { returnDocument: 'after' }
            ).lean();
            if (reopened) {
                refreshOrder(order, reopened);
                notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
            }
        }
        return result;
    } catch (err) {
        throw err;
    }
};

// After a cancellation / rejection is saved. Never fails it: if the gateway
// can't be reached, a late payment is still recorded (and logged), and the
// admin can refund it from the closed order.
const closeOpenPaymentsAfterCancel = async (vendorId, orderId) => {
    try {
        const closed = await closeOpenPaymentsForOrder(vendorId, orderId, 'The order was cancelled.');
        if (closed.isStillOpen) {
            logger.logWarning('A cancelled order still has an open payment link', {
                additionalData: { vendorId: String(vendorId), orderId: String(orderId) }
            });
        }
    } catch (error) {
        logger.logException('paymentService: closeOpenPaymentsAfterCancel - Exception while closing the payment links of a cancelled order', { vendorId, error });
    }
};

// Call BEFORE changing an order's total: an open payment page would still
// charge the old amount. Refuses the change when the customer paid after all,
// or when the page can't be closed right now.
const closeOpenPaymentsBeforeTotalChange = async (vendorId, orderId) => {
    try {
        const closed = await closeOpenPaymentsForOrder(vendorId, orderId, 'The order total changed.');
        if (closed.isPaid) {
            return common.returnResult(false, 409, 'The customer has just paid for this order online, so its total can no longer change.');
        }
        if (closed.isStillOpen) {
            return common.returnResult(false, 502, "This order has an open online payment link that couldn't be cancelled. Please try again in a moment.");
        }
        return common.returnResult(true, 200, 'No open payment link for this order.');
    } catch (err) {
        throw err;
    }
};

// Call BEFORE the order moves to another way of paying (the customer picks Cash
// on Delivery or QR / bank transfer, the admin picks Payment at Delivery): a
// payment page left open could still be paid on top of it.
const closeOpenPaymentsBeforeMethodChange = async (vendorId, orderId, isByAdmin = false) => {
    try {
        const closed = await closeOpenPaymentsForOrder(vendorId, orderId, 'Another payment method was chosen.');
        if (closed.isPaid) {
            return common.returnResult(false, 409, 'This order has already been paid.');
        }
        if (closed.isStillOpen) {
            return common.returnResult(false, 502, isByAdmin
                ? "This order has an open online payment link that couldn't be cancelled. Please try again in a moment."
                : "Your earlier online payment page is still open and couldn't be closed. Please try again in a moment.");
        }
        return common.returnResult(true, 200, 'No open payment link for this order.');
    } catch (err) {
        throw err;
    }
};

// Takes the order's "payment being started" lock (Order.payment.initiateLockUntil)
// atomically. Returns the locked order with its lock time, or null when another
// request holds it.
const acquireInitiateLock = async (vendorId, orderId) => {
    try {
        const now = new Date();
        const lockUntil = new Date(now.getTime() + PAYMENT_INITIATE_LOCK_MS);
        const order = await Order.findOneAndUpdate(
            {
                _id: orderId,
                vendorId,
                $or: [{ 'payment.initiateLockUntil': null }, { 'payment.initiateLockUntil': { $lte: now } }]
            },
            { $set: { 'payment.initiateLockUntil': lockUntil } },
            { returnDocument: 'after' }
        );
        return order ? { order, lockUntil } : null;
    } catch (err) {
        throw err;
    }
};

// Releases the lock - only this request's own (a lock that expired and was
// taken by another request is left alone).
const releaseInitiateLock = async (vendorId, orderId, lockUntil) => {
    try {
        await Order.updateOne(
            { _id: orderId, vendorId, 'payment.initiateLockUntil': lockUntil },
            { $set: { 'payment.initiateLockUntil': null } }
        );
    } catch (err) {
        throw err;
    }
};

const initiateOnlinePayment = async (vendorId, userId, orderId, vendorDomain, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        const found = await Order.exists({ _id: orderId, vendorId, userId, status: { $ne: 'D' } });
        if (!found) {
            return common.returnResult(false, 404, 'Order not found.');
        }

        // One start at a time per order: two quick "Pay Now" clicks (or two
        // tabs) can never each create a payable gateway page.
        const lock = await acquireInitiateLock(vendorId, found._id);
        if (!lock) {
            logger.logInfo(0, 1, 'Payment start refused - another start is in progress for this order', { vendorId, orderId });
            return common.returnResult(false, 409, 'A payment for this order is already being started. Please wait a moment and try again.');
        }

        try {
            return await startPaymentAttempt(vendorId, userId, lock.order, vendorDomain, websiteMasterData, companyMasterData, companySettingsData);
        } finally {
            await releaseInitiateLock(vendorId, found._id, lock.lockUntil);
        }
    } catch (err) {
        throw err;
    }
};

// The body of initiateOnlinePayment - runs while the order's initiate lock is held.
const startPaymentAttempt = async (vendorId, userId, order, vendorDomain, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        const orderId = order._id;

        if (order.payment.status === 'PAID') {
            return common.returnResult(false, 409, 'This order has already been paid.');
        }

        if (['REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.payment.status)) {
            return common.returnResult(false, 409, 'This order has been refunded and can no longer be paid.');
        }

        if (order.cancelledAt) {
            return common.returnResult(false, 409, 'This order was cancelled and can no longer be paid.');
        }

        // Manual shipping not entered yet - the total is still incomplete, so
        // paying now would under-charge. Cash on delivery isn't blocked.
        if (order.shippingPriceBreakdown?.isShippingPending) {
            return common.returnResult(false, 409, 'The store has not confirmed the shipping charge for this order yet. Please pay once it is added.');
        }

        // Sits below the WebsiteMaster/CompanyMaster admin-level entitlement
        // gate (already checked in paymentController before this is called)
        // - this is the vendor's OWN on/off switch for online payment on
        // their storefront (e.g. their gateway subscription lapsed), same
        // "show" toggle convention as showAnnouncements/showBanners/
        // showReviewsToCustomers in CompanySettings.
        if (companySettingsData?.isPaymentGatewayFeatureOn === false) {
            return common.returnResult(false, 403, 'Online payment is currently unavailable for this store.');
        }

        const gatewayKey = resolvePaymentGateway(websiteMasterData, companyMasterData);
        if (!gatewayKey) {
            return common.returnResult(false, 500, 'No payment gateway is configured for this store yet. Please contact support.');
        }

        // Each vendor has their own separate gateway account (their own bank
        // account is linked on the gateway's side) - an online payment can't
        // proceed until the platform owner has entered and activated this
        // vendor's own credentials (see
        // scripts/manageVendorPaymentGatewayCredentials.js).
        const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, gatewayKey);
        if (!credentials) {
            return common.returnResult(false, 500, 'This store is not yet set up to receive online payments. Please contact support.');
        }

        const provider = paymentProviderFactory.getProvider(gatewayKey);

        // Test keys take fake payments - on the live server they would mark a
        // real order paid.
        if (isBlockedTestCredentials(provider, credentials)) {
            logger.logWarning('Payment start refused - the store has gateway TEST keys on the live server', {
                additionalData: { vendorId: String(vendorId), orderId: String(orderId), gatewayKey }
            });
            return common.returnResult(false, 403, 'Online payment is currently unavailable for this store.');
        }

        const earlier = await closeOpenAttempts(vendorId, order, provider, credentials, gatewayKey);
        if (earlier.isPaid) {
            return common.returnResult(false, 409, 'This order has already been paid.');
        }
        if (earlier.isInProgress) {
            return common.returnResult(false, 409, 'A payment for this order is already being started. Please wait a moment and try again.');
        }
        if (earlier.isStillOpen) {
            return common.returnResult(false, 502, "Your earlier online payment page is still open and couldn't be closed. Please try again in a moment.");
        }

        // Max 40 chars (Razorpay's reference_id limit) - orderNumber is short.
        const gatewayReferenceId = `PT-${order.orderNumber}-${crypto.randomBytes(4).toString('hex')}`.slice(0, 40);

        const transaction = new PaymentTransaction({
            orderId: order._id,
            userId,
            vendorId,
            gateway: gatewayKey,
            method: PAYMENT_METHODS.ONLINE,
            gatewayReferenceId,
            transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED,
            amount: order.grandTotal,
            currencyCode: order.currencyCode,
            createdBy: userId,
            updatedBy: userId
        });
        await transaction.save();

        // Encoded here (not left to the controller) since this URL is handed
        // straight to the gateway and the browser lands on it directly after
        // payment - the raw order _id must never appear in that redirect.
        // encodeURIComponent: an encoded id may contain '+', '/' or '='.
        const returnUrl = `${storefrontOrigin(vendorDomain)}${process.env.PAYMENT_RETURN_PATH || '/checkout/payment-result'}?orderId=${encodeURIComponent(common.encodeId(order._id))}`;
        const callbackUrl = `https://${vendorDomain}/api/payments/callback/${gatewayKey}`;

        // Pre-fills the gateway page (Razorpay uses it; others ignore it).
        const user = await User.findOne({ _id: userId, vendorId }).select('name email phone_no').lean();
        const customer = { name: user?.name, email: user?.email, phone: user?.phone_no };

        const sessionResult = await provider.createSession({ order, transaction, returnUrl, callbackUrl, credentials, customer });

        if (!sessionResult.isSuccess) {
            await claimTransaction(transaction, {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: sessionResult.message || 'Gateway did not return a payment session.',
                rawInitiateResponse: sessionResult.raw || null
            });
            logger.logInfo(0, 1, 'Payment gateway failed to create a session', { vendorId, orderId, gatewayKey, transactionId: transaction._id });
            return common.returnResult(false, 502, 'Unable to initiate payment with the gateway. Please try again.');
        }

        // Atomic, and only while the attempt is still open - never overwrites
        // a status another path has already set.
        const withPage = await PaymentTransaction.findOneAndUpdate(
            { _id: transaction._id, transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED },
            { $set: {
                redirectUrl: sessionResult.redirectUrl,
                gatewayTransactionRef: sessionResult.gatewayTransactionRef || null,
                rawInitiateResponse: sessionResult.raw || null
            } },
            { returnDocument: 'after' }
        );
        if (!withPage) {
            if (typeof provider.cancelSession === 'function' && sessionResult.gatewayTransactionRef) {
                await provider.cancelSession({ tranRef: sessionResult.gatewayTransactionRef, credentials });
            }
            return common.returnResult(false, 409, 'This order was just updated by the store. Please refresh it and try again.');
        }

        // The order may have been cancelled or repriced while the gateway was
        // creating the page - if so, close it instead of sending the customer there.
        const current = await Order.findOne({ _id: order._id, vendorId }).select('cancelledAt grandTotal payment.status').lean();
        if (!current || current.cancelledAt || PAID_ORDER_PAYMENT_STATUSES.includes(current.payment?.status) || !isSameAmount(current.grandTotal, transaction.amount, order.currencyDecimalPlaces)) {
            await closeOpenPaymentsForOrder(vendorId, order._id, 'The order changed while the payment was being started.');
            return common.returnResult(false, 409, 'This order was just updated by the store. Please refresh it and try again.');
        }

        const updatedOrder = await Order.findOneAndUpdate(
            { _id: order._id, vendorId, 'payment.status': { $nin: PAID_ORDER_PAYMENT_STATUSES } },
            { $set: { 'payment.method': PAYMENT_METHODS.ONLINE, 'payment.gateway': gatewayKey } },
            { returnDocument: 'after' }
        );
        if (updatedOrder) {
            notifyOrderChanged(updatedOrder, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
        }

        logger.logInfo(1, 0, 'Payment session created', {
            vendorId, orderId, gatewayKey, transactionId: transaction._id,
            gatewayReferenceId, gatewayTransactionRef: withPage.gatewayTransactionRef
        });
        return common.returnResult(true, 200, 'Payment session created successfully.', { redirectUrl: sessionResult.redirectUrl, transactionId: transaction._id });
    } catch (err) {
        throw err;
    }
};

// Why the customer can't pick another way to pay, or null when they can.
const refuseMethodChange = (order) => {
    try {
        if (order.payment.status === 'PAID') {
            return common.returnResult(false, 409, 'This order has already been paid.');
        }
        if (['REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.payment.status)) {
            return common.returnResult(false, 409, 'This order has been refunded and can no longer be paid.');
        }
        if (order.cancelledAt) {
            return common.returnResult(false, 409, 'This order was cancelled and can no longer be paid.');
        }
        // An online payment page is being created right now - it could not be
        // closed yet, so the method can't change under it.
        if (order.payment.initiateLockUntil && order.payment.initiateLockUntil > new Date()) {
            return common.returnResult(false, 409, 'An online payment for this order is being started. Please wait a moment and try again.');
        }
        return null;
    } catch (err) {
        throw err;
    }
};

const selectCashOnDelivery = async (vendorId, userId, orderId, companySettingsData = null) => {
    try {
        if (companySettingsData?.isCODFeatureOn === false) {
            return common.returnResult(false, 403, 'Cash on Delivery is not available for this store.');
        }

        let order = await Order.findOne({ _id: orderId, vendorId, userId, status: { $ne: 'D' } });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }

        const refusal = refuseMethodChange(order);
        if (refusal) {
            return refusal;
        }

        const paymentLinks = await closeOpenPaymentsBeforeMethodChange(vendorId, order._id);
        if (!paymentLinks.isSuccess) {
            return paymentLinks;
        }
        // Atomic, and only while the order is still unpaid and open - a
        // payment that arrived a moment ago is never overwritten.
        order = await Order.findOneAndUpdate(
            { _id: order._id, vendorId, cancelledAt: null, 'payment.status': { $nin: PAID_ORDER_PAYMENT_STATUSES } },
            { $set: { 'payment.method': PAYMENT_METHODS.COD, 'payment.gateway': null, updatedBy: userId } },
            { returnDocument: 'after' }
        );
        if (!order) {
            return common.returnResult(false, 409, 'This order was just updated. Please refresh it and try again.');
        }
        notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);

        logger.logInfo(1, 0, 'Cash on Delivery selected for order', { vendorId, orderId });
        return common.returnResult(true, 200, 'Cash on Delivery selected for this order.', { order });
    } catch (err) {
        throw err;
    }
};

// The gateway checkout can offer, or null: online payment granted at both
// levels (isPaymentGatewayFeatureOn), the vendor's own switch on, a gateway
// assigned, and that vendor's credentials for it saved and active.
const resolveCheckoutGateway = async (vendorId, websiteMasterData, companyMasterData, settings) => {
    try {
        if (websiteMasterData?.isPaymentGatewayFeatureOn !== true || companyMasterData?.isPaymentGatewayFeatureOn !== true) {
            return null;
        }
        if (settings?.isPaymentGatewayFeatureOn === false) {
            return null;
        }
        const gatewayKey = resolvePaymentGateway(websiteMasterData, companyMasterData);
        if (!gatewayKey) {
            return null;
        }
        const summary = await vendorPaymentGatewayCredentialsService.fetchCredentialsSummary(vendorId, gatewayKey);
        if (!summary || summary.isActive !== true || summary.status === 'D') {
            return null;
        }
        // Test keys are never offered on the live server.
        if (summary.mode === 'test' && !areTestPaymentsAllowed()) {
            return null;
        }
        return { key: gatewayKey, name: paymentRefundService.gatewayName(gatewayKey) };
    } catch (err) {
        throw err;
    }
};

// What the checkout can offer: Cash on Delivery (the two-level isCODFeatureOn
// gate) and "pay online" by QR / bank transfer, with the details the vendor
// filled in Company Settings (gated by the same two-level flag that gates
// editing them). Customer-only - the bank details are never in the public
// storefront settings.
const getCheckoutPaymentOptions = async (vendorId, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        const codCheck = await common.checkFeatureOnOrOff(vendorId, websiteMasterData, companyMasterData, 'isCODFeatureOn', 'isCODFeatureOn');
        const detailsCheck = await common.checkFeatureOnOrOff(
            vendorId, websiteMasterData, companyMasterData,
            'isShowingPaymentQRCodeAndBankDetailsFeatureOn', 'showPaymentQRCodeAndBankDetails'
        );

        const gpayCheck = await common.checkFeatureOnOrOff(
            vendorId, websiteMasterData, companyMasterData,
            'isShowingGpayNumberFeatureOn', 'showGpayNumber'
        );

        const settings = companySettingsData || {};
        // QR + bank and GPay are separate entitlements: a missing one hides only its own part.
        const scannerUrl = detailsCheck.isSuccess ? (settings.paymentScanner?.url || null) : null;
        // The store country's bank fields that are filled in: [{ key, label, value }] or null.
        const bankFields = detailsCheck.isSuccess
            ? await bankFieldTemplateService.resolveBankDetailsForDisplay(settings, {
                useIban: bankFieldTemplateService.isIbanFeatureOn(websiteMasterData, companyMasterData)
            })
            : null;
        const bank = bankFields ? { fields: bankFields } : null;
        const hasBankDetails = !!bank;
        const gpayNumber = gpayCheck.isSuccess ? (settings.gpayNumber || null) : null;
        const onlineEnabled = !!scannerUrl || hasBankDetails || !!gpayNumber;
        const gateway = await resolveCheckoutGateway(vendorId, websiteMasterData, companyMasterData, settings);

        return common.returnResult(true, 200, 'Payment options fetched successfully', {
            // WebsiteMaster + CompanyMaster entitlement AND the vendor's own CompanySettings switch.
            cod: codCheck.isSuccess && settings.isCODFeatureOn !== false,
            // Pay through the payment gateway (card / UPI / netbanking on the
            // gateway's own page) - { key, name } or null.
            gateway,
            online: onlineEnabled
                ? {
                    scannerUrl,
                    bank: hasBankDetails ? bank : null,
                    gpayNumber,
                    whatsappNumber: settings.adminWhatsappNumber || null,
                    companyName: settings.companyName || null
                }
                : null
        });
    } catch (err) {
        throw err;
    }
};

// The customer chose to pay by QR / bank transfer: records ONLINE with no
// gateway on the order (nothing is charged here - the admin confirms the money
// arrived and marks it paid). Re-checks that the vendor really offers it.
const selectManualTransfer = async (vendorId, userId, orderId, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        const options = await getCheckoutPaymentOptions(vendorId, websiteMasterData, companyMasterData, companySettingsData);
        if (!options.meta.online) {
            return common.returnResult(false, 403, 'Paying by QR / bank transfer is not available for this store.');
        }

        let order = await Order.findOne({ _id: orderId, vendorId, userId, status: { $ne: 'D' } });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }

        const refusal = refuseMethodChange(order);
        if (refusal) {
            return refusal;
        }

        const paymentLinks = await closeOpenPaymentsBeforeMethodChange(vendorId, order._id);
        if (!paymentLinks.isSuccess) {
            return paymentLinks;
        }
        // Atomic, and only while the order is still unpaid and open - a
        // payment that arrived a moment ago is never overwritten.
        order = await Order.findOneAndUpdate(
            { _id: order._id, vendorId, cancelledAt: null, 'payment.status': { $nin: PAID_ORDER_PAYMENT_STATUSES } },
            { $set: { 'payment.method': PAYMENT_METHODS.ONLINE, 'payment.gateway': null, updatedBy: userId } },
            { returnDocument: 'after' }
        );
        if (!order) {
            return common.returnResult(false, 409, 'This order was just updated. Please refresh it and try again.');
        }
        notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);

        logger.logInfo(1, 0, 'QR / bank transfer selected for order', { vendorId, orderId });
        return common.returnResult(true, 200, 'Pay by QR / bank transfer selected for this order.', { order });
    } catch (err) {
        throw err;
    }
};

// Moves a transaction out of INITIATED exactly once - two paths (the webhook
// and the customer's status check) can verify the same attempt at the same
// time; only the one that wins applies the result to the order.
const claimTransaction = async (transaction, changes) => {
    try {
        const claimed = await PaymentTransaction.findOneAndUpdate(
            { _id: transaction._id, transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED },
            { $set: changes },
            { returnDocument: 'after' }
        );
        return claimed;
    } catch (err) {
        throw err;
    }
};

// Asks the gateway what happened to one INITIATED attempt and applies it to
// the transaction and the order. Never trusts a webhook/redirect payload's
// own status fields - always the gateway's server-to-server answer.
// Returns { isPaid, isPending, result } (result = a returnResult for callers
// that answer with it).
const applyVerifiedOutcome = async (vendorId, transaction, order, provider, credentials, rawPayload, tranRefHint = null) => {
    try {
        // order is passed through so a provider whose amounts come back in
        // the smallest currency unit (e.g. Stripe's cents, Razorpay's paise)
        // can convert using this exact order's own currencyDecimalPlaces
        // snapshot - PayTabs ignores it, since its amounts are already plain decimals.
        const verifyResult = await provider.verifyTransaction({
            tranRef: transaction.gatewayTransactionRef || tranRefHint,
            cartId: transaction.gatewayReferenceId,
            credentials,
            order
        });

        if (!verifyResult.isSuccess) {
            // Couldn't ask the gateway (outage, timeout) - the attempt stays
            // open so the next webhook delivery / status check tries again.
            logger.logInfo(0, 1, 'Payment verification with the gateway failed', { vendorId, transactionId: transaction._id, message: verifyResult.message });
            return { isPaid: false, isPending: true, result: common.returnResult(false, 502, 'Unable to verify payment with the gateway.') };
        }

        // Still open at the gateway (Razorpay link not paid yet) - nothing to record.
        if (!verifyResult.isPaid && verifyResult.isPending) {
            return { isPaid: false, isPending: true, result: common.returnResult(true, 200, 'Payment not completed yet.') };
        }

        // Guard against a gateway returning a paid result for the wrong
        // amount/currency (tampered callback, mismatched profile, etc).
        if (verifyResult.isPaid && (!isSameAmount(verifyResult.amount, transaction.amount, order.currencyDecimalPlaces) || verifyResult.currencyCode !== transaction.currencyCode)) {
            const claimed = await claimTransaction(transaction, {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: 'Amount/currency mismatch between transaction and gateway verification.',
                rawCallbackResponse: rawPayload || verifyResult.raw || null
            });
            if (claimed) {
                // Never takes the paid status off an order another payment settled.
                await markOrderPaymentFailed(vendorId, order);
                await paymentAlertService.raisePaymentAlert({
                    vendorId, transaction, order, type: PAYMENT_ALERT_TYPES.AMOUNT_MISMATCH,
                    paymentRef: verifyResult.transactionRef, amount: verifyResult.amount
                });
                notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
            }
            logger.logInfo(0, 1, 'Payment amount/currency mismatch detected', {
                vendorId, orderId: order._id, transactionId: transaction._id,
                gatewayTransactionRef: transaction.gatewayTransactionRef, paymentRef: verifyResult.transactionRef
            });
            return { isPaid: false, isPending: false, result: common.returnResult(false, 502, 'Payment amount mismatch detected.') };
        }

        const claimed = await claimTransaction(transaction, verifyResult.isPaid
            ? { transactionStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS, rawCallbackResponse: rawPayload || verifyResult.raw || null }
            : {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: verifyResult.statusMessage || 'Payment not completed.',
                rawCallbackResponse: rawPayload || verifyResult.raw || null
            });
        if (!claimed) {
            return { isPaid: verifyResult.isPaid, isPending: false, result: common.returnResult(true, 200, 'Callback already processed.') };
        }
        transaction.transactionStatus = claimed.transactionStatus;

        if (verifyResult.isPaid) {
            // Atomic: only an order that isn't paid yet takes this payment. Two
            // payments verified at the same moment can't both become "the"
            // payment - the loser is raised as a duplicate below.
            const paidOrder = await Order.findOneAndUpdate(
                { _id: order._id, vendorId, 'payment.status': { $nin: PAID_ORDER_PAYMENT_STATUSES } },
                { $set: {
                    'payment.status': 'PAID',
                    'payment.method': PAYMENT_METHODS.ONLINE,
                    'payment.gateway': transaction.gateway,
                    'payment.transactionId': verifyResult.transactionRef,
                    'payment.amount': verifyResult.amount,
                    'payment.paidAt': new Date()
                } },
                { returnDocument: 'after' }
            ).lean();

            if (!paidOrder) {
                const current = await Order.findOne({ _id: order._id, vendorId }).lean();
                refreshOrder(order, current);
                if (current && current.payment?.transactionId !== verifyResult.transactionRef) {
                    // Paid twice (another attempt, or by hand) - the first payment
                    // stays on the order; the vendor refunds this one from it.
                    await paymentAlertService.raisePaymentAlert({
                        vendorId, transaction, order, type: PAYMENT_ALERT_TYPES.DUPLICATE,
                        paymentRef: verifyResult.transactionRef, amount: verifyResult.amount
                    });
                    notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
                }
                logger.logInfo(0, 1, 'Payment arrived for an order that was already paid', {
                    vendorId, orderId: order._id, transactionId: transaction._id,
                    gatewayTransactionRef: transaction.gatewayTransactionRef, paymentRef: verifyResult.transactionRef
                });
                return { isPaid: true, isPending: false, result: common.returnResult(true, 200, 'Callback processed successfully.') };
            }
            refreshOrder(order, paidOrder);
        } else {
            await markOrderPaymentFailed(vendorId, order);
        }
        notifyOrderChanged(order, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);

        // The money was taken, so it is recorded - but the vendor has to settle
        // it: the order was closed, or it now costs something else.
        if (verifyResult.isPaid && (order.cancelledAt || !isSameAmount(verifyResult.amount, order.grandTotal, order.currencyDecimalPlaces))) {
            await paymentAlertService.raisePaymentAlert({
                vendorId, transaction, order,
                type: order.cancelledAt ? PAYMENT_ALERT_TYPES.CANCELLED_ORDER : PAYMENT_ALERT_TYPES.TOTAL_MISMATCH,
                paymentRef: verifyResult.transactionRef, amount: verifyResult.amount
            });
        } else if (verifyResult.isPaid) {
            invoiceService.emailInvoiceAfterPaymentInBackground(order);
        }

        logger.logInfo(1, 0, 'Payment result recorded', {
            vendorId, orderId: order._id, transactionId: transaction._id, isPaid: verifyResult.isPaid,
            gatewayReferenceId: transaction.gatewayReferenceId,
            gatewayTransactionRef: transaction.gatewayTransactionRef,
            paymentRef: verifyResult.isPaid ? verifyResult.transactionRef : null
        });
        return { isPaid: verifyResult.isPaid, isPending: false, result: common.returnResult(true, 200, 'Callback processed successfully.') };
    } catch (err) {
        throw err;
    }
};

// A payment attempt failed: the order's payment becomes FAILED - atomically,
// and only while it isn't paid (never overwrites a payment that arrived).
const markOrderPaymentFailed = async (vendorId, order) => {
    try {
        const failedOrder = await Order.findOneAndUpdate(
            { _id: order._id, vendorId, 'payment.status': { $nin: PAID_ORDER_PAYMENT_STATUSES } },
            { $set: { 'payment.status': 'FAILED' } },
            { returnDocument: 'after' }
        ).lean();
        refreshOrder(order, failedOrder);
        return failedOrder;
    } catch (err) {
        throw err;
    }
};

// Processes a gateway callback (IPN / webhook). Deliberately never trusts the
// posted payload's own status fields - re-queries the gateway
// server-to-server via verifyTransaction before marking anything paid.
// Gateways that sign their webhooks (Razorpay) are checked against the
// vendor's webhook secret first; an unsigned/forged call changes nothing.
// Idempotent: a transaction that isn't still INITIATED is treated as
// already-processed and returns success without re-applying the result, so a
// redelivered webhook is a safe no-op instead of double-crediting the order.
// Events the app doesn't use are answered 200 so the gateway stops retrying.
const handleGatewayCallback = async (vendorId, gatewayKey, rawPayload, rawBody = null, headers = {}) => {
    try {
        const provider = paymentProviderFactory.getProvider(gatewayKey);
        const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, gatewayKey);

        if (typeof provider.verifyWebhookSignature === 'function') {
            if (!credentials) {
                logger.logInfo(0, 1, 'Payment webhook refused - no active gateway credentials', { vendorId, gatewayKey });
                return common.returnResult(false, 401, 'No active gateway credentials found for this vendor.');
            }
            const signature = provider.verifyWebhookSignature({ rawBody, headers, credentials });
            if (!signature.isSuccess) {
                logger.logWarning('Payment webhook with a bad signature refused', {
                    additionalData: { vendorId: String(vendorId), gatewayKey, message: signature.message }
                });
                return common.returnResult(false, 401, signature.message);
            }
        }

        // A redelivered event that was already processed is answered at once.
        const eventId = typeof provider.extractEventId === 'function' ? provider.extractEventId(headers) : null;
        const eventName = typeof rawPayload?.event === 'string' ? rawPayload.event.slice(0, 100) : null;
        if (eventId && await PaymentWebhookEvent.exists({ vendorId, gateway: gatewayKey, eventId })) {
            logger.logInfo(1, 0, 'Duplicate payment webhook event ignored', { vendorId, gatewayKey, eventId, event: eventName });
            return common.returnResult(true, 200, 'Event already processed.');
        }

        const result = await processGatewayEvent(vendorId, gatewayKey, provider, credentials, rawPayload);

        logger.logInfo(result.isSuccess ? 1 : 0, result.isSuccess ? 0 : 1, 'Payment webhook processed', {
            vendorId, gatewayKey, eventId, event: eventName, statusCode: result.statusCode, message: result.message
        });
        if (eventId && result.isSuccess) {
            await recordWebhookEvent(vendorId, gatewayKey, eventId, eventName, result.statusCode);
        }
        return result;
    } catch (err) {
        throw err;
    }
};

// Remembers a processed webhook event. Two deliveries finishing together both
// try to save it - the unique index keeps one, the other is not an error.
const recordWebhookEvent = async (vendorId, gatewayKey, eventId, eventName, statusCode) => {
    try {
        await PaymentWebhookEvent.create({
            vendorId, gateway: gatewayKey, eventId, event: eventName, resultStatusCode: statusCode, processedAt: new Date()
        }).catch((saveErr) => {
            if (saveErr?.code !== 11000) throw saveErr;
        });
    } catch (err) {
        throw err;
    }
};

// One signature-checked webhook event: payment pages are re-verified with the
// gateway, refunds handed to paymentRefundService, others ignored.
const processGatewayEvent = async (vendorId, gatewayKey, provider, credentials, rawPayload) => {
    try {
        const { cartId, tranRef, isIgnoredEvent, refund } = provider.extractReference(rawPayload);

        if (isIgnoredEvent) {
            return common.returnResult(true, 200, 'Event ignored.');
        }

        if (refund) {
            return await paymentRefundService.handleRefundWebhook(vendorId, gatewayKey, refund, credentials);
        }

        if (!cartId) {
            return common.returnResult(false, 400, 'Missing cart reference in callback payload.');
        }

        const transaction = await PaymentTransaction.findOne({ vendorId, gatewayReferenceId: String(cartId) });
        if (!transaction) {
            return common.returnResult(false, 404, 'Payment transaction not found.');
        }

        if (transaction.transactionStatus !== PAYMENT_TRANSACTION_STATUSES.INITIATED) {
            logger.logInfo(1, 0, 'Duplicate payment callback ignored', { vendorId, transactionId: transaction._id });
            return common.returnResult(true, 200, 'Callback already processed.');
        }

        if (!credentials) {
            await claimTransaction(transaction, {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: 'No active gateway credentials found for this vendor.'
            });
            return common.returnResult(false, 500, 'No active gateway credentials found for this vendor.');
        }

        const order = await Order.findOne({ _id: transaction.orderId, vendorId });
        if (!order) {
            await claimTransaction(transaction, {
                transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
                failureReason: 'Order not found for this transaction.'
            });
            return common.returnResult(false, 404, 'Order not found for this transaction.');
        }

        const outcome = await applyVerifiedOutcome(vendorId, transaction, order, provider, credentials, rawPayload, tranRef);
        return outcome.result;
    } catch (err) {
        throw err;
    }
};

// Background: asks the gateway about pages still open here, so a payment is
// recorded even when its webhook never came and the customer never returned.
// Only gateways that report an open page reliably (they can cancel one).
const reconcileOpenPayments = async (now = new Date()) => {
    try {
        const attempts = await PaymentTransaction.find({
            transactionStatus: PAYMENT_TRANSACTION_STATUSES.INITIATED,
            gatewayTransactionRef: { $ne: null },
            createdAt: { $lte: new Date(now - PAYMENT_RECONCILE_MIN_AGE_MS), $gte: new Date(now - PAYMENT_RECONCILE_MAX_AGE_MS) }
        }).sort({ createdAt: -1 }).limit(200);

        for (const attempt of attempts) {
            const vendorId = attempt.vendorId;
            try {
                const provider = paymentProviderFactory.getProvider(attempt.gateway);
                if (typeof provider.cancelSession !== 'function') continue;
                const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, attempt.gateway);
                const order = await Order.findOne({ _id: attempt.orderId, vendorId });
                if (!credentials || !order) continue;
                await applyVerifiedOutcome(vendorId, attempt, order, provider, credentials, null);
            } catch (error) {
                logger.logException('paymentService: reconcileOpenPayments - Exception while checking an open payment', { vendorId, error });
            }
        }
    } catch (err) {
        throw err;
    }
};

// May this unpaid online order be cancelled for not being paid? Not while the
// customer tried recently, or while a payment can't be ruled out. Closes its
// open pages on the way.
const releaseUnpaidOrderPayments = async (order, cutoff) => {
    try {
        const provider = paymentProviderFactory.getProvider(order.payment.gateway);
        if (typeof provider.cancelSession !== 'function') return false;
        if (await PaymentTransaction.exists({ vendorId: order.vendorId, orderId: order._id, createdAt: { $gt: cutoff } })) return false;
        const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(order.vendorId, order.payment.gateway);
        if (!credentials) return false;
        const closed = await closeOpenPaymentsForOrder(order.vendorId, order._id, 'The order was not paid in time.');
        return !closed.isPaid && !closed.isStillOpen;
    } catch (err) {
        throw err;
    }
};

// The customer's view of an order's payment. An attempt still open is
// checked with the gateway right here - the customer is usually back from
// the gateway page before its webhook lands, and a store whose webhook isn't
// set up still gets the right answer.
const getPaymentStatus = async (vendorId, userId, orderId) => {
    try {
        const order = await Order.findOne({ _id: orderId, vendorId, userId, status: { $ne: 'D' } });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }

        let latestTransaction = await PaymentTransaction.findOne({ vendorId, orderId }).sort({ createdAt: -1 });

        if (latestTransaction && latestTransaction.transactionStatus === PAYMENT_TRANSACTION_STATUSES.INITIATED && latestTransaction.gatewayTransactionRef) {
            const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, latestTransaction.gateway);
            if (credentials) {
                const provider = paymentProviderFactory.getProvider(latestTransaction.gateway);
                await applyVerifiedOutcome(vendorId, latestTransaction, order, provider, credentials, null);
                latestTransaction = await PaymentTransaction.findById(latestTransaction._id);
            }
        }

        const payment = order.toObject().payment;
        return common.returnResult(true, 200, 'Payment status fetched successfully.', {
            payment,
            orderNumber: order.orderNumber,
            grandTotal: order.grandTotal,
            currencyCode: order.currencyCode,
            transaction: latestTransaction
        });
    } catch (err) {
        throw err;
    }
};

// Placing an order from checkout needs a way to pay: Cash on Delivery, the
// QR / bank details / GPay, or the payment gateway. With none, the order is
// refused (409) instead of being created with no payment method - which the
// customer took for a COD order.
const checkCustomerCanPay = async (vendorId, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        const options = await getCheckoutPaymentOptions(vendorId, websiteMasterData, companyMasterData, companySettingsData);
        if (!options.isSuccess) return options;
        if (!options.meta.cod && !options.meta.online && !options.meta.gateway) {
            return common.returnResult(false, 409, "This store can't take payment right now, so the order can't be placed. Please try again later or report the problem.");
        }
        return common.returnResult(true, 200, 'A payment option is available');
    } catch (err) {
        throw err;
    }
};

// Last report time per customer ("vendorId:userId" -> ms), so one customer
// can't flood the platform owner's inbox. In memory: a restart resets it,
// which is fine for a spam guard.
const lastCheckoutIssueReportAt = new Map();

const forgetOldReports = (now, cooldownMs) => {
    try {
        for (const [key, time] of lastCheckoutIssueReportAt) {
            if (now - time >= cooldownMs) lastCheckoutIssueReportAt.delete(key);
        }
    } catch (err) {
        throw err;
    }
};

// What the server sees right now - so the email says whether the problem is
// still there, and the real error when loading the options breaks.
const describeCurrentPaymentState = async (vendorId, websiteMasterData, companyMasterData, companySettingsData) => {
    try {
        return await getCheckoutPaymentOptions(vendorId, websiteMasterData, companyMasterData, companySettingsData)
            .then((result) => {
                if (!result.isSuccess) return `Error ${result.statusCode}: ${result.message}`;
                const online = result.meta.online;
                return [
                    `COD offered: ${result.meta.cod ? 'yes' : 'no'}`,
                    `QR code: ${online?.scannerUrl ? 'yes' : 'no'}`,
                    `Bank details: ${online?.bank ? 'yes' : 'no'}`,
                    `GPay: ${online?.gpayNumber ? 'yes' : 'no'}`
                ].join(', ');
            })
            .catch((checkErr) => `Loading the payment options fails: ${checkErr?.message || checkErr}`);
    } catch (err) {
        throw err;
    }
};

/**
 * A customer reports that checkout can't offer them any way to pay (COD off
 * and the bank details could not be loaded / aren't set up). Emailed to the
 * platform owner (platformAlertService) with the store, the customer and
 * what the server sees now. One report per customer per
 * CHECKOUT_ISSUE_REPORT_COOLDOWN_MINUTES.
 *
 * @param {Object} report - { reason, errorMessage, cartTotal, itemCount, pageUrl } (validated)
 */
const reportCheckoutPaymentIssue = async (vendorId, userId, vendorData, websiteMasterData, companyMasterData, companySettingsData, report) => {
    try {
        const now = Date.now();
        const cooldownMs = CHECKOUT_ISSUE_REPORT_COOLDOWN_MINUTES * 60 * 1000;
        forgetOldReports(now, cooldownMs);
        const reportKey = `${vendorId}:${userId}`;
        if (lastCheckoutIssueReportAt.has(reportKey)) {
            return common.returnResult(false, 429, `You have already reported this problem. You can send another report after ${CHECKOUT_ISSUE_REPORT_COOLDOWN_MINUTES} minutes.`);
        }

        const user = await User.findOne({ _id: userId, vendorId })
            .select('name username email phone_no whatsapp_no country state city businessFullName trn')
            .lean();
        const location = await common.resolveLocationNames({ countryId: user?.country, stateId: user?.state, cityId: user?.city });
        const serverState = await describeCurrentPaymentState(vendorId, websiteMasterData, companyMasterData, companySettingsData);
        const storeName = companySettingsData?.companyName || vendorData?.domain || String(vendorId);

        const rows = [
            ['Store', storeName],
            ['Store domain', vendorData?.domain],
            ['Vendor id', String(vendorId)],
            ['Problem', CHECKOUT_ISSUE_REASON_TEXT[report.reason]],
            ["Error the customer's browser got", report.errorMessage],
            ['What the server sees now', serverState],
            ['Customer name', user?.name],
            ['Customer username', user?.username],
            ['Customer email', user?.email],
            ['Customer phone', user?.phone_no],
            ['Customer WhatsApp', user?.whatsapp_no],
            ['Customer location', [location.cityName || user?.city, location.stateName || user?.state, location.countryName || user?.country].filter(Boolean).join(', ')],
            ['Business name / tax number',[user?.businessFullName, user?.trn].filter(Boolean).join(' / ')],
            ['Customer id', String(userId)],
            ['Cart total shown at checkout', report.cartTotal],
            ['Items in cart', report.itemCount != null ? String(report.itemCount) : null],
            ['Page', report.pageUrl],
            ['Reported at', new Date(now).toISOString()]
        ];

        // Kept in the error log too, whether or not the email goes out.
        logger.logWarning('Checkout: customer reported that no payment option is available', {
            additionalData: { vendorId: String(vendorId), userId: String(userId), reason: report.reason, errorMessage: report.errorMessage, serverState }
        });

        const sent = await platformAlertService.sendToPlatformOwner({
            subject: `[${storeName}] Checkout problem: customer can't pay`,
            intro: `A customer of ${storeName} could not place an order: Cash on Delivery is off and no other way to pay could be shown.`,
            rows
        });
        if (!sent.isSuccess) {
            return common.returnResult(false, sent.statusCode, "Sorry, your report could not be sent right now. Please try again later or contact the store directly.");
        }

        lastCheckoutIssueReportAt.set(reportKey, now);
        return common.returnResult(true, 200, 'Thank you - the problem has been reported. Please try again later.');
    } catch (err) {
        throw err;
    }
};

module.exports = {
    initiateOnlinePayment,
    selectCashOnDelivery,
    getCheckoutPaymentOptions,
    checkCustomerCanPay,
    reportCheckoutPaymentIssue,
    selectManualTransfer,
    closeOpenPaymentsAfterCancel,
    closeOpenPaymentsBeforeTotalChange,
    closeOpenPaymentsBeforeMethodChange,
    handleGatewayCallback,
    reconcileOpenPayments,
    releaseUnpaidOrderPayments,
    getPaymentStatus
};
