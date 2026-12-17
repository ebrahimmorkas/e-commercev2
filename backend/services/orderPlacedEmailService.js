const Order = require('../models/Order');
const User = require('../models/User');
const emailService = require('./emailService');
const emailTemplateMasterService = require('./emailTemplateMasterService');
const invoiceService = require('./invoiceService');
const {
    PAYMENT_STATUS_LABELS,
    escapeHtml,
    formatOrderDate,
    buildOrderMoneyFormatter,
    formatAddressSnapshot
} = require('./adminNewOrderEmailService');
const common = require('../utils/common');
const logger = require('../utils/logger');
const { EMAIL_MODULES } = require('../constants/emailModuleConstants');
const { PAYMENT_METHODS } = require('../constants/paymentGatewayConstants');

/*
|--------------------------------------------------------------------------
| ORDER PLACED EMAIL TO THE CUSTOMER
|--------------------------------------------------------------------------
| Confirms a new order to the customer: items, totals, payment method and
| address. Sent for storefront orders (orderService.createOrderFromCart) and
| admin-placed ones (adminPlaceOrderService), walk-in customers included when
| the admin typed their email.
|   - Switch: isEmailSendingFeatureOnAfterOrderPlaced, WebsiteMaster AND
|     CompanyMaster (plus the usual isSendingEmailFeatureOn).
|   - Content: the vendor's own "Order Placed" template, else the platform
|     default (emailTemplates/orderPlacedEmail.js).
|   - Sent in the background from the vendor's email account: a refused or
|     failed email is only logged and never affects the order.
*/

const FEATURE_FLAG = 'isEmailSendingFeatureOnAfterOrderPlaced';

// The storefront creates the order first and records how the customer pays in
// a second request, so the email waits this long and then reads the order
// again - otherwise it could never name the payment method.
const STOREFRONT_SEND_DELAY_MS = 15 * 1000;

const getPaymentMethodLabel = (payment) => {
    try {
        if (payment?.method === PAYMENT_METHODS.COD) return 'Cash on Delivery';
        // Online without a gateway = QR / bank transfer (paymentService.selectManualTransfer).
        if (payment?.method === PAYMENT_METHODS.ONLINE) return payment.gateway ? 'Online payment' : 'QR / bank transfer';
        return 'Not chosen yet';
    } catch (err) {
        throw err;
    }
};

// { name, email } of whoever the order is for; email is null when there is none.
const resolveRecipient = async (order) => {
    try {
        if (order.isWalkInCustomer) {
            return { name: order.walkInCustomer?.name || '', email: order.walkInCustomer?.email || null };
        }
        const user = order.userId ? await User.findById(order.userId).select('name email').lean() : null;
        return { name: user?.name || '', email: user?.email || null };
    } catch (err) {
        throw err;
    }
};

const describeItem = (item) => {
    try {
        return [item.productName, item.variantName, item.sizeName].filter(Boolean).join(' / ');
    } catch (err) {
        throw err;
    }
};

// Only a full web address can be loaded from an inbox; anything else = no picture.
const toEmailImageUrl = (url) => {
    try {
        return /^https?:\/\//i.test(url || '') && URL.canParse(url) ? new URL(url).href : null;
    } catch (err) {
        throw err;
    }
};

// Pictures are decoration: if they can't be looked up the email goes without them.
const resolveImageUrls = async (order) => {
    try {
        const urls = await invoiceService.resolveItemImageUrls(order.vendorId, order.items || []).catch((err) => {
            logger.logWarning('Order placed email - product images could not be resolved', { vendorId: order.vendorId, orderId: order._id, err });
            return [];
        });
        return urls.map(toEmailImageUrl);
    } catch (err) {
        throw err;
    }
};

// Pictures are linked, not embedded, so they don't count in the vendor's
// images-per-email limit. No item has one = no picture column.
const buildItemsHtml = (items, formatMoney, imageUrls) => {
    try {
        const hasImages = imageUrls.some(Boolean);
        const rows = items.map((item, index) => {
            const image = imageUrls[index]
                ? `<img src="${escapeHtml(imageUrls[index])}" alt="${escapeHtml(item.productName)}" width="60" border="0">`
                : '';
            const imageCell = hasImages ? `<td width="60" align="center">${image}</td>` : '';
            const cells = [item.quantity, formatMoney(item.unitPrice), formatMoney(item.lineAmount)]
                .map((value) => `<td align="right">${escapeHtml(value)}</td>`)
                .join('');
            return `<tr>${imageCell}<td>${escapeHtml(describeItem(item))}</td>${cells}</tr>`;
        }).join('');
        const header = `<tr><th align="left"${hasImages ? ' colspan="2"' : ''}>Product</th><th align="right">Qty</th><th align="right">Price</th><th align="right">Amount</th></tr>`;
        return `<table border="1" cellpadding="8" cellspacing="0" width="100%"><thead>${header}</thead><tbody>${rows}</tbody></table>`;
    } catch (err) {
        throw err;
    }
};

const buildItemsText = (items, formatMoney) => {
    try {
        return items
            .map((item) => `- ${describeItem(item)}: ${item.quantity} x ${formatMoney(item.unitPrice)} = ${formatMoney(item.lineAmount)}`)
            .join('\n');
    } catch (err) {
        throw err;
    }
};

// { html, text }: the {{tokens}} for each body. Everything typed by a person
// (names, addresses) is escaped in the HTML ones.
const buildOrderPlacedTokens = (order, customerName, companySettingsData, imageUrls = []) => {
    try {
        const formatMoney = buildOrderMoneyFormatter(order);
        const items = order.items || [];
        const isShippingPending = order.shippingPriceBreakdown?.isShippingPending === true
            || order.shippingAmount === null || order.shippingAmount === undefined;
        const shippingAddress = order.adminEnteredAddress
            || formatAddressSnapshot(order.shippingAddressSnapshot)
            || order.walkInCustomer?.address
            || '-';

        const text = {
            customerName: customerName || 'Customer',
            storeName: companySettingsData?.companyName || '',
            orderNumber: order.orderNumber,
            orderDate: formatOrderDate(order.orderPlacedAt || order.createdAt),
            itemCount: items.length,
            subtotal: formatMoney(order.subtotal),
            discount: formatMoney(order.totalDiscountAmount),
            freeCash: formatMoney(order.totalFreeCashAmount),
            tax: formatMoney(order.totalTaxAmount),
            shipping: isShippingPending ? 'To be confirmed' : formatMoney(order.shippingAmount),
            additionalCharges: formatMoney(order.additionalCharges),
            grandTotal: formatMoney(order.grandTotal),
            paymentMethod: getPaymentMethodLabel(order.payment),
            paymentStatus: PAYMENT_STATUS_LABELS[order.payment?.status] || 'Pending',
            shippingAddress,
            billingAddress: order.billingAddressSnapshot ? formatAddressSnapshot(order.billingAddressSnapshot) : shippingAddress
        };
        const html = Object.fromEntries(Object.entries(text).map(([key, value]) => [key, escapeHtml(value)]));

        return {
            html: { ...html, orderItems: buildItemsHtml(items, formatMoney, imageUrls) },
            text: { ...text, orderItems: buildItemsText(items, formatMoney) }
        };
    } catch (err) {
        throw err;
    }
};

const stripImageTokens = (str) => {
    try {
        return String(str || '').replace(/\{\{\s*image:[a-z0-9_-]+\s*\}\}/gi, '');
    } catch (err) {
        throw err;
    }
};

// Emails the customer about an order that was just placed. The order is read
// fresh, so the email shows its payment method and current totals.
const sendOrderPlacedEmail = async ({ vendorId, orderId, companyMasterData, websiteMasterData, companySettingsData, userId = null }) => {
    try {
        const order = await Order.findOne({ _id: orderId, vendorId, status: { $ne: 'D' } }).lean();
        if (!order) {
            return common.returnResult(false, 404, 'Order not found.');
        }
        // Cancelled within seconds: the customer gets the cancellation email instead.
        if (order.cancelledAt) {
            return common.returnResult(false, 409, 'The order was cancelled before its confirmation was sent.');
        }

        const recipient = await resolveRecipient(order);
        if (!recipient.email) {
            return common.returnResult(false, 400, 'The customer has no email address.');
        }

        const templateResult = await emailTemplateMasterService.resolveTemplateForModule(
            vendorId, EMAIL_MODULES.ORDER_PLACED, companyMasterData, companySettingsData, websiteMasterData
        );
        if (!templateResult.isSuccess) {
            return templateResult;
        }
        const { template, isDefault } = templateResult.meta;

        // CC/BCC, attachments and {{image:name}} placements of a vendor template.
        const extras = await emailTemplateMasterService.buildTemplateEmailExtras({
            vendorId, template, isDefault, companyMasterData, websiteMasterData, companySettingsData
        });
        const tokens = buildOrderPlacedTokens(order, recipient.name, companySettingsData, await resolveImageUrls(order));

        return await emailService.sendEmail({
            vendorId,
            module: EMAIL_MODULES.ORDER_PLACED,
            to: recipient.email,
            cc: extras.cc,
            bcc: extras.bcc,
            includeCompanyCc: extras.includeCompanyCc,
            includeCompanyBcc: extras.includeCompanyBcc,
            subject: stripImageTokens(emailService.renderTemplateString(template.subject, { ...tokens.text, orderItems: '' })),
            html: extras.renderImages(emailService.renderTemplateString(template.htmlBody, tokens.html)),
            text: template.textBody ? stripImageTokens(emailService.renderTemplateString(template.textBody, tokens.text)) : undefined,
            attachments: extras.attachments,
            images: extras.images,
            userId,
            companyMasterData,
            websiteMasterData,
            companySettingsData,
            isDefaultTemplate: isDefault,
            platformHtml: tokens.html.orderItems
        });
    } catch (err) {
        throw err;
    }
};

// Never delays or fails the order: the send runs after the request is
// answered, and a refusal or error is only logged (a promise-level .catch, same
// as adminNewOrderEmailService.sendNewOrderEmailToAdminInBackground).
const sendOrderPlacedEmailInBackground = ({ order, companyMasterData, websiteMasterData, companySettingsData, userId = null }) => {
    try {
        if (!order) return;
        const logDetails = { vendorId: order.vendorId, orderId: order._id };
        if (websiteMasterData?.[FEATURE_FLAG] !== true || companyMasterData?.[FEATURE_FLAG] !== true) {
            logger.logInfo(0, 1, 'Order placed email is switched off for this vendor', logDetails);
            return;
        }

        const timer = setTimeout(() => {
            sendOrderPlacedEmail({ vendorId: order.vendorId, orderId: order._id, companyMasterData, websiteMasterData, companySettingsData, userId })
                .then((result) => {
                    if (!result.isSuccess) {
                        logger.logInfo(0, 1, 'Order placed email was not sent', { ...logDetails, reason: result.message });
                    }
                })
                .catch((err) => logger.logWarning('Order placed email - background send failed', { ...logDetails, err }));
        }, order.isPlacedByAdmin ? 0 : STOREFRONT_SEND_DELAY_MS);
        // A one-off script or test that places an order can still exit.
        timer.unref();
    } catch (err) {
        throw err;
    }
};

module.exports = {
    sendOrderPlacedEmail,
    sendOrderPlacedEmailInBackground,
    buildOrderPlacedTokens
};
