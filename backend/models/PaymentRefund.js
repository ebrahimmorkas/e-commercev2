const mongoose = require('mongoose');
const {
    VALID_PAYMENT_GATEWAYS,
    VALID_PAYMENT_REFUND_STATUSES,
    VALID_PAYMENT_REFUND_SOURCES,
    PAYMENT_REFUND_STATUSES
} = require('../constants/paymentGatewayConstants');

// One document per refund sent through a payment gateway (Razorpay, Stripe,
// PayTabs) - the money going back to the customer's card/UPI/bank on the
// vendor's own gateway account. Cash on Delivery and QR / bank transfer
// orders are refunded by hand and never get one.
//
// idempotencyKey is unique per vendor: it names exactly one refund (e.g. "the
// full refund of order X's payment pay_123", "the refund of return Y"), so a
// retried admin click - or a crash between the gateway call and saving the
// order - can never send the money twice. See paymentRefundService.js.
const paymentRefundSchema = new mongoose.Schema({
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
        required: true,
        index: true
    },
    // What the refund is for: the whole order, an OrderReturn or an OrderExchange.
    source: {
        type: String,
        enum: VALID_PAYMENT_REFUND_SOURCES,
        required: true
    },
    // The Order / OrderReturn / OrderExchange _id.
    sourceId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    idempotencyKey: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200
    },
    gateway: {
        type: String,
        enum: VALID_PAYMENT_GATEWAYS,
        required: true
    },
    // The gateway's id of the original payment that is being refunded
    // (Razorpay pay_..., Stripe checkout session / payment intent, PayTabs tran_ref).
    gatewayPaymentRef: {
        type: String,
        required: true,
        trim: true
    },
    // The gateway's own id of this refund - null until the gateway answers.
    gatewayRefundRef: {
        type: String,
        trim: true,
        default: null,
        index: true
    },
    amount: {
        type: Number,
        required: true,
        min: 0
    },
    currencyCode: {
        type: String,
        required: true,
        trim: true,
        uppercase: true,
        minlength: 3,
        maxlength: 3
    },
    refundStatus: {
        type: String,
        enum: VALID_PAYMENT_REFUND_STATUSES,
        default: PAYMENT_REFUND_STATUSES.INITIATED,
        required: true
    },
    // How many times the gateway has been asked for this refund. Part of the
    // key sent to the gateway (Stripe's Idempotency-Key, Razorpay's receipt),
    // so a retry after a FAILED attempt is a new request, while a repeat of
    // an attempt whose answer was lost is the same one.
    attempts: {
        type: Number,
        min: 0,
        default: 0
    },
    // The admin's remark for the refund (shown in the gateway dashboard too).
    note: {
        type: String,
        trim: true,
        maxlength: 500,
        default: null
    },
    failureReason: {
        type: String,
        trim: true,
        default: null
    },
    rawResponse: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    processedAt: {
        type: Date,
        default: null
    },

    vendorId: {
        type: mongoose.Types.ObjectId,
        required: true,
        index: true
    },
    status: {
        type: String,
        enum: ['I', 'A', 'D'],
        default: 'A',
        required: true
    },
    createdBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    updatedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    deletedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    inActiveMarkedBy: {
        type: mongoose.Types.ObjectId,
        default: null,
        index: true
    },
    activeMarkedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    activeMarkedDate: {
        type: Date,
        default: null
    },
    inActiveMarkedDate: {
        type: Date,
        default: null
    }
}, {
    timestamps: true
});

paymentRefundSchema.index({ vendorId: 1, idempotencyKey: 1 }, { unique: true });
paymentRefundSchema.index({ vendorId: 1, orderId: 1, createdAt: -1 });

module.exports = mongoose.model('PaymentRefund', paymentRefundSchema);
