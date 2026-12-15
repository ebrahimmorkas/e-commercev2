const PaymentTransaction = require('../models/PaymentTransaction');
const CompanyMaster = require('../models/CompanyMaster');
const WebsiteMaster = require('../models/WebsiteMaster');
const CompanySettings = require('../models/CompanySettings');
const emailService = require('./emailService');
const { PAYMENT_ALERT_TYPES, PAYMENT_ALERT_EMAIL_MODULE } = require('../constants/paymentGatewayConstants');
const logger = require('../utils/logger');

/*
|--------------------------------------------------------------------------
| GATEWAY PAYMENTS THE VENDOR HAS TO SETTLE
|--------------------------------------------------------------------------
| Money that arrived but doesn't fit the order: paid twice, paid for a
| cancelled order, or not the amount the order costs. It is noted on the
| PaymentTransaction (shown on the admin order view) and emailed to the
| vendor's admin email.
*/

const ALERT_TEXT = {
    [PAYMENT_ALERT_TYPES.DUPLICATE]: 'The customer paid twice. Open the order to refund the extra payment.',
    [PAYMENT_ALERT_TYPES.CANCELLED_ORDER]: 'A payment arrived for a cancelled order. Open the order and use "Mark as Refunded".',
    [PAYMENT_ALERT_TYPES.TOTAL_MISMATCH]: 'The amount paid is not what the order now costs. Collect or return the difference.',
    [PAYMENT_ALERT_TYPES.AMOUNT_MISMATCH]: 'The gateway reported an amount or currency different from the payment request, so the order was not marked paid. Check the gateway dashboard.'
};

const emailVendor = async ({ vendorId, order, type, paymentRef, amount }) => {
    try {
        const companySettingsData = await CompanySettings.findOne({ vendorId }).lean();
        const adminEmail = companySettingsData?.adminEmail;
        if (!adminEmail) return;
        const [companyMasterData, websiteMasterData] = await Promise.all([
            CompanyMaster.findOne({ vendorId }).lean(),
            WebsiteMaster.findOne({}).lean()
        ]);

        // Order numbers, ids and fixed text only - nothing a customer typed.
        const lines = [
            `Order: ${order.orderNumber}`,
            `Amount paid: ${order.currencyCode} ${amount}`,
            `Payment id: ${paymentRef || '-'}`,
            ALERT_TEXT[type]
        ];
        const sendResult = await emailService.sendEmail({
            vendorId,
            module: PAYMENT_ALERT_EMAIL_MODULE,
            to: adminEmail,
            subject: `Payment needs your attention - order ${order.orderNumber}`,
            html: lines.map((line) => `<p>${line}</p>`).join(''),
            text: lines.join('\n'),
            userId: null,
            companyMasterData,
            websiteMasterData,
            companySettingsData,
            isDefaultTemplate: true,
            includeCompanyCc: false,
            includeCompanyBcc: false
        });
        if (!sendResult.isSuccess) {
            logger.logWarning('Payment alert email was not sent', { additionalData: { vendorId: String(vendorId), reason: sendResult.message } });
        }
    } catch (err) {
        throw err;
    }
};

// The email goes out in the background and never fails the payment.
const raisePaymentAlert = async ({ vendorId, transaction, order, type, paymentRef, amount }) => {
    try {
        await PaymentTransaction.updateOne(
            { _id: transaction._id, vendorId },
            { $set: { alertType: type, alertPaymentRef: paymentRef || null, alertAmount: amount } }
        );
        logger.logWarning('A gateway payment needs the vendor\'s attention', {
            additionalData: { vendorId: String(vendorId), orderId: String(order._id), type, paymentRef, amount }
        });
        setImmediate(() => {
            emailVendor({ vendorId, order, type, paymentRef, amount })
                .catch((error) => logger.logException('paymentAlertService: emailVendor - Exception while emailing a payment alert', { vendorId, error }));
        });
    } catch (err) {
        throw err;
    }
};

module.exports = { raisePaymentAlert };
