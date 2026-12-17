const User = require('../models/User');
const platformEmailService = require('./platformEmailService');
const emailService = require('./emailService');
const currencyService = require('./currencyService');
const adminNewOrderEmail = require('../emailTemplates/adminNewOrderEmail');
const common = require('../utils/common');
const logger = require('../utils/logger');
const { ADMIN_NEW_ORDER_EMAIL_MODULE } = require('../constants/emailModuleConstants');

/*
|--------------------------------------------------------------------------
| NEW ORDER EMAIL TO THE ADMIN
|--------------------------------------------------------------------------
| When a customer places an order on the storefront
| (orderService.createOrderFromCart), the vendor's admin
| (CompanySettings.adminEmail) gets one email with the order's details.
|   - Always on: no feature flag, and the email feature switch
|     (isSendingEmailFeatureOn) does not apply to it.
|   - Sent through the PLATFORM's email account (platformEmailService), so it
|     works without the vendor's own email account and never counts in the
|     vendor's email limits. It is still recorded in EmailLog (history).
|   - Admin-placed orders (adminPlaceOrderService) do not send it.
|   - Sent at placement, whatever the payment status is at that moment.
| Built-in content: emailTemplates/adminNewOrderEmail.js.
*/

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const PAYMENT_METHOD_LABELS = {
    ONLINE: 'Online',
    COD: 'Cash on delivery'
};

const PAYMENT_STATUS_LABELS = {
    PENDING: 'Pending',
    AUTHORIZED: 'Authorized',
    PAID: 'Paid',
    FAILED: 'Failed',
    PARTIALLY_REFUNDED: 'Partially refunded',
    REFUNDED: 'Refunded'
};

const escapeHtml = (value) => {
    try {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    } catch (err) {
        throw err;
    }
};

// "07 Dec 2026, 14:05 UTC" - the store has no time zone setting, so UTC is
// stated rather than guessing one.
const formatOrderDate = (date) => {
    try {
        if (!date) return '';
        const d = new Date(date);
        const hours = String(d.getUTCHours()).padStart(2, '0');
        const minutes = String(d.getUTCMinutes()).padStart(2, '0');
        return `${String(d.getUTCDate()).padStart(2, '0')} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hours}:${minutes} UTC`;
    } catch (err) {
        throw err;
    }
};

// Every amount on an order is already in the order's own currency.
const buildOrderMoneyFormatter = (order) => {
    try {
        const shapedCurrency = {
            symbol: order.currencySymbol || order.currencyCode || '',
            symbolPosition: order.currencySymbolPosition,
            decimalPlaces: Number.isInteger(order.currencyDecimalPlaces) ? order.currencyDecimalPlaces : 2
        };
        return (amount) => currencyService.formatAmount(amount, shapedCurrency);
    } catch (err) {
        throw err;
    }
};

// One line from Order.shippingAddressSnapshot / billingAddressSnapshot.
const formatAddressSnapshot = (snapshot) => {
    try {
        if (!snapshot) return '';
        return [
            snapshot.addressName,
            snapshot.roomNo,
            snapshot.floor ? `Floor ${snapshot.floor}` : null,
            snapshot.building,
            snapshot.addressInWords,
            snapshot.cityName,
            snapshot.stateName,
            snapshot.countryName,
            snapshot.pincode
        ].filter((part) => part !== null && part !== undefined && String(part).trim() !== '').join(', ');
    } catch (err) {
        throw err;
    }
};

// { subject, html, text } for the order.
const buildNewOrderEmail = (order, customer, companySettingsData) => {
    try {
        const formatMoney = buildOrderMoneyFormatter(order);
        const shippingAddress = formatAddressSnapshot(order.shippingAddressSnapshot);
        const isShippingPending = order.shippingPriceBreakdown?.isShippingPending === true
            || order.shippingAmount === null || order.shippingAmount === undefined;

        const sharedTokens = {
            companyName: companySettingsData?.companyName || '',
            adminName: companySettingsData?.adminName || '',
            orderNumber: order.orderNumber,
            orderDate: formatOrderDate(order.orderPlacedAt || order.createdAt),
            customerName: customer?.name || '-',
            customerEmail: customer?.email || '-',
            customerPhone: customer?.phone_no || '-',
            itemCount: (order.items || []).length,
            subtotal: formatMoney(order.subtotal),
            discount: formatMoney(order.totalDiscountAmount),
            freeCash: formatMoney(order.totalFreeCashAmount),
            tax: formatMoney(order.totalTaxAmount),
            shipping: isShippingPending ? 'To be decided by you' : formatMoney(order.shippingAmount),
            additionalCharges: formatMoney(order.additionalCharges),
            grandTotal: formatMoney(order.grandTotal),
            paymentMethod: PAYMENT_METHOD_LABELS[order.payment?.method] || 'Not chosen yet',
            paymentStatus: PAYMENT_STATUS_LABELS[order.payment?.status] || order.payment?.status || 'Pending',
            shippingAddress: shippingAddress || '-',
            billingAddress: order.billingAddressSnapshot ? formatAddressSnapshot(order.billingAddressSnapshot) : 'Same as shipping address'
        };

        const rows = (order.items || []).map((item) => ({
            productName: item.productName,
            variantName: item.variantName,
            sizeName: item.sizeName,
            sku: item.sku,
            quantity: item.quantity,
            unitPrice: formatMoney(item.unitPrice),
            lineAmount: formatMoney(item.lineAmount)
        }));

        // Customer-typed values (names, addresses) are escaped for the HTML body.
        const escapedSharedTokens = Object.fromEntries(
            Object.entries(sharedTokens).map(([key, value]) => [key, escapeHtml(value)])
        );
        const htmlRows = rows.map((row) => emailService.renderTemplateString(
            adminNewOrderEmail.ROW_HTML,
            Object.fromEntries(Object.entries(row).map(([key, value]) => [key, escapeHtml(value)]))
        )).join('');
        const textRows = rows.map((row) => emailService.renderTemplateString(adminNewOrderEmail.ROW_TEXT, row)).join('\n');

        return {
            subject: emailService.renderTemplateString(adminNewOrderEmail.SUBJECT, sharedTokens),
            html: emailService.renderTemplateString(adminNewOrderEmail.HTML, { ...escapedSharedTokens, rows: htmlRows }),
            text: emailService.renderTemplateString(adminNewOrderEmail.TEXT, { ...sharedTokens, rows: textRows })
        };
    } catch (err) {
        throw err;
    }
};

// Emails the vendor's admin about a storefront order that was just placed.
const sendNewOrderEmailToAdmin = async ({ order, companySettingsData, userId = null }) => {
    try {
        if (!order) {
            return common.returnResult(false, 400, 'Order is required.', { sent: false });
        }
        if (order.isPlacedByAdmin === true) {
            return common.returnResult(true, 200, 'Admin-placed order - no new order email', { sent: false });
        }

        const adminEmail = companySettingsData?.adminEmail;
        if (!adminEmail) {
            return common.returnResult(false, 400, 'Admin email is not set in Company Settings.', { sent: false });
        }

        const customer = order.userId ? await User.findById(order.userId).select('name email phone_no').lean() : null;
        const { subject, html, text } = buildNewOrderEmail(order, customer, companySettingsData);

        const sendResult = await platformEmailService.sendPlatformEmail({
            vendorId: order.vendorId,
            module: ADMIN_NEW_ORDER_EMAIL_MODULE,
            to: adminEmail,
            subject,
            html,
            text,
            fromName: companySettingsData?.companyName || null,
            userId
        });
        if (!sendResult.isSuccess) {
            return common.returnResult(false, sendResult.statusCode, sendResult.message, { sent: false });
        }

        logger.logInfo(1, 0, 'New order email sent to the admin', { vendorId: order.vendorId, orderId: order._id });
        return common.returnResult(true, 200, 'New order email sent to the admin', { sent: true, emailLogId: sendResult.meta.emailLogId });
    } catch (err) {
        throw err;
    }
};

// Runs after the order request has been answered: the order is already saved,
// so a refused or failed email is only ever logged - it never fails the
// order. A promise-level .catch (not a try/catch block), same as
// lowStockAlertService.sendLowStockAlertInBackground.
const sendNewOrderEmailToAdminInBackground = (args) => {
    try {
        if (!args || !args.order) return;
        setImmediate(() => {
            sendNewOrderEmailToAdmin(args)
                .then((result) => {
                    if (!result.isSuccess) {
                        logger.logWarning('New order email was not sent to the admin', {
                            vendorId: args.order.vendorId, orderId: args.order._id, reason: result.message
                        });
                    }
                })
                .catch((err) => logger.logWarning('New order email - background send failed', {
                    vendorId: args.order.vendorId, orderId: args.order._id, err
                }));
        });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    // Formatting shared with the customer's "Order placed" email (orderPlacedEmailService).
    PAYMENT_STATUS_LABELS,
    escapeHtml,
    formatOrderDate,
    buildOrderMoneyFormatter,
    formatAddressSnapshot,
    sendNewOrderEmailToAdmin,
    sendNewOrderEmailToAdminInBackground
};
