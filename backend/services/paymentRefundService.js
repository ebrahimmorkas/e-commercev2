const Order = require('../models/Order');
const OrderReturn = require('../models/OrderReturn');
const OrderExchange = require('../models/OrderExchange');
const PaymentTransaction = require('../models/PaymentTransaction');
const { notifyOrderChanged } = require('./orderRealtimeService');
const { ORDER_NOTIFICATION_TYPES } = require('../constants/orderRealtimeConstants');
const { RESERVED_STEP_CODES } = require('../constants/orderStepConstants');
const PaymentRefund = require('../models/PaymentRefund');
const paymentProviderFactory = require('./providers/payment/paymentProviderFactory');
const vendorPaymentGatewayCredentialsService = require('./vendorPaymentGatewayCredentialsService');
const { PAYMENT_REFUND_STATUSES, PAYMENT_REFUND_SOURCES, PAYMENT_ALERT_TYPES, PAYMENT_GATEWAYS } = require('../constants/paymentGatewayConstants');
const logger = require('../utils/logger');
const common = require('../utils/common');

/*
|--------------------------------------------------------------------------
| REFUNDS THROUGH THE PAYMENT GATEWAY
|--------------------------------------------------------------------------
| When an order paid through a gateway (Razorpay, Stripe, PayTabs) is
| refunded - the whole order (Refund step), a return marked Refunded, or an
| exchange into something cheaper - the money is sent back through the same
| gateway, on the vendor's own account. Cash on Delivery and QR / bank
| transfer orders have no gateway payment and stay refunded by hand.
|
| The gateway is called BEFORE the order / return / exchange changes: if it
| refuses, nothing changes and the admin sees why.
|
| One PaymentRefund per refund, unique by idempotencyKey, so a repeated click
| or a crash between the gateway call and the save never refunds twice:
|   PROCESSED / PENDING  -> already done, returned as is
|   FAILED               -> asked again (a new attempt)
|   INITIATED            -> the gateway's answer was lost: looked up at the
|                           gateway first (Razorpay), replayed with the same
|                           idempotency key (Stripe), or left for the admin to
|                           check (PayTabs)
|
| This service never saves the Order - callers apply the refunded amount
| (applyRefundToPayment / recordRefundOnOrder) together with their own change.
*/

const GATEWAY_NAMES = {
    [PAYMENT_GATEWAYS.RAZORPAY]: 'Razorpay',
    [PAYMENT_GATEWAYS.STRIPE]: 'Stripe',
    [PAYMENT_GATEWAYS.PAYTABS]: 'PayTabs'
};

const REFUNDABLE_PAYMENT_STATUSES = ['PAID', 'PARTIALLY_REFUNDED'];

const gatewayName = (gateway) => {
    try {
        return GATEWAY_NAMES[gateway] || gateway;
    } catch (err) {
        throw err;
    }
};

const roundTo = (amount, decimalPlaces) => {
    try {
        const factor = 10 ** decimalPlaces;
        return Math.round(Number(amount || 0) * factor) / factor;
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

// Was this order paid through a gateway, so a refund has to go back through it?
const isGatewayPaid = (order) => {
    try {
        return !!order?.payment?.gateway
            && !!order?.payment?.transactionId
            && REFUNDABLE_PAYMENT_STATUSES.includes(order?.payment?.status);
    } catch (err) {
        throw err;
    }
};

// What is still left to give back of the gateway payment.
const remainingRefundable = (order) => {
    try {
        const decimalPlaces = decimalPlacesOf(order);
        const paid = Number(order?.payment?.amount || 0);
        const refunded = Number(order?.payment?.refundedAmount || 0);
        return Math.max(0, roundTo(paid - refunded, decimalPlaces));
    } catch (err) {
        throw err;
    }
};

const buildIdempotencyKey = (source, sourceId, order) => {
    try {
        return `${source}:${sourceId}:${order.payment.transactionId}`.slice(0, 200);
    } catch (err) {
        throw err;
    }
};

const noGatewayRefund = (message) => {
    try {
        return common.returnResult(true, 200, message, { isGatewayRefund: false, amount: 0, refund: null });
    } catch (err) {
        throw err;
    }
};

const doneResult = (refund, message) => {
    try {
        return common.returnResult(true, 200, message, { isGatewayRefund: true, amount: refund.amount, refund });
    } catch (err) {
        throw err;
    }
};

// Saves the gateway's answer onto the PaymentRefund.
const applyGatewayAnswer = async (refund, answer) => {
    try {
        refund.refundStatus = answer.refundStatus || PAYMENT_REFUND_STATUSES.PENDING;
        refund.gatewayRefundRef = answer.gatewayRefundRef || refund.gatewayRefundRef;
        refund.rawResponse = answer.raw || null;
        refund.failureReason = refund.refundStatus === PAYMENT_REFUND_STATUSES.FAILED ? (answer.message || 'The gateway reported the refund as failed.') : null;
        refund.processedAt = refund.refundStatus === PAYMENT_REFUND_STATUSES.PROCESSED ? new Date() : refund.processedAt;
        await refund.save();
        return refund;
    } catch (err) {
        throw err;
    }
};

// A refund whose gateway answer was lost (still INITIATED). Returns
// { settled: true, refund } when the gateway shows what happened, or
// { settled: false, retry: true } when it is safe to ask again, or a
// returnResult to stop with.
const settleLostAnswer = async (refund, provider, credentials) => {
    try {
        if (refund.gateway === PAYMENT_GATEWAYS.STRIPE) {
            // Same attempt = same Idempotency-Key: Stripe returns the refund it made, if any.
            return { settled: false, retry: true, sameAttempt: true };
        }
        if (typeof provider.findRefund === 'function') {
            const lookup = await provider.findRefund({
                paymentRef: refund.gatewayPaymentRef,
                idempotencyKey: `${refund._id}-${refund.attempts}`,
                credentials
            });
            if (!lookup.isSuccess) {
                return { stop: common.returnResult(false, 502, `Could not check ${gatewayName(refund.gateway)} for an earlier refund: ${lookup.message}`) };
            }
            if (lookup.found) {
                return { settled: true, refund: await applyGatewayAnswer(refund, lookup) };
            }
            return { settled: false, retry: true, sameAttempt: false };
        }
        return {
            stop: common.returnResult(false, 409, `A refund of this was sent to ${gatewayName(refund.gateway)} on ${refund.updatedAt.toISOString().slice(0, 10)} but its answer never arrived. Please check your ${gatewayName(refund.gateway)} dashboard before refunding again.`)
        };
    } catch (err) {
        throw err;
    }
};

/**
 * Sends money back to the customer through the gateway the order was paid
 * with. Does not save the Order.
 *
 * @param {Object} params
 * @param {ObjectId} params.vendorId
 * @param {ObjectId} params.adminUserId
 * @param {Object} params.order - the Order document (payment read from it)
 * @param {string} params.source - PAYMENT_REFUND_SOURCES
 * @param {ObjectId} params.sourceId - the Order / OrderReturn / OrderExchange _id
 * @param {number} [params.amount] - leave out for everything still refundable
 * @param {string} [params.note]
 * @returns meta { isGatewayRefund, amount, refund }
 */
const refundThroughGateway = async ({ vendorId, adminUserId, order, source, sourceId, amount, note = null }) => {
    try {
        if (!isGatewayPaid(order)) {
            return noGatewayRefund('This order was not paid through a payment gateway - refund it by hand.');
        }

        const gateway = order.payment.gateway;
        const decimalPlaces = decimalPlacesOf(order);
        const idempotencyKey = buildIdempotencyKey(source, sourceId, order);
        let refund = await PaymentRefund.findOne({ vendorId, idempotencyKey });

        if (refund && [PAYMENT_REFUND_STATUSES.PROCESSED, PAYMENT_REFUND_STATUSES.PENDING].includes(refund.refundStatus)) {
            const done = doneResult(refund, `Already refunded through ${gatewayName(gateway)}.`);
            done.meta.isAlreadyDone = true;
            return done;
        }

        const credentials = await vendorPaymentGatewayCredentialsService.fetchDecryptedCredentials(vendorId, gateway);
        if (!credentials) {
            return common.returnResult(false, 409, `Your ${gatewayName(gateway)} account is not set up any more, so the money can't be sent back automatically. Add it again in Company Settings > Payment & Bank, then refund.`);
        }
        const provider = paymentProviderFactory.getProvider(gateway);

        let sameAttempt = false;
        if (refund && refund.refundStatus === PAYMENT_REFUND_STATUSES.INITIATED) {
            const settled = await settleLostAnswer(refund, provider, credentials);
            if (settled.stop) return settled.stop;
            if (settled.settled) {
                return settled.refund.refundStatus === PAYMENT_REFUND_STATUSES.FAILED
                    ? common.returnResult(false, 502, `${gatewayName(gateway)} refused the refund: ${settled.refund.failureReason}`)
                    : doneResult(settled.refund, `Refunded through ${gatewayName(gateway)}.`);
            }
            sameAttempt = settled.sameAttempt === true;
        }

        const refundAmount = refund
            ? refund.amount
            : roundTo(amount === undefined || amount === null ? remainingRefundable(order) : Math.min(Number(amount), remainingRefundable(order)), decimalPlaces);
        if (!(refundAmount > 0)) {
            return remainingRefundable(order) > 0
                ? noGatewayRefund('Nothing to refund.')
                : common.returnResult(false, 409, `The whole ${gatewayName(gateway)} payment of this order has already been refunded.`);
        }

        if (!refund) {
            refund = new PaymentRefund({
                vendorId,
                orderId: order._id,
                source,
                sourceId,
                idempotencyKey,
                gateway,
                gatewayPaymentRef: order.payment.transactionId,
                amount: refundAmount,
                currencyCode: order.currencyCode,
                note: note ? String(note).slice(0, 500) : null,
                attempts: 1,
                refundStatus: PAYMENT_REFUND_STATUSES.INITIATED,
                createdBy: adminUserId,
                updatedBy: adminUserId
            });
            const created = await refund.save().then(() => true, (saveErr) => {
                if (saveErr?.code === 11000) return false;
                throw saveErr;
            });
            if (!created) {
                return common.returnResult(false, 409, 'This refund is already being processed. Please refresh in a moment.');
            }
        } else {
            // Only one retry at a time: move FAILED/INITIATED -> INITIATED atomically.
            const claimed = await PaymentRefund.findOneAndUpdate(
                { _id: refund._id, refundStatus: refund.refundStatus, attempts: refund.attempts },
                {
                    $set: { refundStatus: PAYMENT_REFUND_STATUSES.INITIATED, failureReason: null, updatedBy: adminUserId },
                    $inc: { attempts: sameAttempt ? 0 : 1 }
                },
                { returnDocument: 'after' }
            );
            if (!claimed) {
                return common.returnResult(false, 409, 'This refund is already being processed. Please refresh in a moment.');
            }
            refund = claimed;
        }

        const answer = await provider.refund({
            paymentRef: refund.gatewayPaymentRef,
            amount: refund.amount,
            order,
            credentials,
            idempotencyKey: `${refund._id}-${refund.attempts}`,
            note: refund.note || `Refund for order ${order.orderNumber}`
        });

        if (!answer.isSuccess) {
            await applyGatewayAnswer(refund, { ...answer, refundStatus: PAYMENT_REFUND_STATUSES.FAILED });
            logger.logInfo(0, 1, 'Gateway refused a refund', { vendorId, orderId: order._id, gateway, source, refundId: refund._id });
            return common.returnResult(false, 502, `${gatewayName(gateway)} refused the refund: ${answer.message}`);
        }

        await applyGatewayAnswer(refund, answer);
        if (refund.refundStatus === PAYMENT_REFUND_STATUSES.FAILED) {
            return common.returnResult(false, 502, `${gatewayName(gateway)} refused the refund: ${refund.failureReason}`);
        }

        logger.logInfo(1, 0, 'Refund sent through gateway', { vendorId, orderId: order._id, gateway, source, refundId: refund._id, refundStatus: refund.refundStatus, gatewayPaymentRef: refund.gatewayPaymentRef, gatewayRefundRef: refund.gatewayRefundRef, amount: refund.amount });
        return doneResult(refund, refund.refundStatus === PAYMENT_REFUND_STATUSES.PROCESSED
            ? `Refunded through ${gatewayName(gateway)}.`
            : `Refund sent to ${gatewayName(gateway)} - the money usually reaches the customer in 5-7 working days.`);
    } catch (err) {
        throw err;
    }
};

// Adds a gateway refund to order.payment in memory (the caller saves the order).
const applyRefundToPayment = (order, amount) => {
    try {
        if (!(amount > 0)) return order;
        const decimalPlaces = decimalPlacesOf(order);
        const refunded = roundTo(Number(order.payment.refundedAmount || 0) + Number(amount), decimalPlaces);
        order.payment.refundedAmount = refunded;
        order.payment.refundedAt = new Date();
        order.payment.status = refunded >= roundTo(order.payment.amount, decimalPlaces) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        return order;
    } catch (err) {
        throw err;
    }
};

// Sets payment.status from the refunded total just written - only if no other
// refund changed the total in between (that one sets the status itself).
const syncRefundStatus = async (vendorId, savedOrder) => {
    try {
        if (!savedOrder) return null;
        const decimalPlaces = decimalPlacesOf(savedOrder);
        const refunded = Math.max(0, roundTo(savedOrder.payment.refundedAmount, decimalPlaces));
        const status = refunded <= 0
            ? 'PAID'
            : (refunded >= roundTo(savedOrder.payment.amount, decimalPlaces) ? 'REFUNDED' : 'PARTIALLY_REFUNDED');
        return await Order.findOneAndUpdate(
            { _id: savedOrder._id, vendorId, 'payment.refundedAmount': savedOrder.payment.refundedAmount },
            { $set: { 'payment.refundedAmount': refunded, 'payment.status': status } },
            { returnDocument: 'after' }
        );
    } catch (err) {
        throw err;
    }
};

// Same as applyRefundToPayment but saved straight to the order (for returns
// and exchanges, which don't otherwise save the Order document). $inc, so two
// refunds recorded at the same moment both count.
const recordRefundOnOrder = async (vendorId, orderId, amount) => {
    try {
        if (!(amount > 0)) return null;
        const saved = await Order.findOneAndUpdate(
            { _id: orderId, vendorId },
            { $inc: { 'payment.refundedAmount': Number(amount) }, $set: { 'payment.refundedAt': new Date() } },
            { returnDocument: 'after' }
        ).lean();
        if (!saved) return null;
        return (await syncRefundStatus(vendorId, saved)) || await Order.findOne({ _id: orderId, vendorId });
    } catch (err) {
        throw err;
    }
};

// A Razorpay refund webhook (refund.processed / refund.failed): the payload
// is never trusted alone - the refund is fetched from Razorpay.
const handleRefundWebhook = async (vendorId, gateway, refundInfo, credentials) => {
    try {
        if (!refundInfo?.gatewayRefundRef) {
            return common.returnResult(true, 200, 'Refund event without a refund id ignored.');
        }
        const refund = await PaymentRefund.findOne({ vendorId, gateway, gatewayRefundRef: refundInfo.gatewayRefundRef });
        if (!refund) {
            // e.g. a refund the vendor made by hand in their Razorpay Dashboard.
            return common.returnResult(true, 200, 'Refund not made by this store - ignored.');
        }
        const provider = paymentProviderFactory.getProvider(gateway);
        if (typeof provider.fetchRefund !== 'function') {
            return common.returnResult(true, 200, 'Refund event ignored.');
        }
        const current = await provider.fetchRefund({ gatewayRefundRef: refund.gatewayRefundRef, credentials });
        if (!current.isSuccess) {
            return common.returnResult(false, 502, 'Unable to verify the refund with the gateway.');
        }
        if (current.refundStatus === refund.refundStatus) {
            return common.returnResult(true, 200, 'Refund already up to date.');
        }
        // An extra payment sent back was never counted on the order.
        const wasCounted = refund.refundStatus !== PAYMENT_REFUND_STATUSES.FAILED && refund.source !== PAYMENT_REFUND_SOURCES.DUPLICATE;

        // Atomic: of two deliveries of the same event processed together,
        // only the one that moves the refund out of its old status goes on -
        // so a failed refund is taken off the order exactly once.
        const isFailed = current.refundStatus === PAYMENT_REFUND_STATUSES.FAILED;
        const claimed = await PaymentRefund.findOneAndUpdate(
            { _id: refund._id, vendorId, refundStatus: refund.refundStatus },
            { $set: {
                refundStatus: current.refundStatus,
                rawResponse: current.raw || null,
                failureReason: isFailed ? 'The gateway could not send the money back.' : null,
                processedAt: current.refundStatus === PAYMENT_REFUND_STATUSES.PROCESSED ? new Date() : refund.processedAt
            } },
            { returnDocument: 'after' }
        );
        if (!claimed) {
            return common.returnResult(true, 200, 'Refund already up to date.');
        }

        logger.logInfo(1, 0, 'Gateway refund status updated from webhook', {
            vendorId, orderId: refund.orderId, refundId: refund._id, gateway,
            gatewayRefundRef: refund.gatewayRefundRef, from: refund.refundStatus, to: claimed.refundStatus
        });

        // A refund that was counted on the order but then failed at the gateway:
        // take it off again so the order shows the truth.
        if (wasCounted && isFailed) {
            const saved = await Order.findOneAndUpdate(
                { _id: refund.orderId, vendorId },
                { $inc: { 'payment.refundedAmount': -Number(refund.amount) } },
                { returnDocument: 'after' }
            ).lean();
            await syncRefundStatus(vendorId, saved);
            logger.logWarning('A gateway refund failed after it was accepted', {
                additionalData: { vendorId: String(vendorId), orderId: String(refund.orderId), refundId: String(refund._id), gateway }
            });
        }
        const changed = await Order.findOne({ _id: refund.orderId, vendorId });
        if (changed) notifyOrderChanged(changed, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
        return common.returnResult(true, 200, 'Refund updated.');
    } catch (err) {
        throw err;
    }
};

// Did the order / return / exchange move on as if the money had gone back? Only
// then does a failed refund need its own retry - otherwise the admin repeats
// the original action.
const hasMovedOn = async (vendorId, order, refund) => {
    try {
        if (refund.source === PAYMENT_REFUND_SOURCES.ORDER) {
            return order.currentStepCode === RESERVED_STEP_CODES.REFUNDED;
        }
        if (refund.source === PAYMENT_REFUND_SOURCES.RETURN) {
            return !!(await OrderReturn.exists({ _id: refund.sourceId, vendorId, returnStatus: 'REFUNDED' }));
        }
        if (refund.source === PAYMENT_REFUND_SOURCES.EXCHANGE) {
            return !!(await OrderExchange.exists({ _id: refund.sourceId, vendorId, exchangeStatus: 'COMPLETED' }));
        }
        return false;
    } catch (err) {
        throw err;
    }
};

// Sends a failed refund again (it failed at the gateway after being accepted).
const retryRefund = async ({ vendorId, adminUserId, refundId }) => {
    try {
        const refund = await PaymentRefund.findOne({ _id: refundId, vendorId, status: { $ne: 'D' } });
        if (!refund) {
            return common.returnResult(false, 404, 'Refund not found.');
        }
        const order = await Order.findOne({ _id: refund.orderId, vendorId });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }
        if (refund.refundStatus !== PAYMENT_REFUND_STATUSES.FAILED || !(await hasMovedOn(vendorId, order, refund))) {
            return common.returnResult(false, 409, 'This refund can\'t be sent again from here.');
        }
        if (order.payment.transactionId !== refund.gatewayPaymentRef || remainingRefundable(order) < refund.amount) {
            return common.returnResult(false, 409, 'The order\'s payment no longer covers this refund. Please check your gateway dashboard.');
        }

        const result = await refundThroughGateway({
            vendorId, adminUserId, order, source: refund.source, sourceId: refund.sourceId, note: refund.note
        });
        if (result.isSuccess && result.meta.isGatewayRefund && !result.meta.isAlreadyDone) {
            const refreshed = await recordRefundOnOrder(vendorId, order._id, result.meta.amount);
            if (refreshed) notifyOrderChanged(refreshed, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
        }
        return result;
    } catch (err) {
        throw err;
    }
};

// Sends back the second payment of an order that was paid twice. The order's
// own payment is not touched.
const refundExtraPayment = async ({ vendorId, adminUserId, transactionId }) => {
    try {
        const transaction = await PaymentTransaction.findOne({ _id: transactionId, vendorId, alertType: PAYMENT_ALERT_TYPES.DUPLICATE });
        if (!transaction) {
            return common.returnResult(false, 404, 'No extra payment found.');
        }
        const order = await Order.findOne({ _id: transaction.orderId, vendorId });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }
        return await refundThroughGateway({
            vendorId,
            adminUserId,
            // The order as it would look had this been its only payment.
            order: {
                _id: order._id,
                orderNumber: order.orderNumber,
                currencyCode: order.currencyCode,
                currencyDecimalPlaces: order.currencyDecimalPlaces,
                payment: { gateway: transaction.gateway, transactionId: transaction.alertPaymentRef, status: 'PAID', amount: transaction.alertAmount }
            },
            source: PAYMENT_REFUND_SOURCES.DUPLICATE,
            sourceId: transaction._id,
            note: `Extra payment of order ${order.orderNumber}`
        });
    } catch (err) {
        throw err;
    }
};

const isAlertResolved = (alert, order, refunds) => {
    try {
        if (alert.alertType === PAYMENT_ALERT_TYPES.DUPLICATE) {
            const sentBack = [PAYMENT_REFUND_STATUSES.PENDING, PAYMENT_REFUND_STATUSES.PROCESSED];
            return refunds.some((refund) => refund.source === PAYMENT_REFUND_SOURCES.DUPLICATE
                && String(refund.sourceId) === String(alert._id)
                && sentBack.includes(refund.refundStatus));
        }
        if (alert.alertType === PAYMENT_ALERT_TYPES.AMOUNT_MISMATCH) return false;
        if (order?.payment?.status === 'REFUNDED') return true;
        return !order?.cancelledAt && roundTo(order?.grandTotal, decimalPlacesOf(order)) === alert.alertAmount;
    } catch (err) {
        throw err;
    }
};

// The refunds of one order, newest first, and the payments the vendor still has
// to settle (admin order view).
const fetchRefundsForOrder = async (vendorId, orderId) => {
    try {
        const [order, found, alerted] = await Promise.all([
            Order.findOne({ _id: orderId, vendorId }),
            PaymentRefund.find({ vendorId, orderId, status: { $ne: 'D' } })
                .select('source sourceId gateway gatewayPaymentRef gatewayRefundRef amount currencyCode refundStatus failureReason note attempts processedAt createdAt updatedAt')
                .sort({ createdAt: -1 })
                .lean(),
            PaymentTransaction.find({ vendorId, orderId, alertType: { $ne: null } })
                .select('alertType alertPaymentRef alertAmount currencyCode createdAt')
                .sort({ createdAt: -1 })
                .lean()
        ]);

        const refunds = [];
        for (const { gatewayPaymentRef, ...refund } of found) {
            const canRetry = !!order
                && refund.refundStatus === PAYMENT_REFUND_STATUSES.FAILED
                && order.payment.transactionId === gatewayPaymentRef
                && remainingRefundable(order) >= refund.amount
                && await hasMovedOn(vendorId, order, refund);
            refunds.push({ ...refund, canRetry });
        }
        const alerts = alerted
            .filter((alert) => !isAlertResolved(alert, order, found))
            .map((alert) => ({
                _id: alert._id,
                type: alert.alertType,
                paymentRef: alert.alertPaymentRef,
                amount: alert.alertAmount,
                currencyCode: alert.currencyCode,
                createdAt: alert.createdAt
            }));
        return common.returnResult(true, 200, 'Refunds fetched successfully', { refunds, alerts });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    isGatewayPaid,
    gatewayName,
    refundThroughGateway,
    applyRefundToPayment,
    recordRefundOnOrder,
    handleRefundWebhook,
    fetchRefundsForOrder,
    retryRefund,
    refundExtraPayment
};
