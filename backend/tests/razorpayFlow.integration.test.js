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
const orderService = require('../services/orderService');
const orderStepService = require('../services/orderStepService');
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

// An unpaid order with one open Razorpay link.
const createOrderWithOpenLink = async (overrides = {}) => {
    const order = await createOrder({
        currentStepCode: 'PLACED',
        currentStepName: 'Placed',
        payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PENDING' },
        ...overrides
    });
    const attempt = await PaymentTransaction.create({
        orderId: order._id,
        userId: CUSTOMER,
        vendorId: VENDOR,
        gateway: 'razorpay',
        method: 'ONLINE',
        gatewayReferenceId: `PT-${order.orderNumber}`,
        gatewayTransactionRef: `plink_${order.orderNumber}`,
        transactionStatus: 'INITIATED',
        amount: order.grandTotal,
        currencyCode: 'INR'
    });
    return { order, attempt };
};

const openAtGateway = async () => ({ isSuccess: true, isPaid: false, isPending: true });

test('cancelling an order cancels its open payment link', async (t) => {
    if (skipUnlessDb(t)) return;
    const cancelled = [];
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async ({ tranRef }) => { cancelled.push(tranRef); return { isSuccess: true }; });

    const { order, attempt } = await createOrderWithOpenLink();
    await paymentService.closeOpenPaymentsAfterCancel(VENDOR, order._id);

    assert.deepEqual(cancelled, [attempt.gatewayTransactionRef]);
    assert.equal((await PaymentTransaction.findById(attempt._id)).transactionStatus, 'FAILED');
});

test('changing the shipping price cancels the open link first', async (t) => {
    if (skipUnlessDb(t)) return;
    let cancels = 0;
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => { cancels += 1; return { isSuccess: true }; });

    const { order, attempt } = await createOrderWithOpenLink();
    const result = await orderService.updateOrderShippingPrice(VENDOR, ADMIN, order._id, 50);

    assert.equal(result.isSuccess, true);
    assert.equal(cancels, 1);
    assert.equal((await Order.findById(order._id)).grandTotal, 1050);
    assert.equal((await PaymentTransaction.findById(attempt._id)).transactionStatus, 'FAILED');
});

test('the total is not changed when the link was already paid, or cannot be cancelled', async (t) => {
    if (skipUnlessDb(t)) return;
    stub('verifyTransaction', async () => ({ isSuccess: true, isPaid: true, amount: 1000, currencyCode: 'INR', transactionRef: 'pay_JUSTPAID' }));
    const paid = await createOrderWithOpenLink();
    const refusedPaid = await orderService.updateOrderShippingPrice(VENDOR, ADMIN, paid.order._id, 50);
    assert.equal(refusedPaid.statusCode, 409);
    const paidOrder = await Order.findById(paid.order._id);
    assert.equal(paidOrder.payment.status, 'PAID');
    assert.equal(paidOrder.grandTotal, 1000);

    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => ({ isSuccess: false, message: 'Razorpay is down.' }));
    const stuck = await createOrderWithOpenLink();
    const refusedStuck = await orderService.updateOrderShippingPrice(VENDOR, ADMIN, stuck.order._id, 50);
    assert.equal(refusedStuck.statusCode, 502);
    assert.equal((await Order.findById(stuck.order._id)).grandTotal, 1000);
});

test('an order repriced while its link is being created: the link is cancelled, not handed out', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder({ currentStepCode: 'PLACED', currentStepName: 'Placed', payment: { status: 'PENDING' } });
    let cancels = 0;
    stub('createSession', async () => {
        await Order.updateOne({ _id: order._id }, { $set: { grandTotal: 1200 } });
        return { isSuccess: true, redirectUrl: 'https://rzp.io/i/test', gatewayTransactionRef: 'plink_RACE' };
    });
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => { cancels += 1; return { isSuccess: true }; });

    const result = await paymentService.initiateOnlinePayment(
        VENDOR, CUSTOMER, order._id, 'shop.test', { isPaymentGatewayFeatureOn: true }, { paymentGateway: 'razorpay' }, {}
    );

    assert.equal(result.statusCode, 409);
    assert.equal(cancels, 1);
});

test('switching to cash on delivery closes the open link; refused if it was just paid', async (t) => {
    if (skipUnlessDb(t)) return;
    let cancels = 0;
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => { cancels += 1; return { isSuccess: true }; });

    const open = await createOrderWithOpenLink();
    const switched = await paymentService.selectCashOnDelivery(VENDOR, CUSTOMER, open.order._id);
    assert.equal(switched.isSuccess, true);
    assert.equal(cancels, 1);
    assert.equal((await Order.findById(open.order._id)).payment.method, 'COD');
    assert.equal((await PaymentTransaction.findById(open.attempt._id)).transactionStatus, 'FAILED');

    // Someone else's order: their link is left alone.
    const other = await createOrderWithOpenLink();
    const foreign = await paymentService.selectCashOnDelivery(VENDOR, id(), other.order._id);
    assert.equal(foreign.statusCode, 404);
    assert.equal(cancels, 1);

    stub('verifyTransaction', async () => ({ isSuccess: true, isPaid: true, amount: 1000, currencyCode: 'INR', transactionRef: 'pay_JUSTPAID' }));
    const refused = await paymentService.selectCashOnDelivery(VENDOR, CUSTOMER, other.order._id);
    assert.equal(refused.statusCode, 409);
    const paid = await Order.findById(other.order._id);
    assert.equal(paid.payment.status, 'PAID');
    assert.equal(paid.payment.method, 'ONLINE');
});

test('choosing Payment at Delivery closes the open link; refused when it cannot be cancelled', async (t) => {
    if (skipUnlessDb(t)) return;
    const realLoad = orderStepService.loadOrderStepMaster;
    const realActions = orderStepService.getAvailableActions;
    orderStepService.loadOrderStepMaster = async () => ({ steps: [] });
    orderStepService.getAvailableActions = () => [{
        code: 'PAYMENT_AT_DELIVERY', type: orderStepService.ACTION_TYPES.PAYMENT_AT_DELIVERY, step: { sequence: 2 }
    }];
    t.after(() => {
        orderStepService.loadOrderStepMaster = realLoad;
        orderStepService.getAvailableActions = realActions;
    });
    const advance = (order) => orderService.advanceOrderStep(VENDOR, ADMIN, order._id, 'PAYMENT_AT_DELIVERY', null, {}, {}, {});

    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => ({ isSuccess: false, message: 'Razorpay is down.' }));
    const stuck = await createOrderWithOpenLink();
    assert.equal((await advance(stuck.order)).statusCode, 502);
    assert.equal((await Order.findById(stuck.order._id)).isPaymentAtDelivery, false);

    stub('cancelSession', async () => ({ isSuccess: true }));
    const open = await createOrderWithOpenLink();
    assert.equal((await advance(open.order)).isSuccess, true);
    assert.equal((await Order.findById(open.order._id)).isPaymentAtDelivery, true);
    assert.equal((await PaymentTransaction.findById(open.attempt._id)).transactionStatus, 'FAILED');
});

// A store whose workflow is Placed -> Payment Received -> Delivered.
const withPaymentStep = (t) => {
    const real = { ...orderStepService };
    orderStepService.loadOrderStepMaster = async () => ({ steps: [] });
    orderStepService.getAvailableActions = () => [{
        code: 'PAY', type: orderStepService.ACTION_TYPES.NEXT, step: { _id: id(), code: 'PAY', name: 'Payment Received', sequence: 2 }
    }];
    orderStepService.enterNextFlowStep = (order, step) => {
        order.currentStepId = step._id;
        order.currentStepCode = step.code;
        order.currentStepName = step.name;
        order.currentStepSequence = step.sequence;
        orderStepService.markPaymentPaid(order);
    };
    t.after(() => Object.assign(orderStepService, real));
};
const moveToPaymentStep = (order) => orderService.advanceOrderStep(VENDOR, ADMIN, order._id, 'PAY', 'cash taken', {}, {}, {});

test('a step that marks the order paid by hand closes the open link first', async (t) => {
    if (skipUnlessDb(t)) return;
    withPaymentStep(t);
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => ({ isSuccess: false, message: 'Razorpay is down.' }));
    const stuck = await createOrderWithOpenLink();
    assert.equal((await moveToPaymentStep(stuck.order)).statusCode, 502);
    assert.equal((await Order.findById(stuck.order._id)).payment.status, 'PENDING');

    stub('cancelSession', async () => ({ isSuccess: true }));
    const open = await createOrderWithOpenLink();
    assert.equal((await moveToPaymentStep(open.order)).isSuccess, true);
    const moved = await Order.findById(open.order._id);
    assert.equal(moved.payment.status, 'PAID');
    assert.equal(moved.remarks, 'cash taken');
    assert.equal((await PaymentTransaction.findById(open.attempt._id)).transactionStatus, 'FAILED');

    // Already paid online: the move goes ahead and keeps the gateway's payment.
    stub('verifyTransaction', async () => ({ isSuccess: true, isPaid: true, amount: 1000, currencyCode: 'INR', transactionRef: 'pay_ONLINE' }));
    const paid = await createOrderWithOpenLink();
    assert.equal((await moveToPaymentStep(paid.order)).isSuccess, true);
    const kept = await Order.findById(paid.order._id);
    assert.equal(kept.payment.transactionId, 'pay_ONLINE');
    assert.equal(kept.currentStepCode, 'PAY');

    // An expired link is closed without leaving the order FAILED, so it is still marked paid.
    stub('verifyTransaction', async () => ({ isSuccess: true, isPaid: false, isPending: false, statusMessage: 'expired' }));
    const expired = await createOrderWithOpenLink();
    assert.equal((await moveToPaymentStep(expired.order)).isSuccess, true);
    assert.equal((await Order.findById(expired.order._id)).payment.status, 'PAID');
});

const paidAs = (transactionRef, amount = 1000) => async () => ({ isSuccess: true, isPaid: true, amount, currencyCode: 'INR', transactionRef });
const ageAttempt = (attempt, minutes) => PaymentTransaction.collection.updateOne(
    { _id: attempt._id }, { $set: { createdAt: new Date(Date.now() - minutes * 60 * 1000) } }
);

test('background check records a payment whose webhook never came', async (t) => {
    if (skipUnlessDb(t)) return;
    await PaymentTransaction.deleteMany({});
    stub('verifyTransaction', paidAs('pay_LATE'));
    const { order, attempt } = await createOrderWithOpenLink();
    await ageAttempt(attempt, 10);
    await paymentService.reconcileOpenPayments();
    assert.equal((await Order.findById(order._id)).payment.status, 'PAID');
});

test('a second payment is flagged and can be refunded once, leaving the order payment alone', async (t) => {
    if (skipUnlessDb(t)) return;
    const { order, attempt } = await createOrderWithOpenLink({
        payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PAID', transactionId: 'pay_FIRST', amount: 1000 }
    });
    stub('verifyTransaction', paidAs('pay_SECOND'));
    await paymentService.getPaymentStatus(VENDOR, CUSTOMER, order._id);

    const before = await paymentRefundService.fetchRefundsForOrder(VENDOR, order._id);
    assert.deepEqual(before.meta.alerts.map((alert) => [alert.type, alert.paymentRef]), [['DUPLICATE', 'pay_SECOND']]);

    const calls = [];
    stub('refund', async (args) => { calls.push(args); return { isSuccess: true, refundStatus: 'PENDING', gatewayRefundRef: 'rfnd_dup', raw: {} }; });
    const done = await paymentRefundService.refundExtraPayment({ vendorId: VENDOR, adminUserId: ADMIN, transactionId: attempt._id });
    await paymentRefundService.refundExtraPayment({ vendorId: VENDOR, adminUserId: ADMIN, transactionId: attempt._id });
    assert.equal(done.isSuccess, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].paymentRef, 'pay_SECOND');

    const after = await Order.findById(order._id);
    assert.equal(after.payment.status, 'PAID');
    assert.equal(after.payment.transactionId, 'pay_FIRST');
    assert.equal((await paymentRefundService.fetchRefundsForOrder(VENDOR, order._id)).meta.alerts.length, 0);
});

test('a refund that failed after it was accepted can be sent again', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder({ currentStepCode: 'REFUNDED', currentStepName: 'Refunded' });
    const failed = await PaymentRefund.create({
        vendorId: VENDOR, orderId: order._id, source: 'ORDER', sourceId: order._id,
        idempotencyKey: `ORDER:${order._id}:pay_TEST1`, gateway: 'razorpay', gatewayPaymentRef: 'pay_TEST1',
        amount: 1000, currencyCode: 'INR', refundStatus: 'FAILED', attempts: 1
    });
    const listed = await paymentRefundService.fetchRefundsForOrder(VENDOR, order._id);
    assert.equal(listed.meta.refunds[0].canRetry, true);

    stub('refund', async () => ({ isSuccess: true, refundStatus: 'PROCESSED', gatewayRefundRef: 'rfnd_again', raw: {} }));
    const result = await paymentRefundService.retryRefund({ vendorId: VENDOR, adminUserId: ADMIN, refundId: failed._id });
    assert.equal(result.isSuccess, true);
    const after = await Order.findById(order._id);
    assert.equal(after.payment.status, 'REFUNDED');
    assert.equal(after.payment.refundedAmount, 1000);
    const again = await paymentRefundService.retryRefund({ vendorId: VENDOR, adminUserId: ADMIN, refundId: failed._id });
    assert.equal(again.statusCode, 409);
});

test('a cancelled or refunded order cannot switch payment method', async (t) => {
    if (skipUnlessDb(t)) return;
    const cancelled = await createOrder({ payment: { status: 'PENDING' }, cancelledAt: new Date() });
    assert.equal((await paymentService.selectCashOnDelivery(VENDOR, CUSTOMER, cancelled._id)).statusCode, 409);
    const refunded = await createOrder({ payment: { method: 'ONLINE', status: 'PARTIALLY_REFUNDED', amount: 1000 } });
    assert.equal((await paymentService.selectCashOnDelivery(VENDOR, CUSTOMER, refunded._id)).statusCode, 409);
});

test('a failed online payment is still marked paid when the money is collected by hand', () => {
    const order = { grandTotal: 500, payment: { status: 'FAILED' } };
    assert.equal(orderStepService.markPaymentPaid(order), true);
    assert.equal(order.payment.status, 'PAID');
});

test('unpaid online orders are cancelled after the limit, unless paid or recently tried', async (t) => {
    if (skipUnlessDb(t)) return;
    await Order.deleteMany({});
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const shippingAddressSnapshot = { roomNo: '1', building: 'B', addressInWords: 'Street', countryName: 'India', stateName: 'Maharashtra', pincode: '400001' };
    const unpaid = { isPlacedByAdmin: false, userId: CUSTOMER, orderPlacedAt: hourAgo, shippingAddressSnapshot };
    stub('verifyTransaction', openAtGateway);
    stub('cancelSession', async () => ({ isSuccess: true }));

    const stale = await createOrderWithOpenLink(unpaid);
    await ageAttempt(stale.attempt, 60);
    const recent = await createOrderWithOpenLink(unpaid);

    const count = await orderService.cancelUnpaidOnlineOrders(30, async () => ({ companyMasterData: {}, websiteMasterData: {}, companySettingsData: {} }));
    assert.equal(count, 1);
    const closed = await Order.findById(stale.order._id);
    assert.equal(closed.currentStepCode, 'CANCELLED');
    assert.ok(closed.cancelledAt);
    assert.equal((await Order.findById(recent.order._id)).cancelledAt, null);
});
