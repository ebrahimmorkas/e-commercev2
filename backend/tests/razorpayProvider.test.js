// Razorpay adapter pieces that need no network: webhook signatures, webhook
// parsing, amounts in the smallest currency unit, key-id mode, and the Joi
// schema for the vendor's Razorpay keys (Company Settings).
require('dotenv').config({ quiet: true });

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const razorpayProvider = require('../services/providers/payment/razorpayProvider');
const { saveRazorpayAccountSchema } = require('../middlewares/validations/companySettingsValidations');

const sign = (body, secret) => crypto.createHmac('sha256', secret).update(body).digest('hex');

test('webhook signature: accepted only for the exact raw body and the right secret', () => {
    const secret = 'whsec_for_tests_123';
    const rawBody = Buffer.from(JSON.stringify({ event: 'payment_link.paid', payload: {} }));
    const credentials = { webhookSecret: secret };

    assert.equal(razorpayProvider.verifyWebhookSignature({ rawBody, headers: { 'x-razorpay-signature': sign(rawBody, secret) }, credentials }).isSuccess, true);
    assert.equal(razorpayProvider.verifyWebhookSignature({ rawBody, headers: { 'x-razorpay-signature': sign(rawBody, 'other-secret') }, credentials }).isSuccess, false);
    // One changed byte in the body -> refused.
    const tampered = Buffer.from(rawBody.toString().replace('paid', 'pa1d'));
    assert.equal(razorpayProvider.verifyWebhookSignature({ rawBody: tampered, headers: { 'x-razorpay-signature': sign(rawBody, secret) }, credentials }).isSuccess, false);
    // Missing header / missing secret -> refused, never thrown.
    assert.equal(razorpayProvider.verifyWebhookSignature({ rawBody, headers: {}, credentials }).isSuccess, false);
    assert.equal(razorpayProvider.verifyWebhookSignature({ rawBody, headers: { 'x-razorpay-signature': 'x' }, credentials: {} }).isSuccess, false);
});

test('extractReference: payment link events, refund events, everything else ignored', () => {
    const paid = razorpayProvider.extractReference({
        event: 'payment_link.paid',
        payload: { payment_link: { entity: { id: 'plink_1', reference_id: 'PT-ORD-1-abcd' } } }
    });
    assert.deepEqual(paid, { cartId: 'PT-ORD-1-abcd', tranRef: 'plink_1' });

    const expired = razorpayProvider.extractReference({
        event: 'payment_link.expired',
        payload: { payment_link: { entity: { id: 'plink_2', reference_id: 'PT-ORD-2-abcd' } } }
    });
    assert.equal(expired.cartId, 'PT-ORD-2-abcd');

    const refund = razorpayProvider.extractReference({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1' } } } });
    assert.equal(refund.refund.gatewayRefundRef, 'rfnd_1');
    assert.equal(refund.refund.isProcessed, true);

    const other = razorpayProvider.extractReference({ event: 'payment.captured', payload: {} });
    assert.equal(other.isIgnoredEvent, true);
    assert.equal(other.cartId, null);
});

test('createSession: amount in the smallest unit of the order currency, link fields set', async () => {
    const Razorpay = require('razorpay');
    const calls = [];
    // The adapter builds its own SDK client - the 'razorpay' module is swapped for a fake while it loads.
    const fakeClient = { paymentLink: { create: async (params) => { calls.push(params); return { id: 'plink_9', short_url: 'https://rzp.io/i/x' }; } } };
    const Module = require('module');
    const providerPath = require.resolve('../services/providers/payment/razorpayProvider');
    delete require.cache[providerPath];
    const originalLoad = Module._load;
    Module._load = function load(request, ...rest) {
        if (request === 'razorpay') {
            const Fake = function Fake() { return fakeClient; };
            Fake.validateWebhookSignature = Razorpay.validateWebhookSignature;
            return Fake;
        }
        return originalLoad.call(this, request, ...rest);
    };
    try {
        const stubbed = require('../services/providers/payment/razorpayProvider');
        const result = await stubbed.createSession({
            order: { orderNumber: 'ORD-1001', currencyDecimalPlaces: 3, shippingAddressSnapshot: { addressName: 'Home' } },
            transaction: { amount: 12.345, currencyCode: 'KWD', gatewayReferenceId: 'PT-ORD-1001-abcd' },
            returnUrl: 'https://shop.test/checkout/payment-result?orderId=x',
            credentials: { clientKey: 'rzp_test_abcdefghijklmn', serverKey: 'secretsecretsecretsecret' },
            customer: { name: 'Asha', email: 'asha@shop.test', phone: '+91 90000 00001' }
        });
        assert.equal(result.isSuccess, true);
        assert.equal(result.redirectUrl, 'https://rzp.io/i/x');
        assert.equal(result.gatewayTransactionRef, 'plink_9');
        assert.equal(calls[0].amount, 12345);
        assert.equal(calls[0].currency, 'KWD');
        assert.equal(calls[0].reference_id, 'PT-ORD-1001-abcd');
        assert.equal(calls[0].callback_method, 'get');
        assert.equal(calls[0].customer.contact, '+919000000001');
        assert.ok(calls[0].expire_by > Math.floor(Date.now() / 1000) + 15 * 60);
    } finally {
        Module._load = originalLoad;
        delete require.cache[providerPath];
    }
});

test('modeOfKeyId reads test/live from the key id', () => {
    assert.equal(razorpayProvider.modeOfKeyId('rzp_test_abcdefghijklmn'), 'test');
    assert.equal(razorpayProvider.modeOfKeyId('rzp_live_abcdefghijklmn'), 'live');
    assert.equal(razorpayProvider.modeOfKeyId('abc'), null);
});

test('saveRazorpayAccountSchema', () => {
    const validate = (body) => saveRazorpayAccountSchema.validate(body, { abortEarly: false, stripUnknown: true });

    assert.equal(validate({ keyId: 'rzp_test_abcdefghijklmn', keySecret: 'abcdefghijklmnopqrstuvwx', webhookSecret: 'my-webhook-secret' }).error, undefined);
    // Secrets may be left empty to keep the saved ones.
    assert.equal(validate({ keyId: 'rzp_live_abcdefghijklmn', keySecret: '', webhookSecret: '' }).error, undefined);
    // Unknown fields are dropped.
    assert.equal(validate({ keyId: 'rzp_live_abcdefghijklmn', isActive: true }).value.isActive, undefined);

    assert.ok(validate({}).error, 'Key ID is required');
    assert.ok(validate({ keyId: 'pk_live_abcdefghijklmn' }).error, 'not a Razorpay key id');
    assert.ok(validate({ keyId: 'rzp_test_abc' }).error, 'too short');
    assert.ok(validate({ keyId: 'rzp_test_abcdefghijklmn', keySecret: 'short' }).error, 'secret too short');
    assert.ok(validate({ keyId: 'rzp_test_abcdefghijklmn', keySecret: 'has spaces in it here!!' }).error, 'secret with symbols');
    assert.ok(validate({ keyId: 'rzp_test_abcdefghijklmn', webhookSecret: 'abc' }).error, 'webhook secret too short');
    assert.ok(validate({ keyId: 'rzp_test_abcdefghijklmn', webhookSecret: 'has a space' }).error, 'webhook secret with spaces');
});

test('verifyTransaction: a paid link counts only with a captured payment', async () => {
    const Module = require('module');
    const Razorpay = require('razorpay');
    const providerPath = require.resolve('../services/providers/payment/razorpayProvider');
    let link = null;
    const fakeClient = { paymentLink: { fetch: async () => link } };
    delete require.cache[providerPath];
    const originalLoad = Module._load;
    Module._load = function load(request, ...rest) {
        if (request === 'razorpay') {
            const Fake = function Fake() { return fakeClient; };
            Fake.validateWebhookSignature = Razorpay.validateWebhookSignature;
            return Fake;
        }
        return originalLoad.call(this, request, ...rest);
    };
    try {
        const stubbed = require('../services/providers/payment/razorpayProvider');
        const args = { tranRef: 'plink_1', credentials: { clientKey: 'k', serverKey: 's' }, order: { currencyDecimalPlaces: 2 } };

        link = { id: 'plink_1', status: 'paid', amount: 10000, amount_paid: 10000, currency: 'INR', payments: [{ payment_id: 'pay_1', status: 'captured' }] };
        const paid = await stubbed.verifyTransaction(args);
        assert.equal(paid.isSuccess, true);
        assert.equal(paid.isPaid, true);
        assert.equal(paid.transactionRef, 'pay_1');
        assert.equal(paid.amount, 100);

        link = { id: 'plink_1', status: 'paid', amount: 10000, amount_paid: 10000, currency: 'INR', payments: [{ payment_id: 'pay_1', status: 'authorized' }] };
        const notCaptured = await stubbed.verifyTransaction(args);
        assert.equal(notCaptured.isSuccess, false, 'left open, checked again later');
        assert.equal(notCaptured.isPaid, false);
    } finally {
        Module._load = originalLoad;
        delete require.cache[providerPath];
    }
});

test('extractEventId and isTestCredentials', () => {
    assert.equal(razorpayProvider.extractEventId({ 'x-razorpay-event-id': 'evt_123' }), 'evt_123');
    assert.equal(razorpayProvider.extractEventId({}), null);
    assert.equal(razorpayProvider.isTestCredentials({ credentials: { clientKey: 'rzp_test_abcdefghijklmn' } }), true);
    assert.equal(razorpayProvider.isTestCredentials({ credentials: { clientKey: 'rzp_live_abcdefghijklmn' } }), false);
});

test('areTestPaymentsAllowed follows NODE_ENV', () => {
    const { areTestPaymentsAllowed } = require('../services/paymentGatewayResolver');
    const original = process.env.NODE_ENV;
    try {
        process.env.NODE_ENV = 'production';
        assert.equal(areTestPaymentsAllowed(), false);
        process.env.NODE_ENV = 'development';
        assert.equal(areTestPaymentsAllowed(), true);
    } finally {
        process.env.NODE_ENV = original;
    }
});
