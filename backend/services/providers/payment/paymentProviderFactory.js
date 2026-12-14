const paytabsProvider = require('./paytabsProvider');
const stripeProvider = require('./stripeProvider');
const razorpayProvider = require('./razorpayProvider');
const { PAYMENT_GATEWAYS } = require('../../../constants/paymentGatewayConstants');

// Every payment provider adapter implements the same interface:
//   createSession({ order, transaction, returnUrl, callbackUrl, credentials }) -> Promise<{ isSuccess, redirectUrl, gatewayTransactionRef, raw }>
//   verifyTransaction({ tranRef, cartId, credentials, order }) -> Promise<{ isSuccess, isPaid, transactionRef, amount, currencyCode, raw }>
//   extractReference(payload) -> { cartId, tranRef, isIgnoredEvent?, refund? }
//   refund({ paymentRef, amount, order, credentials, idempotencyKey, note }) -> Promise<{ isSuccess, refundStatus, gatewayRefundRef, message, raw }>
// Optional (only some gateways have them - callers check before calling):
//   verifyWebhookSignature({ rawBody, headers, credentials }) -> { isSuccess, message }
//   cancelSession({ tranRef, credentials }) -> Promise<{ isSuccess }>
//   fetchRefund({ gatewayRefundRef, credentials }) -> Promise<{ isSuccess, refundStatus }>
//   findRefund({ paymentRef, idempotencyKey, credentials }) -> Promise<{ isSuccess, found, refundStatus, gatewayRefundRef }>
//   testCredentials({ credentials }) -> Promise<{ isSuccess, message }>
const providers = {
    [PAYMENT_GATEWAYS.PAYTABS]: paytabsProvider,
    [PAYMENT_GATEWAYS.STRIPE]: stripeProvider,
    [PAYMENT_GATEWAYS.RAZORPAY]: razorpayProvider
};

const getProvider = (gatewayKey) => {
    const provider = providers[gatewayKey];
    if (!provider) {
        throw new Error(`Unsupported payment gateway: ${gatewayKey}`);
    }
    return provider;
};

module.exports = {
    getProvider
};
