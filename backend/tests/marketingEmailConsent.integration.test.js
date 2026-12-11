// Marketing email consent against a real MongoDB: promotional emails (discount /
// Free Cash offers, a promotional Send Email) go only to customers who agreed to
// marketing email, carry an unsubscribe link that passes the vendor's "no links"
// content rule, and the link withdraws consent. Service emails go to everyone.
//
// Uses its own throwaway database (MONGODB_URI name + "-marketingconsent-test"),
// dropped afterwards. Emails are caught at the SMTP provider. Skipped when
// MongoDB isn't reachable.
require('dotenv').config({ quiet: true });
process.env.IS_REDIS_SERVER_ON = '0';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const Vendor = require('../models/Vendor');
const SentEmail = require('../models/SentEmail');
const ConsentRecord = require('../models/ConsentRecord');
const vendorSmtpProvider = require('../services/emailProviders/vendorSmtpProvider');
const emailTemplateMasterService = require('../services/emailTemplateMasterService');
const promotionEmailService = require('../services/promotionEmailService');
const sentEmailService = require('../services/sentEmailService');
const consentService = require('../services/consentService');
const marketingEmailConsentService = require('../services/marketingEmailConsentService');
const { EMAIL_MODULES } = require('../constants/emailModuleConstants');

const id = () => new mongoose.Types.ObjectId();
const VENDOR = id();
const OPTED_IN = id();
const OPTED_OUT = id();
const ADMIN = { _id: id(), name: 'Test admin' };

const FLAGS = {
    isSendingEmailFeatureOn: true,
    isSendEmailModuleOn: true,
    isEmailSendingFeatureOnAfterDiscountAvailable: true,
    isEmailSendingFeatureOnAfterFreeCashUsed: true,
    // Links off: the vendor may not put links in emails, but the unsubscribe link must still go.
    isEmbeddingLinksAllowed: false,
    isControlSelectionFeatureOn: false
};
const masters = { websiteMasterData: { ...FLAGS }, companyMasterData: { ...FLAGS } };
const companySettingsData = {
    companyName: 'Test Store',
    emailAccount: { host: 'smtp.test', port: 587, username: 'shop@test.test', encryptedPassword: 'x' }
};

const testDbUri = () => {
    const uri = new URL(process.env.MONGODB_URI);
    uri.pathname = `${uri.pathname.replace(/^\//, '') || 'test'}-marketingconsent-test`;
    return uri.toString();
};

let connected = false;
let outbox = [];
const originals = {
    send: vendorSmtpProvider.send,
    resolveTemplate: emailTemplateMasterService.resolveTemplateForModule,
    buildExtras: emailTemplateMasterService.buildTemplateEmailExtras
};

test.before(async () => {
    vendorSmtpProvider.send = async (vendorId, account, mail) => { outbox.push(mail); return { messageId: `m${outbox.length}` }; };
    emailTemplateMasterService.resolveTemplateForModule = async () => ({
        isSuccess: true,
        meta: { template: { subject: 'Hi {{customerName}}', htmlBody: '<p>Offer for {{customerName}}</p>', textBody: 'Offer for {{customerName}}' }, isDefault: false }
    });
    emailTemplateMasterService.buildTemplateEmailExtras = async () => ({
        renderImages: (html) => html, cc: [], bcc: [], includeCompanyCc: false, includeCompanyBcc: false, attachments: [], images: []
    });
    try {
        await mongoose.connect(testDbUri(), { serverSelectionTimeoutMS: 3000 });
        connected = mongoose.connection.db.databaseName.endsWith('-marketingconsent-test');
    } catch {
        connected = false;
    }
    if (!connected) return;
    await mongoose.connection.db.dropDatabase();
    await Vendor.collection.insertOne({ _id: VENDOR, domain: 'shop.example.com', status: 'A' });
    await User.collection.insertMany([
        { _id: OPTED_IN, vendorId: VENDOR, role: 'user', status: 'A', name: 'In', email: 'in@test.test', marketingConsent: { email: true, sms: false, whatsapp: false } },
        { _id: OPTED_OUT, vendorId: VENDOR, role: 'user', status: 'A', name: 'Out', email: 'out@test.test', marketingConsent: { email: false, sms: false, whatsapp: false } }
    ]);
});

test.after(async () => {
    vendorSmtpProvider.send = originals.send;
    emailTemplateMasterService.resolveTemplateForModule = originals.resolveTemplate;
    emailTemplateMasterService.buildTemplateEmailExtras = originals.buildExtras;
    if (connected) await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
});

test.beforeEach(() => { outbox = []; });

const sendPromo = (module) => promotionEmailService.sendToCustomers({
    vendorId: VENDOR, module, recipients: 'ALL', moneyFormatter: (n) => String(n), buildTokens: () => ({}),
    ...masters, companySettingsData
});

const waitForDelivery = async (sentEmailId) => {
    for (let i = 0; i < 100; i++) {
        const doc = await SentEmail.findById(sentEmailId).lean();
        if (doc.sendStatus !== 'SENDING') return doc;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('delivery did not finish');
};

test('a discount promotion goes only to opted-in customers, with an unsubscribe link', async (t) => {
    if (!connected) return t.skip('MongoDB not reachable');
    const outcome = await sendPromo(EMAIL_MODULES.DISCOUNT_AVAILABLE);
    assert.equal(outcome.sent, 1);
    assert.equal(outcome.optedOut, 1);
    assert.deepEqual(outbox.map((m) => m.to[0]), ['in@test.test']);
    assert.match(outbox[0].html, /https:\/\/shop\.example\.com\/unsubscribe\?token=/);
    assert.match(outbox[0].text, /Unsubscribe: https:\/\/shop\.example\.com\/unsubscribe\?token=/);
});

test('an order Free Cash email (service) still goes to an opted-out customer, without the footer', async (t) => {
    if (!connected) return t.skip('MongoDB not reachable');
    const outcome = await promotionEmailService.sendToCustomers({
        vendorId: VENDOR, module: EMAIL_MODULES.FREE_CASH_USED, recipients: [OPTED_OUT], moneyFormatter: (n) => String(n), buildTokens: () => ({}),
        ...masters, companySettingsData
    });
    assert.equal(outcome.sent, 1);
    assert.equal(outcome.optedOut, 0);
    assert.doesNotMatch(outbox[0].html, /unsubscribe/i);
});

test('a promotional Send Email leaves out opted-out customers; a service message does not', async (t) => {
    if (!connected) return t.skip('MongoDB not reachable');
    const payload = { subject: 'News', htmlBody: '<p>Hello {{customerName}}</p>', customerIds: [String(OPTED_IN), String(OPTED_OUT)] };

    const promo = await sentEmailService.sendComposedEmail(VENDOR, ADMIN, { ...payload, isPromotional: true }, {}, masters.companyMasterData, masters.websiteMasterData, companySettingsData);
    assert.equal(promo.isSuccess, true, promo.message);
    assert.match(promo.message, /1 customer\(s\) were left out/);
    const promoDoc = await waitForDelivery(promo.meta.sentEmail._id);
    assert.equal(promoDoc.isPromotional, true);
    assert.equal(promoDoc.recipientSelection.optedOutCount, 1);
    assert.deepEqual(promoDoc.recipients.map((r) => [r.email, r.status]), [['in@test.test', 'SENT']]);
    assert.match(outbox[0].html, /\/unsubscribe\?token=/);

    outbox = [];
    const service = await sentEmailService.sendComposedEmail(VENDOR, ADMIN, { ...payload, isPromotional: false }, {}, masters.companyMasterData, masters.websiteMasterData, companySettingsData);
    assert.equal(service.isSuccess, true, service.message);
    const serviceDoc = await waitForDelivery(service.meta.sentEmail._id);
    assert.equal(serviceDoc.recipients.length, 2);
    assert.ok(serviceDoc.recipients.every((r) => r.status === 'SENT'));
    assert.ok(outbox.every((m) => !/unsubscribe/i.test(m.html)));
});

test('a promotional Send Email to only opted-out customers is refused with a hint', async (t) => {
    if (!connected) return t.skip('MongoDB not reachable');
    const result = await sentEmailService.sendComposedEmail(VENDOR, ADMIN, { subject: 'News', htmlBody: '<p>Hi</p>', customerIds: [String(OPTED_OUT)], isPromotional: true }, {}, masters.companyMasterData, masters.websiteMasterData, companySettingsData);
    assert.equal(result.isSuccess, false);
    assert.equal(result.statusCode, 400);
    assert.match(result.message, /service message/);
});

test('the unsubscribe link withdraws consent once and is refused for another vendor or a tampered token', async (t) => {
    if (!connected) return t.skip('MongoDB not reachable');
    const token = marketingEmailConsentService.createUnsubscribeToken(VENDOR, OPTED_IN);

    const otherVendor = await consentService.unsubscribeEmailByToken(id(), token, { ip: '127.0.0.1' });
    assert.equal(otherVendor.isSuccess, false);
    const tampered = await consentService.unsubscribeEmailByToken(VENDOR, `${token.split('.')[0]}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`, {});
    assert.equal(tampered.isSuccess, false);

    const first = await consentService.unsubscribeEmailByToken(VENDOR, token, { ip: '127.0.0.1', userAgent: 'test' });
    assert.equal(first.isSuccess, true);
    const again = await consentService.unsubscribeEmailByToken(VENDOR, token, {});
    assert.equal(again.isSuccess, true);

    const user = await User.findById(OPTED_IN).lean();
    assert.equal(user.marketingConsent.email, false);
    const rows = await ConsentRecord.find({ vendorId: VENDOR, userId: OPTED_IN }).lean();
    assert.deepEqual(rows.map((r) => [r.consentType, r.action, r.source]), [['MARKETING_EMAIL', 'WITHDRAWN', 'EMAIL_UNSUBSCRIBE']]);

    // Now nobody is opted in: the next promotion sends nothing.
    const outcome = await sendPromo(EMAIL_MODULES.DISCOUNT_AVAILABLE);
    assert.equal(outcome.sent, 0);
    assert.equal(outcome.optedOut, 2);
});
