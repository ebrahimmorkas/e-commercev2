const paymentService = require('../services/paymentService');
const paymentRefundService = require('../services/paymentRefundService');
const logger = require('../utils/logger.js');
const common = require('../utils/common.js');

const encodeIfPresent = (id) => (id ? common.encodeId(id) : id);

// Converts a PaymentTransaction mongoose doc into a response-safe object
// with every ObjectId field encoded.
const formatTransactionForResponse = (txnDoc) => {
    if (!txnDoc) return txnDoc;
    const txnObject = txnDoc.toObject ? txnDoc.toObject() : txnDoc;
    // The gateway's raw answers stay on the server - the customer only needs the status.
    const { rawInitiateResponse, rawCallbackResponse, ...txn } = txnObject;

    return {
        ...txn,
        _id: encodeIfPresent(txn._id),
        vendorId: encodeIfPresent(txn.vendorId),
        orderId: encodeIfPresent(txn.orderId),
        userId: encodeIfPresent(txn.userId),
        createdBy: encodeIfPresent(txn.createdBy),
        updatedBy: encodeIfPresent(txn.updatedBy),
        deletedBy: encodeIfPresent(txn.deletedBy),
        activeMarkedBy: encodeIfPresent(txn.activeMarkedBy),
        inActiveMarkedBy: encodeIfPresent(txn.inActiveMarkedBy),
    };
};

// selectCashOnDelivery returns the full updated Order - reuse the exact
// same field set orderController.js's formatOrderForResponse encodes
// (duplicated rather than shared/exported, matching how
// adminPlaceOrderController.js already duplicates its own order formatter
// in this codebase rather than the two controllers importing from each other).
const formatOrderForPaymentResponse = (orderDoc) => {
    if (!orderDoc) return orderDoc;
    const order = orderDoc.toObject ? orderDoc.toObject() : orderDoc;

    return {
        ...order,
        _id: encodeIfPresent(order._id),
        cartId: encodeIfPresent(order.cartId),
        vendorId: encodeIfPresent(order.vendorId),
        userId: encodeIfPresent(order.userId),
        orderStepMasterId: encodeIfPresent(order.orderStepMasterId),
        currentStepId: encodeIfPresent(order.currentStepId),
        currencyId: encodeIfPresent(order.currencyId),
        shippingAddressId: encodeIfPresent(order.shippingAddressId),
        billingAddressId: encodeIfPresent(order.billingAddressId),
        placedByAdminId: encodeIfPresent(order.placedByAdminId),
        assignedDeliveryAgentId: encodeIfPresent(order.assignedDeliveryAgentId),
        cancelledBy: encodeIfPresent(order.cancelledBy),
        createdBy: encodeIfPresent(order.createdBy),
        updatedBy: encodeIfPresent(order.updatedBy),
        deletedBy: encodeIfPresent(order.deletedBy),
        activeMarkedBy: encodeIfPresent(order.activeMarkedBy),
        inActiveMarkedBy: encodeIfPresent(order.inActiveMarkedBy),
        statusHistory: Array.isArray(order.statusHistory)
            ? order.statusHistory.map((entry) => ({
                ...entry,
                _id: encodeIfPresent(entry._id),
                stepId: encodeIfPresent(entry.stepId),
                changedBy: encodeIfPresent(entry.changedBy),
            }))
            : order.statusHistory,
        items: Array.isArray(order.items)
            ? order.items.map((item) => ({
                ...item,
                productId: encodeIfPresent(item.productId),
                variantId: encodeIfPresent(item.variantId),
                sizeId: encodeIfPresent(item.sizeId),
                taxBreakdown: Array.isArray(item.taxBreakdown)
                    ? item.taxBreakdown.map((tax) => ({ ...tax, taxId: encodeIfPresent(tax.taxId) }))
                    : item.taxBreakdown,
            }))
            : order.items,
    };
};

const initiateOnlinePayment = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const websiteMasterData = req.websiteMasterData;
        const companyMasterData = req.companyMasterData;
        const validityResult = await common.checkFeatureOnOrOff(vendorId, websiteMasterData, companyMasterData, 'isPaymentGatewayFeatureOn', 'isPaymentGatewayFeatureOn');
        if (!validityResult.isSuccess) {
            return common.sendError(res, validityResult.statusCode, validityResult.message);
        }

        const result = await paymentService.initiateOnlinePayment(
            vendorId, req.user._id, common.decodeId(req.params.orderId), req.vendorData?.domain,
            websiteMasterData, companyMasterData, req.companySettingsData
        );
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message, {
            ...result.meta,
            transactionId: encodeIfPresent(result.meta.transactionId),
        });
    } catch (error) {
        logger.logException('paymentController: initiateOnlinePayment - Exception while initiating online payment', { vendorId, error });
        return common.sendError(res, 500, 'Could not start the payment. Please try again.');
    }
};

const selectCashOnDelivery = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const websiteMasterData = req.websiteMasterData;
        const companyMasterData = req.companyMasterData;
        const validityResult = await common.checkFeatureOnOrOff(vendorId, websiteMasterData, companyMasterData, 'isCODFeatureOn', 'isCODFeatureOn');
        if (!validityResult.isSuccess) {
            return common.sendError(res, validityResult.statusCode, validityResult.message);
        }

        const result = await paymentService.selectCashOnDelivery(vendorId, req.user._id, common.decodeId(req.params.orderId), req.companySettingsData);
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message, { order: formatOrderForPaymentResponse(result.meta.order) });
    } catch (error) {
        logger.logException('paymentController: selectCashOnDelivery - Exception while selecting cash on delivery', { vendorId, error });
        return common.sendError(res, 500, 'Could not save your payment choice.');
    }
};

const getCheckoutPaymentOptions = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentService.getCheckoutPaymentOptions(
            vendorId, req.websiteMasterData, req.companyMasterData, req.companySettingsData
        );
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message, result.meta);
    } catch (error) {
        logger.logException('paymentController: getCheckoutPaymentOptions - Exception while fetching payment options', { vendorId, error });
        return common.sendError(res, 500, 'Could not load payment options.');
    }
};

// Checkout couldn't offer any way to pay - the customer reports it to the
// platform owner (emailed). The customer's details come from their account.
const reportCheckoutIssue = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentService.reportCheckoutPaymentIssue(
            vendorId, req.user._id, req.vendorData,
            req.websiteMasterData, req.companyMasterData, req.companySettingsData,
            req.body
        );
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message);
    } catch (error) {
        logger.logException('paymentController: reportCheckoutIssue - Exception while reporting a checkout problem', { vendorId, error });
        return common.sendError(res, 500, 'Your report could not be sent right now.');
    }
};

const selectManualTransfer = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentService.selectManualTransfer(
            vendorId, req.user._id, common.decodeId(req.params.orderId),
            req.websiteMasterData, req.companyMasterData, req.companySettingsData
        );
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message, { order: formatOrderForPaymentResponse(result.meta.order) });
    } catch (error) {
        logger.logException('paymentController: selectManualTransfer - Exception while selecting QR / bank transfer', { vendorId, error });
        return common.sendError(res, 500, 'Could not save your payment choice.');
    }
};

const getPaymentStatus = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentService.getPaymentStatus(vendorId, req.user._id, common.decodeId(req.params.orderId));
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        // payment (Order.payment, orderPaymentSchema) has no ObjectId fields
        // of its own - only transaction (a PaymentTransaction doc) needs encoding.
        return common.sendSuccess(res, result.statusCode, result.message, {
            ...result.meta,
            transaction: formatTransactionForResponse(result.meta.transaction),
        });
    } catch (error) {
        logger.logException('paymentController: getPaymentStatus - Exception while fetching payment status', { vendorId, error });
        return common.sendError(res, 500, 'Could not check the payment. Please try again.');
    }
};

// Public webhook - called server-to-server by the gateway itself, never by
// a logged-in user, so there is no req.user here. req.vendorId still comes
// from vendorDetection (this route is hit on the vendor's own domain, same
// as every other route - see server.js).
const handleGatewayCallback = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        // rawBody + headers: Razorpay signs the exact raw body (see server.js).
        const result = await paymentService.handleGatewayCallback(vendorId, req.params.gateway, req.body, req.rawBody || null, req.headers);
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message);
    } catch (error) {
        logger.logException('paymentController: handleGatewayCallback - Exception while handling gateway callback', { vendorId, error });
        return common.sendError(res, 500, 'Could not process the callback.');
    }
};

// Admin: the gateway refunds of one order (Razorpay / Stripe / PayTabs).
const getOrderRefundsAdmin = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentRefundService.fetchRefundsForOrder(vendorId, common.decodeId(req.params.orderId));
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message, {
            refunds: result.meta.refunds.map((refund) => ({
                ...refund,
                _id: encodeIfPresent(refund._id),
                sourceId: encodeIfPresent(refund.sourceId)
            })),
            alerts: result.meta.alerts.map((alert) => ({ ...alert, _id: encodeIfPresent(alert._id) }))
        });
    } catch (error) {
        logger.logException('paymentController: getOrderRefundsAdmin - Exception while fetching order refunds', { vendorId, error });
        return common.sendError(res, 500, 'Could not load the refunds.');
    }
};

// Admin: send a failed refund again.
const retryRefundAdmin = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentRefundService.retryRefund({
            vendorId, adminUserId: req.user._id, refundId: common.decodeId(req.params.refundId)
        });
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message);
    } catch (error) {
        logger.logException('paymentController: retryRefundAdmin - Exception while retrying a refund', { vendorId, error });
        return common.sendError(res, 500, 'Could not send the refund.');
    }
};

// Admin: refund the second payment of an order that was paid twice.
const refundExtraPaymentAdmin = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const result = await paymentRefundService.refundExtraPayment({
            vendorId, adminUserId: req.user._id, transactionId: common.decodeId(req.params.transactionId)
        });
        if (!result.isSuccess) {
            return common.sendError(res, result.statusCode, result.message);
        }
        return common.sendSuccess(res, result.statusCode, result.message);
    } catch (error) {
        logger.logException('paymentController: refundExtraPaymentAdmin - Exception while refunding an extra payment', { vendorId, error });
        return common.sendError(res, 500, 'Could not send the refund.');
    }
};

module.exports = {
    getOrderRefundsAdmin,
    retryRefundAdmin,
    refundExtraPaymentAdmin,
    initiateOnlinePayment,
    selectCashOnDelivery,
    getCheckoutPaymentOptions,
    reportCheckoutIssue,
    selectManualTransfer,
    getPaymentStatus,
    handleGatewayCallback
};
