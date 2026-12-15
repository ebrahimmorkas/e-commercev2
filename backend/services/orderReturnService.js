const Order = require('../models/Order');
const OrderReturn = require('../models/OrderReturn');
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const common = require('../utils/common');
const logger = require('../utils/logger');
const { RETURN_EXCHANGE_ELIGIBLE_STEP_CODES } = require('../constants/orderStepConstants');
const cartService = require('./cartService');
const discountUsageService = require('./discountUsageService');
const paymentRefundService = require('./paymentRefundService');
const { PAYMENT_REFUND_SOURCES } = require('../constants/paymentGatewayConstants');
const { ORDER_NOTIFICATION_TYPES } = require('../constants/orderRealtimeConstants');
const { notifyOrderChanged } = require('./orderRealtimeService');

// Flattens the order's cart into its checked-out line items, then keeps
// only the ones whose live Product size still has an active return policy
// window (see common.isWithinPolicyWindow), measured from order.deliveredAt.
const resolveEligibleReturnItems = async (order, cart) => {
    try {
        const lineItems = [];
        for (const p of cart.products) {
            for (const v of p.variants) {
                for (const s of v.sizes) {
                    if (!s.isCheckedOut) continue;
                    lineItems.push({
                        productId: p.productId,
                        variantId: v.variantId,
                        sizeId: s.sizeId,
                        productName: p.productName,
                        variantName: v.variantName,
                        sizeName: s.sizeName,
                        quantity: s.quantity,
                        unitPrice: s.unitPrice
                    });
                }
            }
        }

        const productIds = [...new Set(lineItems.map((item) => item.productId.toString()))];
        const liveProducts = await Product.find({ _id: { $in: productIds } });
        const productMap = new Map(liveProducts.map((p) => [p._id.toString(), p]));

        const eligible = [];
        for (const item of lineItems) {
            const liveProduct = productMap.get(item.productId.toString());
            if (!liveProduct) continue;
            const variant = liveProduct.variants.id(item.variantId);
            if (!variant) continue;
            const size = variant.sizes.id(item.sizeId);
            if (!size) continue;
            if (common.isWithinPolicyWindow(size.return, order.deliveredAt)) {
                eligible.push(item);
            }
        }
        return eligible;
    } catch (err) {
        throw err;
    }
};

const createReturnRequest = async (vendorId, userId, orderId, payload, companyMasterData, websiteMasterData, companySettingsData) => {
    try {
        const featureCheck = await common.checkFeatureOnOrOff(
            vendorId, websiteMasterData, companyMasterData, 'isReturnFeatureOn', 'isReturnFeatureOn'
        );
        if (!featureCheck.isSuccess) {
            return common.returnResult(false, featureCheck.statusCode, featureCheck.message);
        }

        const order = await Order.findOne({ _id: orderId, vendorId, userId, status: { $ne: 'D' } });
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }

        if (!RETURN_EXCHANGE_ELIGIBLE_STEP_CODES.includes(order.currentStepCode)) {
            return common.returnResult(false, 400, 'This order is not yet eligible for a return request.');
        }

        const cart = await Cart.findById(order.cartId);
        if (!cart) {
            return common.returnResult(false, 500, 'Could not locate the original order items.');
        }

        const eligibleItems = await resolveEligibleReturnItems(order, cart);
        if (eligibleItems.length === 0) {
            return common.returnResult(false, 400, 'No items on this order are currently eligible for return.');
        }

        const fewItemsReturnOnly = companySettingsData?.fewItemsReturnOnly === true;
        let selectedItems;
        let isWholeOrderReturn;

        if (fewItemsReturnOnly) {
            const { items: requestedItems = [] } = payload;
            if (requestedItems.length === 0) {
                return common.returnResult(false, 400, 'Select at least one item to return.');
            }

            selectedItems = [];
            for (const requested of requestedItems) {
                const match = eligibleItems.find((item) =>
                    item.productId.toString() === requested.productId &&
                    item.variantId.toString() === requested.variantId &&
                    item.sizeId.toString() === requested.sizeId
                );
                if (!match) {
                    return common.returnResult(false, 400, 'One or more selected items are not eligible for return.');
                }
                selectedItems.push({ ...match, reason: requested.reason, reasonDescription: requested.reasonDescription || null });
            }
            isWholeOrderReturn = false;
        } else {
            // Whole-order mode: auto-limited to whichever items are still
            // eligible (confirmed decision) rather than blocking the whole
            // request over one expired item. One shared reason applies to
            // every item - createReturnRequestSchema only makes `reason`
            // required at the per-item level (for the fewItemsReturnOnly
            // branch above), so it must be checked here too: a request that
            // omits the top-level reason would otherwise apply `undefined`
            // to every item and fail Mongoose's own required-field
            // validation on .save() below instead of returning a clean 400.
            const { reason, reasonDescription } = payload;
            if (!reason || !reason.trim()) {
                return common.returnResult(false, 400, 'Reason is required.');
            }
            selectedItems = eligibleItems.map((item) => ({ ...item, reason, reasonDescription: reasonDescription || null }));
            isWholeOrderReturn = true;
        }

        const activeExisting = await OrderReturn.find({
            vendorId, orderId, returnStatus: { $nin: ['REJECTED', 'CANCELLED'] }
        });
        const alreadyRequestedKeys = new Set(
            activeExisting.flatMap((r) => r.items.map((item) => `${item.productId}:${item.variantId}:${item.sizeId}`))
        );
        const conflicting = selectedItems.filter((item) => alreadyRequestedKeys.has(`${item.productId}:${item.variantId}:${item.sizeId}`));
        if (conflicting.length > 0) {
            return common.returnResult(false, 409, 'A return request already exists for one or more of these items.');
        }

        const totalRefundAmount = selectedItems.reduce((sum, item) => sum + (item.unitPrice * item.quantity), 0);

        const orderReturn = new OrderReturn({
            vendorId,
            orderId,
            userId,
            isWholeOrderReturn,
            items: selectedItems,
            totalRefundAmount,
            createdBy: userId
        });
        await orderReturn.save();

        logger.logInfo(1, 0, 'Return request created', { vendorId, orderId, returnId: orderReturn._id });
        return common.returnResult(true, 201, 'Return request submitted successfully', { orderReturn });
    } catch (err) {
        throw err;
    }
};

const approveReturn = async (vendorId, adminUserId, returnId, remarks) => {
    try {
        const orderReturn = await OrderReturn.findOne({ _id: returnId, vendorId });
        if (!orderReturn) {
            return common.returnResult(false, 404, 'Return request not found.');
        }
        if (orderReturn.returnStatus !== 'REQUESTED') {
            return common.returnResult(false, 400, 'Only a requested return can be approved.');
        }

        orderReturn.returnStatus = 'APPROVED';
        orderReturn.approvedBy = adminUserId;
        orderReturn.approvedAt = new Date();
        if (remarks) orderReturn.remarks = remarks;
        orderReturn.updatedBy = adminUserId;
        await orderReturn.save();

        logger.logInfo(1, 0, 'Return request approved', { vendorId, returnId });
        return common.returnResult(true, 200, 'Return request approved', { orderReturn });
    } catch (err) {
        throw err;
    }
};

const rejectReturn = async (vendorId, adminUserId, returnId, rejectionReason) => {
    try {
        const orderReturn = await OrderReturn.findOne({ _id: returnId, vendorId });
        if (!orderReturn) {
            return common.returnResult(false, 404, 'Return request not found.');
        }
        if (!['REQUESTED', 'APPROVED'].includes(orderReturn.returnStatus)) {
            return common.returnResult(false, 400, 'This return request can no longer be rejected.');
        }

        orderReturn.returnStatus = 'REJECTED';
        orderReturn.rejectedBy = adminUserId;
        orderReturn.rejectedAt = new Date();
        orderReturn.rejectionReason = rejectionReason;
        orderReturn.updatedBy = adminUserId;
        await orderReturn.save();

        logger.logInfo(1, 0, 'Return request rejected', { vendorId, returnId });
        return common.returnResult(true, 200, 'Return request rejected', { orderReturn });
    } catch (err) {
        throw err;
    }
};

const markReturnPickedUp = async (vendorId, adminUserId, returnId) => {
    try {
        const orderReturn = await OrderReturn.findOne({ _id: returnId, vendorId });
        if (!orderReturn) {
            return common.returnResult(false, 404, 'Return request not found.');
        }
        if (orderReturn.returnStatus !== 'APPROVED') {
            return common.returnResult(false, 400, 'Only an approved return can be marked picked up.');
        }

        orderReturn.returnStatus = 'PICKED_UP';
        orderReturn.pickedUpAt = new Date();
        orderReturn.updatedBy = adminUserId;
        await orderReturn.save();

        logger.logInfo(1, 0, 'Return marked picked up', { vendorId, returnId });
        return common.returnResult(true, 200, 'Return marked as picked up', { orderReturn });
    } catch (err) {
        throw err;
    }
};

const markReturnRefunded = async (vendorId, adminUserId, returnId, companyMasterData, websiteMasterData, companySettingsData) => {
    try {
        const orderReturn = await OrderReturn.findOne({ _id: returnId, vendorId });
        if (!orderReturn) {
            return common.returnResult(false, 404, 'Return request not found.');
        }
        if (orderReturn.returnStatus !== 'PICKED_UP') {
            return common.returnResult(false, 400, 'Only a picked-up return can be marked refunded.');
        }

        // Paid through a payment gateway: the return's amount goes back through
        // it FIRST (never more than is still refundable). If the gateway
        // refuses, the return stays PICKED_UP and the admin sees why.
        const paidOrder = await Order.findOne({ _id: orderReturn.orderId, vendorId });
        const gatewayRefund = paidOrder
            ? await paymentRefundService.refundThroughGateway({
                vendorId,
                adminUserId,
                order: paidOrder,
                source: PAYMENT_REFUND_SOURCES.RETURN,
                sourceId: orderReturn._id,
                amount: orderReturn.totalRefundAmount,
                note: `Return refund for order ${paidOrder.orderNumber}`
            })
            : common.returnResult(true, 200, 'No order', { isGatewayRefund: false, amount: 0 });
        if (!gatewayRefund.isSuccess) {
            return gatewayRefund;
        }

        // Claimed atomically: of two simultaneous clicks only one adds the amounts below.
        const claimed = await OrderReturn.findOneAndUpdate(
            { _id: returnId, vendorId, returnStatus: 'PICKED_UP' },
            { $set: { returnStatus: 'REFUNDED', refundedAt: new Date(), updatedBy: adminUserId } },
            { returnDocument: 'after' }
        );
        if (!claimed) {
            return common.returnResult(false, 409, 'This return was just updated by someone else. Please refresh it.');
        }

        // Rollup onto the parent Order (see the comment on Order.refundAmount).
        const order = await Order.findOneAndUpdate(
            { _id: orderReturn.orderId, vendorId },
            { $inc: { refundAmount: orderReturn.totalRefundAmount }, $set: { refundedAt: new Date() } },
            { new: true }
        );

        if (gatewayRefund.meta.isGatewayRefund) {
            const refreshed = await paymentRefundService.recordRefundOnOrder(vendorId, orderReturn.orderId, gatewayRefund.meta.amount);
            if (refreshed) notifyOrderChanged(refreshed, ORDER_NOTIFICATION_TYPES.PAYMENT_UPDATED);
        }

        if (order) {
            await cartService.refundFreeCashForReturn(vendorId, order, orderReturn, companyMasterData, websiteMasterData, companySettingsData, adminUserId);
            // Only once the whole order has been returned and refunded.
            await discountUsageService.releaseFirstOrderDiscountsIfFullyReturned(vendorId, order);
        }

        logger.logInfo(1, 0, 'Return marked refunded', { vendorId, returnId, isGatewayRefund: gatewayRefund.meta.isGatewayRefund });
        return common.returnResult(true, 200, gatewayRefund.meta.isGatewayRefund
            ? `Return marked as refunded. ${gatewayRefund.message}`
            : 'Return marked as refunded', { orderReturn: claimed });
    } catch (err) {
        throw err;
    }
};

const fetchMyReturns = async (vendorId, userId) => {
    try {
        const orderReturns = await OrderReturn.find({ vendorId, userId, status: { $ne: 'D' } }).sort({ createdAt: -1 });
        return common.returnResult(true, 200, 'Return requests fetched successfully', { orderReturns });
    } catch (err) {
        throw err;
    }
};

const fetchAllReturnsAdmin = async (vendorId) => {
    try {
        const orderReturns = await OrderReturn.find({ vendorId, status: { $ne: 'D' } }).sort({ createdAt: -1 });
        return common.returnResult(true, 200, 'Return requests fetched successfully', { orderReturns });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    createReturnRequest,
    approveReturn,
    rejectReturn,
    markReturnPickedUp,
    markReturnRefunded,
    fetchMyReturns,
    fetchAllReturnsAdmin
};
