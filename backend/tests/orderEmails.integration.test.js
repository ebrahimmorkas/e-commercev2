// The customer's order emails against a real MongoDB, with only the SMTP send
// and the payment gateway stubbed: the "Order placed" confirmation, and the
// invoice email going out once the payment is complete.
//
// Uses its own throwaway database - the MONGODB_URI database name with
// "-orderemails-test" appended - and drops it afterwards. Skipped when
// MongoDB isn't reachable.
require('dotenv').config({ quiet: true });
process.env.IS_REDIS_SERVER_ON = '0';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Order = require('../models/Order');
const Cart = require('../models/Cart');
const PaymentTransaction = require('../models/PaymentTransaction');
const vendorSmtpProvider = require('../services/emailProviders/vendorSmtpProvider');
const razorpayProvider = require('../services/providers/payment/razorpayProvider');
const credentialsService = require('../services/vendorPaymentGatewayCredentialsService');
const adminNewOrderEmailService = require('../services/adminNewOrderEmailService');
const orderPlacedEmailService = require('../services/orderPlacedEmailService');
const orderService = require('../services/orderService');
const paymentService = require('../services/paymentService');
const orderPlacedEmail = require('../emailTemplates/orderPlacedEmail');

const id = () => new mongoose.Types.ObjectId();
const VENDOR = id();
const ADMIN = id();
const CUSTOMER = id();
const COUNTRY = id();
const STATE = id();
const CURRENCY = id();
const ADDRESS = id();
const STEPS = id();
const AGENT_STEPS = id();
const PRODUCT = { productId: id(), variantId: id(), sizeId: id() };

const websiteMasterData = {
    isSendingEmailFeatureOn: true, isEmailSendingFeatureOnAfterOrderPlaced: true, isPDFDownloadableFeatureOn: true,
    isAddingOfAttachmentAllowed: true, isEmailTemplateFeatureOn: true, isCartFeatureOn: true
};
const companyMasterData = { ...websiteMasterData, orderSteps: STEPS };
const companySettingsData = {
    companyName: 'Acme & Sons', emailInvoiceOnOrderPlaced: true, currencyId: CURRENCY,
    storeCountryId: COUNTRY, markPaymentCompletedAtStep: 'PAY',
    emailAccount: { host: 'smtp.test', port: 587, security: 'STARTTLS', username: 'shop@acme.test', encryptedPassword: 'x' }
};
const masters = { companyMasterData, websiteMasterData, companySettingsData };

const testDbUri = () => {
    const uri = new URL(process.env.MONGODB_URI);
    uri.pathname = `${uri.pathname.replace(/^\//, '') || 'test'}-orderemails-test`;
    return uri.toString();
};

let connected = false;
let sent = [];
const real = {
    send: vendorSmtpProvider.send,
    verifyTransaction: razorpayProvider.verifyTransaction,
    fetchDecryptedCredentials: credentialsService.fetchDecryptedCredentials,
    adminEmail: adminNewOrderEmailService.sendNewOrderEmailToAdminInBackground,
    placedInBackground: orderPlacedEmailService.sendOrderPlacedEmailInBackground
};

test.before(async () => {
    vendorSmtpProvider.send = async (vendorId, account, mail) => { sent.push(mail); return { messageId: `m${sent.length}` }; };
    credentialsService.fetchDecryptedCredentials = async () => ({ clientKey: 'k', serverKey: 's' });
    adminNewOrderEmailService.sendNewOrderEmailToAdminInBackground = () => {};
    try {
        await mongoose.connect(testDbUri(), { serverSelectionTimeoutMS: 3000 });
        connected = mongoose.connection.db.databaseName.endsWith('-orderemails-test');
    } catch (err) {
        connected = false;
    }
    if (!connected) return;
    const db = mongoose.connection.db;
    await db.dropDatabase();
    const step = (code, name, sequence) => ({ _id: id(), code, name, sequence, requiresManualUpdation: true });
    await Promise.all([
        db.collection('websitemasters').insertOne({ ...websiteMasterData }),
        db.collection('companymasters').insertOne({ vendorId: VENDOR, ...companyMasterData }),
        db.collection('companysettings').insertOne({ vendorId: VENDOR, ...companySettingsData }),
        db.collection('users').insertOne({ _id: CUSTOMER, vendorId: VENDOR, name: 'Al <b>Ice</b>', email: 'alice@shop.test', role: 'user', status: 'A' }),
        mongoose.model('OrderStepMaster').create([
            { _id: STEPS, name: 'Flow', steps: [step('PLACED', 'Placed', 1), step('PAY', 'Payment Received', 2), step('DELIVERED', 'Delivered', 3)] },
            { _id: AGENT_STEPS, name: 'Paid at once', steps: [step('PAY', 'Payment Received', 1), step('DELIVERED', 'Delivered', 2)] }
        ]),
        mongoose.model('CurrencyMaster').create({ _id: CURRENCY, name: 'Rupee', short_name: 'INR', symbol: '₹', status: 'A' }),
        mongoose.model('CountryMaster').collection.insertOne({ _id: COUNTRY, country_name: 'India', currency_id: CURRENCY, status: 'A' }),
        mongoose.model('StateMaster').collection.insertOne({ _id: STATE, state_name: 'Maharashtra', country_id: COUNTRY, status: 'A' }),
        mongoose.model('Address').collection.insertOne({
            _id: ADDRESS, userId: CUSTOMER, vendorId: VENDOR, address_name: 'Home', room_no: '12', building: 'Hill View',
            address_in_words: 'Main Road', country_id: COUNTRY, state_id: STATE, pincode: '411001', status: 'A'
        }),
        db.collection('defaultemailtemplatemasters').insertOne({
            module: 'orderPlaced', subject: orderPlacedEmail.SUBJECT, htmlBody: orderPlacedEmail.HTML, textBody: orderPlacedEmail.TEXT, status: 'A'
        })
    ]);
});

test.after(async () => {
    vendorSmtpProvider.send = real.send;
    razorpayProvider.verifyTransaction = real.verifyTransaction;
    credentialsService.fetchDecryptedCredentials = real.fetchDecryptedCredentials;
    adminNewOrderEmailService.sendNewOrderEmailToAdminInBackground = real.adminEmail;
    if (connected) await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
});

test.beforeEach(() => { sent = []; });
test.afterEach(() => { orderPlacedEmailService.sendOrderPlacedEmailInBackground = real.placedInBackground; });

const skipUnlessDb = (t) => {
    if (!connected) t.skip('MongoDB not reachable');
    return !connected;
};

// Background sends: waits until `count` emails are out (fails after 10s).
const waitForEmails = async (count) => {
    const deadline = Date.now() + 10000;
    while (sent.length < count && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.equal(sent.length, count);
};
// Long enough for a wrongly triggered background email to show up.
const settle = () => new Promise((resolve) => { setTimeout(resolve, 400); });

let orderCount = 0;
const createOrder = (overrides = {}) => {
    orderCount += 1;
    return Order.create({
        orderNumber: `ORD-T${orderCount}`, vendorId: VENDOR, userId: CUSTOMER, orderStepMasterId: STEPS, currentStepId: id(),
        currentStepCode: 'PLACED', currentStepName: 'Placed', currentStepSequence: 1,
        items: [{ ...PRODUCT, productName: 'Shirt <x>', variantName: 'Blue', sizeName: 'M', sku: 'SKU-1', unitPrice: 500, quantity: 2, lineAmount: 1000 }],
        subtotal: 1000, grandTotal: 1000, shippingAmount: null, currencyId: CURRENCY, currencyCode: 'INR', currencySymbol: '₹',
        currencySymbolPosition: 'PREFIX', currencyDecimalPlaces: 2, isPlacedByAdmin: true, adminEnteredAddress: '5 Lake Road',
        cartId: id(), orderPlacedAt: new Date('2026-12-07T14:05:00Z'), payment: { method: 'COD', status: 'PENDING' }, ...overrides
    });
};
// The product behind PRODUCT, whose size has this picture.
const setProduct = (imageUrl) => mongoose.connection.db.collection('products').replaceOne({ _id: PRODUCT.productId }, {
    vendorId: VENDOR, name: 'Shirt', status: 'A', taxIds: [], mainCategory: id(),
    variants: [{ _id: PRODUCT.variantId, status: 'A', displayName: 'Blue', sizes: [{ _id: PRODUCT.sizeId, status: 'A', sizeName: 'M', sku: 'SKU-1', price: 100, stock: 50, image: { url: imageUrl } }] }]
}, { upsert: true });
const sendPlaced = (order, over = {}) => orderPlacedEmailService.sendOrderPlacedEmail({ vendorId: VENDOR, orderId: order._id, ...masters, ...over });

test('a storefront order: the confirmation is triggered, and names the method chosen right after placement', async (t) => {
    if (skipUnlessDb(t)) return;
    await setProduct(null);
    await Cart.create({
        vendorId: VENDOR, userId: CUSTOMER,
        products: [{ productId: PRODUCT.productId, productName: 'Shirt', variants: [{ variantId: PRODUCT.variantId, variantName: 'Blue', sizes: [{ sizeId: PRODUCT.sizeId, sizeName: 'M', unitPrice: 100, sku: 'SKU-1', quantity: 2 }] }] }]
    });
    const triggered = [];
    orderPlacedEmailService.sendOrderPlacedEmailInBackground = (args) => triggered.push(args);

    const result = await orderService.createOrderFromCart(
        VENDOR, CUSTOMER, COUNTRY, companyMasterData, websiteMasterData, companySettingsData, null, { shippingAddressId: ADDRESS }
    );
    assert.equal(result.isSuccess, true, result.message);
    assert.equal(triggered.length, 1);
    assert.equal(String(triggered[0].order._id), String(result.meta.order._id));
    await settle();
    assert.equal(sent.length, 0, 'unpaid: no invoice email at placement');

    const cod = await paymentService.selectCashOnDelivery(VENDOR, CUSTOMER, result.meta.order._id, null);
    assert.equal(cod.isSuccess, true, cod.message);
    const placed = await sendPlaced(result.meta.order);
    assert.equal(placed.isSuccess, true, placed.message);
    assert.equal(sent[0].to[0], 'alice@shop.test');
    assert.match(sent[0].text, /Payment method: Cash on Delivery/);
    assert.match(sent[0].text, /- Shirt \/ Blue \/ M: 2 x ₹100\.00 = ₹200\.00/);
    assert.match(sent[0].text, /Delivery address: Home, 12, Hill View, Main Road, Maharashtra, India, 411001/);
});

test('default template: every placeholder filled, typed values escaped in the HTML', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder();
    const result = await sendPlaced(order);
    assert.equal(result.isSuccess, true, result.message);
    const [mail] = sent;
    assert.equal(mail.subject, `Your order ${order.orderNumber} has been placed`);
    for (const body of [mail.subject, mail.html, mail.text]) assert.equal(body.includes('{{'), false);
    assert.match(mail.html, /Al &lt;b&gt;Ice&lt;\/b&gt;/);
    assert.match(mail.html, /Shirt &lt;x&gt; \/ Blue \/ M/);
    assert.match(mail.html, /Acme &amp; Sons/);
    assert.match(mail.text, /Acme & Sons/);
    assert.match(mail.text, /Shipping: To be confirmed/);
    assert.match(mail.text, /Placed on: 07 Dec 2026, 14:05 UTC/);
    assert.match(mail.text, /Delivery address: 5 Lake Road/);
});

test('a vendor template with {{orderItems}} passes even without the rich-formatting feature', async (t) => {
    if (skipUnlessDb(t)) return;
    const templateId = id();
    await mongoose.connection.db.collection('emailtemplatemasters').insertOne({
        _id: templateId, vendorId: VENDOR, module: 'orderPlaced', status: 'A', subject: 'Thanks {{customerName}}', htmlBody: '<p>Order {{orderNumber}}</p>{{orderItems}}', textBody: null
    });
    const result = await sendPlaced(await createOrder(), {
        companySettingsData: { ...companySettingsData, emailTemplateAssignments: [{ module: 'orderPlaced', templateId, stepCodes: [] }] }
    });
    assert.equal(result.isSuccess, true, result.message);
    assert.equal(sent[0].subject, 'Thanks Al <b>Ice</b>');
    assert.match(sent[0].html, /<table border="1".*₹1000\.00/);
});

test('items show their product picture; without a usable one the email still goes out', async (t) => {
    if (skipUnlessDb(t)) return;
    const gone = { productId: id(), variantId: id(), sizeId: id() };
    const line = (ids, productName) => ({ ...ids, productName, variantName: 'Blue', sizeName: 'M', sku: 'S', unitPrice: 500, quantity: 1, lineAmount: 500 });
    const order = await createOrder({ items: [line(PRODUCT, 'Shirt'), line(gone, 'Deleted cap')] });

    await setProduct('https://img.test/a b.jpg?x=1&y="2');
    assert.equal((await sendPlaced(order)).isSuccess, true);
    assert.match(sent[0].html, /<img src="https:\/\/img\.test\/a%20b\.jpg\?x=1&amp;y=%222" alt="Shirt" width="60" border="0">/);
    assert.equal(sent[0].html.split('<img').length - 1, 1, 'the deleted product has no picture');
    assert.match(sent[0].html, /Deleted cap/);
    assert.equal(sent[0].attachments.length, 0);
    assert.equal(sent[0].text.includes('img.test'), false);

    for (const unusable of [null, '/uploads/a.jpg', 'javascript:alert(1)']) {
        await setProduct(unusable);
        assert.equal((await sendPlaced(order)).isSuccess, true);
        assert.equal(sent.at(-1).html.includes('<img'), false);
    }
});

test('no-links vendors: the item pictures are allowed, a link the vendor wrote is still refused', async (t) => {
    if (skipUnlessDb(t)) return;
    await setProduct('https://img.test/a.jpg');
    const order = await createOrder();
    const sendWith = async (htmlBody) => {
        const templateId = id();
        await mongoose.connection.db.collection('emailtemplatemasters').insertOne({
            _id: templateId, vendorId: VENDOR, module: 'orderPlaced', status: 'A', subject: 'Thanks', htmlBody, textBody: null
        });
        return sendPlaced(order, {
            companySettingsData: { ...companySettingsData, emailTemplateAssignments: [{ module: 'orderPlaced', templateId, stepCodes: [] }] }
        });
    };
    const allowed = await sendWith('<p>Hi</p>{{orderItems}}');
    assert.equal(allowed.isSuccess, true, allowed.message);
    assert.match(sent[0].html, /img\.test\/a\.jpg/);
    assert.equal((await sendWith('<a href="https://other.test">x</a>{{orderItems}}')).statusCode, 403);
    assert.equal(sent.length, 1);
});

test('the email counts in the vendor limit, and is not sent once the limit is reached', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder();
    const alreadySent = await mongoose.model('EmailLog').countDocuments({ vendorId: VENDOR, sendStatus: 'SENT' });
    const limited = { companyMasterData: { ...companyMasterData, numberOfEmailsAllowed: alreadySent + 1 } };
    assert.equal((await sendPlaced(order, limited)).isSuccess, true);
    assert.equal((await sendPlaced(order, limited)).statusCode, 403);
    assert.equal(sent.length, 1);
});

test('walk-in customers get it at the typed email; no email, a cancelled order or a switched-off flag sends nothing', async (t) => {
    if (skipUnlessDb(t)) return;
    const walkIn = (email) => ({ isWalkInCustomer: true, userId: null, adminEnteredAddress: null, walkInCustomer: { name: 'Walker', phone: '9000000001', email } });
    assert.equal((await sendPlaced(await createOrder(walkIn('walk@in.test')))).isSuccess, true);
    assert.equal(sent[0].to[0], 'walk@in.test');
    assert.equal((await sendPlaced(await createOrder(walkIn(null)))).isSuccess, false);
    assert.equal((await sendPlaced(await createOrder({ cancelledAt: new Date() }))).isSuccess, false);

    const order = await createOrder();
    for (const off of ['companyMasterData', 'websiteMasterData']) {
        orderPlacedEmailService.sendOrderPlacedEmailInBackground({ order, ...masters, [off]: { ...masters[off], isEmailSendingFeatureOnAfterOrderPlaced: false } });
    }
    await settle();
    assert.equal(sent.length, 1);

    // Flags on (admin-placed: no delay).
    orderPlacedEmailService.sendOrderPlacedEmailInBackground({ order, ...masters });
    await waitForEmails(2);
});

const isInvoiceEmail = (mail, order) => {
    assert.match(mail.subject, new RegExp(`^Your invoice SI\\S+ for order ${order.orderNumber}$`));
    assert.equal(mail.attachments.length, 1);
    assert.match(mail.attachments[0].filename, /^Invoice-.*\.pdf$/);
    assert.equal(mail.attachments[0].content.subarray(0, 5).toString(), '%PDF-');
};
const openPayment = async (overrides = {}) => {
    const order = await createOrder({ payment: { method: 'ONLINE', gateway: 'razorpay', status: 'PENDING' }, ...overrides });
    await PaymentTransaction.create({
        orderId: order._id, userId: CUSTOMER, vendorId: VENDOR, gateway: 'razorpay', method: 'ONLINE', gatewayReferenceId: `PT-${order.orderNumber}`,
        gatewayTransactionRef: `plink_${order.orderNumber}`, transactionStatus: 'INITIATED', amount: 1000, currencyCode: 'INR'
    });
    return order;
};
const gatewaySays = (answer) => { razorpayProvider.verifyTransaction = async () => ({ isSuccess: true, currencyCode: 'INR', raw: {}, ...answer }); };
const checkPayment = (order) => paymentService.getPaymentStatus(VENDOR, CUSTOMER, order._id);

test('online payment: the invoice is emailed once, when the payment is confirmed', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await openPayment();
    gatewaySays({ isPaid: false, isPending: true });
    await checkPayment(order);
    gatewaySays({ isPaid: true, amount: 1000, transactionRef: 'pay_1' });
    // The webhook and the customer's return page at the same moment.
    await Promise.all([checkPayment(order), checkPayment(order)]);
    await checkPayment(order);
    await waitForEmails(1);
    await settle();
    assert.equal(sent.length, 1);
    isInvoiceEmail(sent[0], order);
});

test('a failed payment, or one landing on a cancelled order, emails no invoice', async (t) => {
    if (skipUnlessDb(t)) return;
    const failed = await openPayment();
    gatewaySays({ isPaid: false, isPending: false, statusMessage: 'expired' });
    await checkPayment(failed);
    const cancelled = await openPayment({ cancelledAt: new Date() });
    gatewaySays({ isPaid: true, amount: 1000, transactionRef: 'pay_2' });
    await checkPayment(cancelled);
    assert.equal((await Order.findById(cancelled._id)).payment.status, 'PAID');
    await settle();
    assert.equal(sent.filter((mail) => /invoice/i.test(mail.subject)).length, 0);
});

test('COD: the admin step that marks the payment received emails the invoice, later steps do not', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder();
    const advance = (code) => orderService.advanceOrderStep(VENDOR, ADMIN, order._id, code, null, companyMasterData, websiteMasterData, companySettingsData);
    const paid = await advance('PAY');
    assert.equal(paid.isSuccess, true, paid.message);
    await waitForEmails(1);
    isInvoiceEmail(sent[0], order);

    const delivered = await advance('DELIVERED');
    assert.equal(delivered.isSuccess, true, delivered.message);
    await settle();
    assert.equal(sent.length, 1);
});

test('the Company Settings switch off: payment emails no invoice', async (t) => {
    if (skipUnlessDb(t)) return;
    const order = await createOrder();
    const result = await orderService.advanceOrderStep(
        VENDOR, ADMIN, order._id, 'PAY', null, companyMasterData, websiteMasterData, { ...companySettingsData, emailInvoiceOnOrderPlaced: false }
    );
    assert.equal(result.isSuccess, true, result.message);
    await settle();
    assert.equal(sent.length, 0);
});

test('delivery agent: the step that collects the payment emails the invoice', async (t) => {
    if (skipUnlessDb(t)) return;
    const agent = id();
    const agentFlags = { isOrderStatusUpdationAllowedByDeliveryAgents: true, isDeliveryAgentFeatureOn: true };
    const order = await createOrder({ assignedDeliveryAgentId: agent });
    const result = await orderService.deliveryAgentAdvanceStep(
        VENDOR, agent, order._id, { ...companyMasterData, ...agentFlags }, { ...websiteMasterData, ...agentFlags },
        { ...companySettingsData, deliveryAgentFromStep: 'PLACED', deliveryAgentToStep: 'PAY' }
    );
    assert.equal(result.isSuccess, true, result.message);
    assert.equal(result.meta.order.payment.status, 'PAID');
    await waitForEmails(1);
    isInvoiceEmail(sent[0], order);
});
