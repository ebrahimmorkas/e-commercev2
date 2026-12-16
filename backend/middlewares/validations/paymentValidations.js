const Joi = require('joi');
const common = require('../../utils/common');
const { VALID_PAYMENT_GATEWAYS } = require('../../constants/paymentGatewayConstants');
const {
    CHECKOUT_ISSUE_REASONS,
    CHECKOUT_ISSUE_MESSAGE_MAX_LENGTH,
    CHECKOUT_ISSUE_TOTAL_MAX_LENGTH,
    CHECKOUT_ISSUE_PAGE_URL_MAX_LENGTH
} = require('../../constants/checkoutIssueConstants');

// orderId is common.encodeId-encoded (see orderController.js's
// formatOrderForResponse), decoded via common.decodeId in
// paymentController.js. Checked here that it really decodes to an ObjectId -
// a tampered / garbage id is a 400, never a server error.
const objectId = () => Joi.string().trim().min(1).max(200)
    .custom((value, helpers) => {
        const decoded = common.tryDecodeId(value);
        return decoded && /^[a-f0-9]{24}$/i.test(decoded) ? value : helpers.error('any.invalid');
    })
    .messages({
        'string.min': '{{#label}} must be a valid id.',
        'string.max': '{{#label}} must be a valid id.',
        'any.invalid': '{{#label}} must be a valid id.'
    });

const orderIdParamSchema = Joi.object({
    orderId: objectId().required().label('Order ID')
});

const refundIdParamSchema = Joi.object({
    refundId: objectId().required().label('Refund ID')
});

const transactionIdParamSchema = Joi.object({
    transactionId: objectId().required().label('Transaction ID')
});

// Rejects an unsupported gateway name at the route boundary (before the
// controller/service ever run) - keeps handleGatewayCallback from ever being
// invoked with a key paymentProviderFactory doesn't know about.
const gatewayCallbackParamSchema = Joi.object({
    gateway: Joi.string().trim().lowercase().valid(...VALID_PAYMENT_GATEWAYS).required().label('Gateway')
});

// A customer reporting that checkout offers no way to pay. Everything except
// the reason is what the customer's browser saw - shown in the email as such;
// the customer's own details are read from their account, never from here.
const reportCheckoutIssueSchema = Joi.object({
    reason: Joi.string().valid(...Object.values(CHECKOUT_ISSUE_REASONS)).required().label('Reason'),
    errorMessage: Joi.string().trim().max(CHECKOUT_ISSUE_MESSAGE_MAX_LENGTH).allow('', null).default(null).label('Error message'),
    cartTotal: Joi.string().trim().max(CHECKOUT_ISSUE_TOTAL_MAX_LENGTH).allow('', null).default(null).label('Cart total'),
    itemCount: Joi.number().integer().min(0).max(100000).allow(null).default(null).label('Item count'),
    pageUrl: Joi.string().trim().max(CHECKOUT_ISSUE_PAGE_URL_MAX_LENGTH).uri({ scheme: ['http', 'https'] }).allow('', null).default(null).label('Page')
});

module.exports = {
    reportCheckoutIssueSchema,
    orderIdParamSchema,
    refundIdParamSchema,
    transactionIdParamSchema,
    gatewayCallbackParamSchema
};
