// Razorpay payments and gateway refunds against a real MongoDB, with every
// call to Razorpay stubbed (no network): the signed webhook marking an order
// paid, the customer's status check settling an open attempt, and refunds
// (full order, return, exchange) being sent once only.
//
// Uses its own throwaway database - the MONGODB_URI database name with
// "-razorpay-test" appended - and drops it afterwards. Skipped when MongoDB
// isn't reachable.
require('dotenv').config({ quiet: true });
process.env.IS_REDIS_SERVER_ON = '0';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');

const Order = require('../models/Order');
const PaymentTransaction = require('../models/PaymentTransaction');
const PaymentRefund = require('../models/PaymentRefund');
const VendorPaymentGatewayCredentials = require('../models/VendorPaymentGatewayCredentials');
const razorpayProvider = require('../services/providers/payment/razorpayProvider');
const paymentService = require('../services/paymentService');
const paymentRefundService = require('../services/paymentRefundService');
const common = require('../utils/common');
const { PAYMENT_REFUND_SOURCES } = require('../constants/paymentGatewayConstants');

const id = () => new mongoose.Types.ObjectId();
const VENDOR = id();
const ADMIN = id();
const CUSTOMER = id();
const WEBHOOK_SECRET = 'webhook-secret-for-tests';

const testDbUri = () => {
    const uri = new URL(process.env.MONGODB_URI);
    uri.pathname = `${uri.pathname.replace(/^\//, '') || 'test'}-razorpay-test`;
    return uri.toString();
};

let connected = false;

// Stubs for the adapter's network calls - replaced per test.
const stubs = {};
const realProvider = { ...razorpayProvider };
const stub = (name, fn) => { razorpayProvider[name] = fn; stubs[name] = true; };
const restoreStubs = () => {
    Object.keys(stubs).forEach((name) => { razorpayProvider[name] = realProvider[name]; delete stubs[name]; });
};

test.before(async () => {
    try {
        await mongoose.connect(testDbUri(), { serverSelectionTimeoutMS: 3000 });
        connected = mongoose.connection.db.databaseName.endsWith('-razorpay-test');
    } catch (err) {
        connected = false;
    }
    if (!connected) return;
    await mongoose.connection.db.dropDatabase();
    await Promise.all([PaymentRefund.createIndexes(), PaymentTransaction.createIndexes(), VendorPaymentGatewayCredentials.createIndexes()]);
    await VendorPaymentGatewayCredentials.create({
        vendorId: VENDOR,
        gateway: 'razorpay',
        encryptedClientKey: common.encryptSecret('rzp_test_abcdefghijklmn'),
        encryptedServerKey: common.encryptSecret('abcdefghijklmnopqrstuvwx'),
        encryptedWebhookSecret: common.encryptSecret(WEBHOOK_SECRET),
        mode: 'test',
        isActive: true
    });
});

test.after(async () => {
    restoreStubs();
    if (connected) await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
});

test.afterEach(() => restoreStubs());

const skipUnlessDb = (t) => {
    if (!connected) t.skip('MongoDB not reachable');
    return !connected;
};

const createOrder = async (overrides = {}) => Order.create({
    orderNumber: `ORD-${crypto.randomBytes(3).toString('hex')}`,
    vendorId: VENDOR,
    userId: CUSTOMER,
    orderStepMasterId: id(),
    currentStepId: id(),
    currentStepCode: 'CANCELLED',
    currentStepName: 'Cancelled',
    currentStepSequence: 1,
    isFinalized: false,
    isPaymentAtDelivery: false,
    subtotal: 1000,
    totalDiscountAmount: 0,
    totalTaxAmount: 0,
    totalFreeCashAmount: 0,
    grandTotal: 1000,
    currencyId: id(),
    currencyCode: 'INR',
    currencySymbol: '₹',
    currencySymbolPosition: 'PREFIX',
    currencyDecimalPlaces: 2,
    // Placed by admin: no address snapshot needed for these payment-only tests.
    isPlacedByAdmin: true,
    cartId: id(),
    shippingAddressId: id(),
    isWalkInCustomer: false,
    orderPlacedAt: new Date(),
    payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PAID', transactionId: 'pay_TEST1', amount: 1000 },
    ...overrides
});

const signedWebhook = (payload) => {
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
    return { rawBody, headers: { 'x-razorpay-signature': signature } };
};

test('a partial refund, then the rest; repeating a refund never sends money twice', async (t) => {
    if (skipUnlessDb(t)) return;
    const refundCalls = [];
    stub('refund', async (args) => {
        refundCalls.push(args);
        return { isSuccess: true, refundStatus: 'PENDING', gatewayRefundRef: `rfnd_${refundCalls.length}`, raw: {} };
    });

    const order = await createOrder();
    const returnId = id();

    const partial = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order, source: PAYMENT_REFUND_SOURCES.RETURN, sourceId: returnId, amount: 300
    });
    assert.equal(partial.isSuccess, true);
    assert.equal(partial.meta.isGatewayRefund, true);
    assert.equal(partial.meta.amount, 300);
    assert.equal(refundCalls[0].paymentRef, 'pay_TEST1');

    const updated = await paymentRefundService.recordRefundOnOrder(VENDOR, order._id, 300);
    assert.equal(updated.payment.status, 'PARTIALLY_REFUNDED');
    assert.equal(updated.payment.refundedAmount, 300);

    // Same return again (double click): no second gateway call.
    const again = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order: updated, source: PAYMENT_REFUND_SOURCES.RETURN, sourceId: returnId, amount: 300
    });
    assert.equal(again.isSuccess, true);
    assert.equal(refundCalls.length, 1);

    // The whole order: only what's left (700).
    const full = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order: updated, source: PAYMENT_REFUND_SOURCES.ORDER, sourceId: order._id
    });
    assert.equal(full.isSuccess, true);
    assert.equal(full.meta.amount, 700);
    assert.equal(refundCalls.length, 2);

    // A return asking for more than is left is capped at what's left.
    const fresh = await createOrder();
    await paymentRefundService.recordRefundOnOrder(VENDOR, fresh._id, 900);
    const reloaded = await Order.findById(fresh._id);
    const capped = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order: reloaded, source: PAYMENT_REFUND_SOURCES.RETURN, sourceId: id(), amount: 500
    });
    assert.equal(capped.meta.amount, 100);
});

test('a refused refund changes nothing and can be tried again', async (t) => {
    if (skipUnlessDb(t)) return;
    let refuse = true;
    stub('refund', async () => (refuse
        ? { isSuccess: false, message: 'The refund amount is greater than the captured amount.' }
        : { isSuccess: true, refundStatus: 'PROCESSED', gatewayRefundRef: 'rfnd_ok', raw: {} }));

    const order = await createOrder();
    const first = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order, source: PAYMENT_REFUND_SOURCES.ORDER, sourceId: order._id
    });
    assert.equal(first.isSuccess, false);
    assert.equal(first.statusCode, 502);
    assert.match(first.message, /Razorpay refused the refund/);
    const failed = await PaymentRefund.findOne({ vendorId: VENDOR, orderId: order._id });
    assert.equal(failed.refundStatus, 'FAILED');

    refuse = false;
    const second = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order, source: PAYMENT_REFUND_SOURCES.ORDER, sourceId: order._id
    });
    assert.equal(second.isSuccess, true);
    const done = await PaymentRefund.findOne({ vendorId: VENDOR, orderId: order._id });
    assert.equal(done.refundStatus, 'PROCESSED');
    assert.equal(done.attempts, 2);
});

test('orders not paid through a gateway are refunded by hand (no gateway call)', async (t) => {
    if (skipUnlessDb(t)) return;
    let called = false;
    stub('refund', async () => { called = true; return { isSuccess: true }; });
    const order = await createOrder({ payment: { method: 'COD', gateway: null, status: 'PAID', amount: 1000 } });
    const result = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order, source: PAYMENT_REFUND_SOURCES.ORDER, sourceId: order._id
    });
    assert.equal(result.isSuccess, true);
    assert.equal(result.meta.isGatewayRefund, false);
    assert.equal(called, false);
});

test('signed payment_link.paid webhook marks the order paid; forged one is refused', async (t) => {
    if (skipUnlessDb(t)) return;
    stub('verifyTransaction', async () => ({
        isSuccess: true, isPaid: true, transactionRef: 'pay_WEBHOOK', amount: 1000, currencyCode: 'INR', statusMessage: 'paid', raw: {}
    }));

    const order = await createOrder({ payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PENDING', amount: 0 } });
    await PaymentTransaction.create({
        orderId: order._id, userId: CUSTOMER, vendorId: VENDOR, gateway: 'razorpay', method: 'ONLINE',
        gatewayReferenceId: 'PT-WEBHOOK-1', gatewayTransactionRef: 'plink_W1', amount: 1000, currencyCode: 'INR'
    });
    const payload = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_W1', reference_id: 'PT-WEBHOOK-1' } } } };

    const forged = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', payload, Buffer.from(JSON.stringify(payload)), { 'x-razorpay-signature': 'nope' });
    assert.equal(forged.isSuccess, false);
    assert.equal(forged.statusCode, 401);
    assert.equal((await Order.findById(order._id)).payment.status, 'PENDING');

    const { rawBody, headers } = signedWebhook(payload);
    const ok = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', payload, rawBody, headers);
    assert.equal(ok.isSuccess, true);
    const paid = await Order.findById(order._id);
    assert.equal(paid.payment.status, 'PAID');
    assert.equal(paid.payment.transactionId, 'pay_WEBHOOK');

    // Redelivered: a no-op.
    const again = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', payload, rawBody, headers);
    assert.equal(again.isSuccess, true);
    assert.equal(again.message, 'Callback already processed.');

    // An event the app doesn't use: 200, nothing changes.
    const other = { event: 'payment.captured', payload: {} };
    const signedOther = signedWebhook(other);
    const ignored = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', other, signedOther.rawBody, signedOther.headers);
    assert.equal(ignored.isSuccess, true);
    assert.equal(ignored.message, 'Event ignored.');
});

test('a paid amount that differs from the order is not accepted', async (t) => {
    if (skipUnlessDb(t)) return;
    stub('verifyTransaction', async () => ({ isSuccess: true, isPaid: true, transactionRef: 'pay_LOW', amount: 1, currencyCode: 'INR', raw: {} }));
    const order = await createOrder({ payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PENDING', amount: 0 } });
    await PaymentTransaction.create({
        orderId: order._id, userId: CUSTOMER, vendorId: VENDOR, gateway: 'razorpay', method: 'ONLINE',
        gatewayReferenceId: 'PT-MISMATCH-1', gatewayTransactionRef: 'plink_M1', amount: 1000, currencyCode: 'INR'
    });
    const payload = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_M1', reference_id: 'PT-MISMATCH-1' } } } };
    const { rawBody, headers } = signedWebhook(payload);
    const result = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', payload, rawBody, headers);
    assert.equal(result.isSuccess, false);
    assert.notEqual((await Order.findById(order._id)).payment.status, 'PAID');
});

test('status check: an open link stays open; a paid one is recorded without waiting for the webhook', async (t) => {
    if (skipUnlessDb(t)) return;
    let linkStatus = 'created';
    stub('verifyTransaction', async () => (linkStatus === 'paid'
        ? { isSuccess: true, isPaid: true, transactionRef: 'pay_STATUS', amount: 1000, currencyCode: 'INR', raw: {} }
        : { isSuccess: true, isPaid: false, isPending: true, raw: {} }));

    const order = await createOrder({ payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PENDING', amount: 0 } });
    await PaymentTransaction.create({
        orderId: order._id, userId: CUSTOMER, vendorId: VENDOR, gateway: 'razorpay', method: 'ONLINE',
        gatewayReferenceId: 'PT-STATUS-1', gatewayTransactionRef: 'plink_S1', amount: 1000, currencyCode: 'INR'
    });

    const open = await paymentService.getPaymentStatus(VENDOR, CUSTOMER, order._id);
    assert.equal(open.meta.payment.status, 'PENDING');
    assert.equal(open.meta.transaction.transactionStatus, 'INITIATED');

    linkStatus = 'paid';
    const paid = await paymentService.getPaymentStatus(VENDOR, CUSTOMER, order._id);
    assert.equal(paid.meta.payment.status, 'PAID');
    assert.equal(paid.meta.transaction.transactionStatus, 'SUCCESS');
});

test('refund webhook: a refund that later fails is taken off the order again', async (t) => {
    if (skipUnlessDb(t)) return;
    stub('refund', async () => ({ isSuccess: true, refundStatus: 'PENDING', gatewayRefundRef: 'rfnd_LATE', raw: {} }));
    stub('fetchRefund', async () => ({ isSuccess: true, refundStatus: 'FAILED', raw: {} }));

    const order = await createOrder();
    const result = await paymentRefundService.refundThroughGateway({
        vendorId: VENDOR, adminUserId: ADMIN, order, source: PAYMENT_REFUND_SOURCES.RETURN, sourceId: id(), amount: 400
    });
    assert.equal(result.isSuccess, true);
    await paymentRefundService.recordRefundOnOrder(VENDOR, order._id, 400);

    const payload = { event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_LATE' } } } };
    const { rawBody, headers } = signedWebhook(payload);
    const webhook = await paymentService.handleGatewayCallback(VENDOR, 'razorpay', payload, rawBody, headers);
    assert.equal(webhook.isSuccess, true);

    const after = await Order.findById(order._id);
    assert.equal(after.payment.refundedAmount, 0);
    assert.equal(after.payment.status, 'PAID');
    assert.equal((await PaymentRefund.findOne({ gatewayRefundRef: 'rfnd_LATE' })).refundStatus, 'FAILED');
});
