const mongoose = require('mongoose');
const { VALID_PAYMENT_GATEWAYS, PAYMENT_WEBHOOK_EVENT_RETENTION_SECONDS } = require('../constants/paymentGatewayConstants');

// One document per gateway webhook event that was processed successfully
// (Razorpay's X-Razorpay-Event-Id). A redelivery of the same event is answered
// "already processed" without touching any order, transaction or refund.
// Saved only after processing succeeded, so a failed attempt is still
// processed again when the gateway retries it. Removed automatically after
// PAYMENT_WEBHOOK_EVENT_RETENTION_SECONDS.
const paymentWebhookEventSchema = new mongoose.Schema({
    gateway: {
        type: String,
        enum: VALID_PAYMENT_GATEWAYS,
        required: true
    },
    eventId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    // e.g. payment_link.paid, refund.failed
    event: {
        type: String,
        trim: true,
        maxlength: 100,
        default: null
    },
    // The HTTP status the event was answered with.
    resultStatusCode: {
        type: Number,
        default: null
    },
    processedAt: {
        type: Date,
        default: Date.now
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
        default: null,
        index: true
    },
    updatedBy: {
        type: mongoose.Types.ObjectId,
        default: null,
        index: true
    },
    deletedBy: {
        type: mongoose.Types.ObjectId,
        default: null,
        index: true
    },
    inActiveMarkedBy: {
        type: mongoose.Types.ObjectId,
        default: null,
        index: true
    },
    activeMarkedBy: {
        type: mongoose.Types.ObjectId,
        default: null,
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

paymentWebhookEventSchema.index({ vendorId: 1, gateway: 1, eventId: 1 }, { unique: true });
paymentWebhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: PAYMENT_WEBHOOK_EVENT_RETENTION_SECONDS });

module.exports = mongoose.model('PaymentWebhookEvent', paymentWebhookEventSchema);
