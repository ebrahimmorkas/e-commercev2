const Invoice = require('../models/Invoice');
const Order = require('../models/Order');
const Product = require('../models/Product');
const User = require('../models/User');
const CompanySettings = require('../models/CompanySettings');
const CompanyMaster = require('../models/CompanyMaster');
const WebsiteMaster = require('../models/WebsiteMaster');
const CountryMaster = require('../models/CountryMaster');
const StateMaster = require('../models/StateMaster');
const counterService = require('./counterService');
const emailService = require('./emailService');
const invoicePdfService = require('./invoicePdfService');
const bankFieldTemplateService = require('./bankFieldTemplateService');
const taxIdService = require('./taxIdService');
const taxCalculationService = require('./taxCalculationService');
const common = require('../utils/common');
const logger = require('../utils/logger');
const { amountInWords } = require('../utils/amountInWords');
const { EMAIL_MODULES } = require('../constants/emailModuleConstants');

const DEFAULT_INVOICE_PREFIX = 'SI';
const CREDIT_NOTE_PREFIX = 'CN';
const FEATURE_FLAG = 'isPDFDownloadableFeatureOn';

const roundTo = (value, decimals) => {
    const factor = 10 ** decimals;
    return Math.round((Number(value) || 0) * factor) / factor;
};

// "VAT 5%" / "GST 18%" tax names -> the label for the tax columns. Anything else stays generic.
const deriveTaxLabel = (taxNames) => {
    const joined = taxNames.join(' ');
    if (/vat/i.test(joined)) return 'VAT';
    if (/gst/i.test(joined)) return 'GST';
    return 'Tax';
};

const buildAddressLines = (snapshot) => {
    if (!snapshot) return [];
    const streetLine = [snapshot.floor ? `Floor ${snapshot.floor}` : null, snapshot.roomNo, snapshot.building].filter(Boolean).join(', ');
    const cityLine = [snapshot.cityName, [snapshot.stateName, snapshot.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [streetLine, snapshot.addressInWords, cityLine, snapshot.countryName].filter(Boolean);
};

const buildSeller = async (companySettingsData) => {
    try {
        const settings = companySettingsData || {};
        const [state, country] = await Promise.all([
            settings.storeStateId ? StateMaster.findById(settings.storeStateId).select('state_name').lean() : null,
            settings.storeCountryId ? CountryMaster.findById(settings.storeCountryId).select('country_name').lean() : null
        ]);

        return {
            name: settings.companyName || settings.adminName || null,
            addressLines: [
                settings.adminAddress,
                [settings.adminCity, settings.adminPincode].filter(Boolean).join(' ')
            ].filter(Boolean),
            region: state?.state_name || settings.adminState || null,
            country: country?.country_name || null,
            phone: settings.adminPhoneNumber || null,
            email: settings.adminEmail || null,
            trn: settings.taxRegistrationNumber || null,
            logoUrl: settings.companyLogo?.url || null
        };
    } catch (err) {
        throw err;
    }
};

// The store country's bank fields that are filled in, as printed on the
// invoice - null when there is nothing to print.
const buildBank = async (companySettingsData, { useIban = false } = {}) => {
    try {
        const rows = await bankFieldTemplateService.resolveBankDetailsForDisplay(companySettingsData, { useIban });
        if (!rows) return null;
        return { fields: rows.map((row) => ({ label: row.label, value: row.value })) };
    } catch (err) {
        throw err;
    }
};

const buildBuyer = async (order) => {
    try {
        if (order.isWalkInCustomer) {
            const walkIn = order.walkInCustomer || {};
            return {
                name: walkIn.name || 'Walk-in Customer',
                addressLines: walkIn.address ? [walkIn.address] : [],
                phone: walkIn.phone || null,
                email: walkIn.email || null,
                trn: null,
                contactPerson: null
            };
        }

        const user = order.userId
            ? await User.findById(order.userId).select('name email phone_no isTaxRegistered businessFullName trn').lean()
            : null;
        const snapshot = order.billingAddressSnapshot || order.shippingAddressSnapshot;
        const addressLines = snapshot ? buildAddressLines(snapshot) : (order.adminEnteredAddress ? [order.adminEnteredAddress] : []);

        // A customer who registered as tax registered is invoiced under their business name
        // and TRN, with themself as the contact person.
        const isBusiness = !!(user?.isTaxRegistered && user.businessFullName);
        return {
            name: isBusiness ? user.businessFullName : (user?.name || 'Customer'),
            addressLines,
            phone: user?.phone_no || null,
            email: user?.email || null,
            trn: isBusiness ? (user.trn || null) : null,
            contactPerson: isBusiness ? (user.name || null) : null
        };
    } catch (err) {
        throw err;
    }
};

// Adds components ([{ label, rate, amount }]) into `into`, by label.
const addComponents = (into, components, round) => {
    (components || []).forEach((component) => {
        const existing = into.find((item) => item.label === component.label);
        if (existing) {
            existing.rate = roundTo(existing.rate + component.rate, 4);
            existing.amount = round(existing.amount + component.amount);
        } else {
            into.push({ label: component.label, rate: component.rate, amount: round(component.amount) });
        }
    });
    return into;
};

// The order's GST split (taxCalculationService.resolveGstSupply), read back from its lines:
// INTRA (CGST + SGST/UTGST) or INTER (IGST). null when nothing is split, or - never expected -
// when lines disagree; the invoice then keeps a single tax column.
const deriveGstSupply = (items) => {
    const labels = new Set();
    items.forEach((item) => (item.taxBreakdown || []).forEach((tax) => (tax.components || []).forEach((component) => labels.add(component.label))));
    const isInter = labels.has('IGST');
    const isIntra = labels.has('CGST');
    if (isInter === isIntra) return null;
    return isInter
        ? { supplyType: taxCalculationService.GST_SUPPLY_TYPE.INTER, isUtgst: false }
        : { supplyType: taxCalculationService.GST_SUPPLY_TYPE.INTRA, isUtgst: labels.has('UTGST') };
};

// Turns the order's frozen line items/totals into invoice lines and reconciled totals.
const buildLinesAndTotals = (order, { roundOffToWhole = false } = {}) => {
    const decimals = order.currencyDecimalPlaces ?? 2;
    const round = (value) => roundTo(value, decimals);
    const gstSupply = deriveGstSupply(order.items);

    const taxNames = new Set();
    const lines = order.items.map((item) => {
        (item.taxBreakdown || []).forEach((tax) => taxNames.add(tax.taxName));
        const taxRate = roundTo((item.taxBreakdown || []).reduce((sum, tax) => sum + tax.taxRate, 0), 4);
        const taxAmount = round(item.lineTaxAmount || 0);
        let taxComponents = [];
        if (gstSupply) {
            taxComponents = (item.taxBreakdown || []).reduce((acc, tax) => addComponents(acc, tax.components, round), []);
            // A taxed line saved before the split existed (on an order edited since): split it the same way.
            if (taxComponents.length === 0 && taxAmount > 0) {
                taxComponents = taxCalculationService.redistributeComponents(
                    taxCalculationService.gstComponentRates(taxRate, gstSupply), taxAmount, round
                );
            }
        }
        return {
            description: [item.productName, item.variantName, item.sizeName].filter(Boolean).join(' - '),
            sku: item.sku || null,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            amount: round(item.lineAmount),
            taxRate,
            taxAmount,
            taxComponents,
            total: round(item.lineAmount + taxAmount)
        };
    });

    // Group the tax summary by rate (with the CGST/SGST/IGST split of each rate when there is one).
    const byRate = new Map();
    lines.forEach((line) => {
        const row = byRate.get(line.taxRate) || { rate: line.taxRate, taxableValue: 0, taxAmount: 0, components: [] };
        row.taxableValue = round(row.taxableValue + line.amount);
        row.taxAmount = round(row.taxAmount + line.taxAmount);
        line.taxComponents.forEach((component) => {
            const existing = row.components.find((item) => item.label === component.label);
            if (existing) existing.amount = round(existing.amount + component.amount);
            else row.components.push({ label: component.label, rate: component.rate, amount: component.amount });
        });
        byRate.set(line.taxRate, row);
    });
    const taxSummary = [...byRate.values()].sort((a, b) => b.rate - a.rate);

    // The printed tax total is the sum of the printed lines, so the invoice is internally
    // consistent. The order's own figures can differ from that by a rounding cent; whatever is
    // needed to land exactly on what the customer was charged goes into `adjustment`.
    const taxTotal = round(lines.reduce((sum, line) => sum + line.taxAmount, 0));
    const subtotal = round(order.subtotal);
    const discount = round(order.totalDiscountAmount || 0);
    const freeCash = round(order.totalFreeCashAmount || 0);
    const shipping = round(order.shippingAmount || 0);
    const additionalCharges = round(order.additionalCharges || 0);
    const exactGrandTotal = round(order.grandTotal);
    const adjustment = round(exactGrandTotal - (subtotal - discount - freeCash + shipping + additionalCharges + taxTotal));

    // Optional whole-amount rounding (vendor setting): the rounding is shown as its own row and the
    // invoice total becomes the rounded figure. The order itself still holds the exact amount.
    const grandTotal = roundOffToWhole ? Math.round(exactGrandTotal) : exactGrandTotal;
    const roundOff = round(grandTotal - exactGrandTotal);

    return {
        lines,
        taxSummary,
        gstSupplyType: gstSupply ? gstSupply.supplyType : null,
        taxLabel: deriveTaxLabel([...taxNames]),
        totals: {
            totalQuantity: lines.reduce((sum, line) => sum + line.quantity, 0),
            subtotal, discount, freeCash, shipping, additionalCharges, adjustment, roundOff, taxTotal, grandTotal
        }
    };
};

// The 2-digit GST state code (StateMaster.state_code) of an Indian state, by name - the order
// keeps only the state's name. null when it isn't found or isn't a numeric GST code.
const findGstStateCode = async (stateName, countryId) => {
    try {
        if (!stateName || !countryId) return null;
        const escaped = String(stateName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const state = await StateMaster.findOne({ country_id: countryId, state_name: new RegExp(`^${escaped}$`, 'i') }).select('state_code').lean();
        return state && /^\d{2}$/.test(state.state_code || '') ? state.state_code : null;
    } catch (err) {
        throw err;
    }
};

/**
 * Everything on an invoice that comes from the ORDER (buyer, place of supply, lines, totals, tax
 * summary, amounts in words). The seller/bank/declaration are deliberately not here: they are
 * frozen when the invoice is issued. Shared by issuing and by refreshing after an order edit so
 * the two can never disagree about how an order becomes an invoice.
 * @param {Object} seller - the invoice's seller block (only region/country are read, for place of supply)
 */
const buildOrderDerivedInvoiceFields = async (order, { seller, companySettingsData }) => {
    try {
        const buyer = await buildBuyer(order);
        const { lines, taxSummary, gstSupplyType, taxLabel, totals } = buildLinesAndTotals(order, {
            roundOffToWhole: companySettingsData?.invoiceRoundOffToWhole === true
        });

        const shipping = order.shippingAddressSnapshot;
        const placeStateName = shipping ? shipping.stateName : seller?.region;
        // A GST invoice names the place of supply with its state code, e.g. "Maharashtra (27)".
        const placeStateCode = gstSupplyType ? await findGstStateCode(placeStateName, companySettingsData?.storeCountryId) : null;
        const placeStateLabel = placeStateName && placeStateCode ? `${placeStateName} (${placeStateCode})` : placeStateName;
        const placeOfSupply = shipping
            ? [placeStateLabel, shipping.countryName].filter(Boolean).join(', ')
            : [placeStateLabel, seller?.country].filter(Boolean).join(', ') || null;

        return {
            buyer,
            placeOfSupply,
            lines,
            totals,
            taxSummary,
            gstSupplyType,
            taxLabel,
            amountInWords: amountInWords(totals.grandTotal, order.currencyCode, order.currencyDecimalPlaces),
            taxAmountInWords: amountInWords(totals.taxTotal, order.currencyCode, order.currencyDecimalPlaces)
        };
    } catch (err) {
        throw err;
    }
};

const isInvoiceFeatureOn = async (vendorId, websiteMasterData, companyMasterData) => {
    try {
        return await common.checkFeatureOnOrOff(vendorId, websiteMasterData, companyMasterData, FEATURE_FLAG, FEATURE_FLAG);
    } catch (err) {
        throw err;
    }
};

/**
 * Issues (or returns the already-issued) invoice for an order. Idempotent: one invoice per order.
 * Gated by isPDFDownloadableFeatureOn (WebsiteMaster AND CompanyMaster).
 */
const issueInvoiceForOrder = async (order, { companySettingsData, companyMasterData, websiteMasterData }) => {
    try {
        const vendorId = order.vendorId;

        const featureCheck = await isInvoiceFeatureOn(vendorId, websiteMasterData, companyMasterData);
        if (!featureCheck.isSuccess) return featureCheck;

        // Only the live invoice counts: a voided one (order rejected/cancelled, then restarted) is history.
        const existing = await Invoice.findOne({ vendorId, orderId: order._id, status: 'ISSUED' });
        if (existing) return common.returnResult(true, 200, 'Invoice already issued', { invoice: existing });

        if (order.cancelledAt) {
            return common.returnResult(false, 409, 'This order was cancelled, so no invoice can be issued for it.');
        }

        if (!order.items || order.items.length === 0) {
            // Orders from before line items were stored have nothing to invoice.
            return common.returnResult(false, 409, 'An invoice is not available for this order.');
        }

        const issuedAt = new Date();
        const year = issuedAt.getFullYear();
        const seller = await buildSeller(companySettingsData);
        const { buyer, placeOfSupply, lines, totals, taxSummary, gstSupplyType, taxLabel, amountInWords: totalInWords, taxAmountInWords } =
            await buildOrderDerivedInvoiceFields(order, { seller, companySettingsData });

        const sequence = await counterService.getNextSequenceValue(vendorId, `invoiceNumber:${year}`);
        const prefix = (companySettingsData?.invoicePrefix || DEFAULT_INVOICE_PREFIX).toUpperCase();
        // What the tax numbers are called (TRN / GSTIN / Tax ID), by the store country at issue time.
        const { profile: taxIdProfile } = await taxIdService.fetchTaxIdProfileForCountry(companySettingsData?.storeCountryId);

        try {
            const invoice = await Invoice.create({
                vendorId,
                orderId: order._id,
                orderNumber: order.orderNumber,
                orderPlacedAt: order.orderPlacedAt || order.createdAt || null,
                invoiceNumber: `${prefix}${String(year).slice(-2)}/${sequence}`,
                sequence,
                year,
                issuedAt,
                isTaxInvoice: !!seller.trn,
                taxLabel,
                gstSupplyType,
                taxIdLabel: taxIdProfile.label,
                seller,
                bank: await buildBank(companySettingsData, {
                    useIban: bankFieldTemplateService.isIbanFeatureOn(websiteMasterData, companyMasterData)
                }),
                declaration: companySettingsData?.invoiceDeclaration || null,
                buyer,
                placeOfSupply,
                currencyCode: order.currencyCode,
                currencyDecimalPlaces: order.currencyDecimalPlaces ?? 2,
                lines,
                totals,
                taxSummary,
                amountInWords: totalInWords,
                taxAmountInWords
            });
            logger.logInfo(1, 0, 'Invoice issued', { vendorId, orderId: order._id, invoiceNumber: invoice.invoiceNumber });
            return common.returnResult(true, 201, 'Invoice issued', { invoice });
        } catch (err) {
            // Two requests raced to invoice the same order - the unique {vendorId, orderId} index
            // let only one through; hand back the winner. (The loser's counter value is skipped.)
            if (err.code === 11000) {
                const winner = await Invoice.findOne({ vendorId, orderId: order._id, status: 'ISSUED' });
                if (winner) return common.returnResult(true, 200, 'Invoice already issued', { invoice: winner });
            }
            throw err;
        }
    } catch (err) {
        throw err;
    }
};

/**
 * Emails the customer their invoice PDF (attachment) when the vendor has switched
 * CompanySettings.emailInvoiceOnOrderPlaced on. Everything the email service already enforces
 * applies (email feature on, attachments allowed for the vendor, "pdf" an allowed extension,
 * size limit); a refusal is only logged. Returns null when nothing was attempted.
 */
// The current product/size image URL of each order item, in the same order (null = none).
const resolveItemImageUrls = async (vendorId, items) => {
    try {
        const productIds = [...new Set(items.map((item) => item.productId.toString()))];
        const products = await Product.find({ _id: { $in: productIds }, vendorId }).select('variants');
        const productMap = new Map(products.map((product) => [product._id.toString(), product]));

        return items.map((item) => {
            const variant = productMap.get(item.productId.toString())?.variants.id(item.variantId);
            return variant?.sizes.id(item.sizeId)?.image?.url || null;
        });
    } catch (err) {
        throw err;
    }
};

// Invoice lines hold no picture (like Order.items it is cosmetic, never frozen), so each line's
// current product/size image is looked up here - invoice lines are in the same order as order.items.
// Nothing found (deleted product, legacy order) just means that line prints without one.
const resolveLineImageUrls = async (invoice) => {
    try {
        const order = await Order.findOne({ _id: invoice.orderId, vendorId: invoice.vendorId }).select('items');
        if (!order || !order.items || order.items.length === 0) return [];

        return await resolveItemImageUrls(invoice.vendorId, order.items);
    } catch (err) {
        // Pictures are decoration - never let a lookup problem block the invoice itself.
        logger.logInfo(0, 1, 'Invoice product images could not be resolved - rendering without them', { invoiceId: invoice._id, reason: err.message });
        return [];
    }
};

const renderPdf = async (invoice, options = {}) =>
    invoicePdfService.renderInvoicePdf(invoice, { ...options, lineImageUrls: await resolveLineImageUrls(invoice) });

// A customer gets the invoice only once the order's payment is complete (a
// refunded order was paid, so it keeps it). The admin is not restricted.
const isInvoiceReleasedToCustomer = (order) => ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(order?.payment?.status);

const emailInvoiceToCustomer = async (order, invoice, { companySettingsData, companyMasterData, websiteMasterData }) => {
    try {
        if (companySettingsData?.emailInvoiceOnOrderPlaced !== true) return null;
        if (!isInvoiceReleasedToCustomer(order)) {
            logger.logInfo(0, 1, 'Invoice email skipped - the payment is not complete', { orderId: order._id });
            return null;
        }

        const user = order.isWalkInCustomer || !order.userId ? null : await User.findById(order.userId).select('email').lean();
        const to = order.isWalkInCustomer ? order.walkInCustomer?.email : user?.email;
        if (!to) {
            logger.logInfo(0, 1, 'Invoice email skipped - the customer has no email address', { orderId: order._id });
            return null;
        }

        const buffer = await renderPdf(invoice, { copies: companySettingsData?.invoicePrintDuplicateCopy === true ? 2 : 1 });
        const decimals = invoice.currencyDecimalPlaces ?? 2;
        const amount = `${invoice.currencyCode} ${invoice.totals.grandTotal.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
        const sellerName = invoice.seller.name || 'our store';
        const kind = invoice.isTaxInvoice ? 'tax invoice' : 'invoice';
        const greeting = `Hello ${invoice.buyer.contactPerson || invoice.buyer.name || ''}`.trim();
        const safeNumber = invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '-');

        const text = `${greeting},\n\nThank you for your order ${order.orderNumber}. Your ${kind} ${invoice.invoiceNumber} for ${amount} is attached to this email as a PDF.\n\nRegards,\n${sellerName}`;
        const html = `<p>${greeting},</p><p>Thank you for your order ${order.orderNumber}. Your ${kind} ${invoice.invoiceNumber} for ${amount} is attached to this email as a PDF.</p><p>Regards,<br>${sellerName}</p>`;

        const result = await emailService.sendEmail({
            vendorId: order.vendorId,
            module: EMAIL_MODULES.ORDER,
            to,
            subject: `Your ${kind} ${invoice.invoiceNumber} for order ${order.orderNumber}`,
            text,
            html,
            attachments: [{ filename: `Invoice-${safeNumber}.pdf`, content: buffer, mimeType: 'application/pdf', size: buffer.length }],
            userId: order.userId || order.placedByAdminId || undefined,
            companyMasterData,
            websiteMasterData,
            companySettingsData,
            // Built-in wording (no vendor template), so the template content rules don't apply.
            isDefaultTemplate: true
        });
        if (!result.isSuccess) {
            logger.logInfo(0, 1, 'Invoice email was not sent', { orderId: order._id, reason: result.message });
        }
        return result;
    } catch (err) {
        throw err;
    }
};

/**
 * Same as issueInvoiceForOrder but never throws - for the moment an order is placed, where a
 * problem with the invoice must not fail (or hide) an order that was already saved. If it
 * fails here, the invoice is simply issued on the first download instead. A newly issued
 * invoice is then emailed to the customer in the background (if the vendor turned that on), so
 * a slow mail server never delays the order confirmation.
 */
const tryIssueInvoiceForOrder = async (order, context) => {
    let issued = null;
    try {
        issued = await issueInvoiceForOrder(order, context);
    } catch (err) {
        logger.logWarning('invoiceService: could not issue invoice while placing order', { orderId: order._id, error: err });
        return null;
    }

    if (issued.isSuccess && issued.statusCode === 201) {
        emailInvoiceToCustomer(order, issued.meta.invoice, context).catch((err) => {
            logger.logWarning('invoiceService: invoice email failed', { orderId: order._id, error: err });
        });
    }
    return issued;
};

const emailInvoiceAfterPayment = async (order, context) => {
    try {
        // A payment that lands on a cancelled order is the vendor's to settle, not to invoice.
        if (order.cancelledAt) return null;

        let masters = context;
        if (!masters) {
            // Payment webhooks and the background payment check carry no vendor data.
            const [companySettingsData, companyMasterData, websiteMasterData] = await Promise.all([
                CompanySettings.findOne({ vendorId: order.vendorId }),
                CompanyMaster.findOne({ vendorId: order.vendorId }),
                WebsiteMaster.findOne()
            ]);
            masters = { companySettingsData, companyMasterData, websiteMasterData };
        }
        if (masters.companySettingsData?.emailInvoiceOnOrderPlaced !== true) return null;

        const issued = await issueInvoiceForOrder(order, masters);
        if (!issued.isSuccess) {
            logger.logInfo(0, 1, 'Invoice email skipped - no invoice for this order', { orderId: order._id, reason: issued.message });
            return null;
        }
        return await emailInvoiceToCustomer(order, issued.meta.invoice, masters);
    } catch (err) {
        throw err;
    }
};

/**
 * The order's payment was just completed AFTER it was placed (online payment confirmed, or marked
 * paid by the admin / delivery agent): emails the customer the invoice they couldn't get at
 * placement. Call it only on the change to PAID, so it goes out once. Runs in the background - a
 * failure is only logged and never affects the payment. `context` (the vendor's settings and
 * masters) is loaded when the caller has none.
 */
const emailInvoiceAfterPaymentInBackground = (order, context = null) => {
    try {
        setImmediate(() => {
            emailInvoiceAfterPayment(order, context).catch((err) => {
                logger.logWarning('invoiceService: invoice email after payment failed', { vendorId: order.vendorId, orderId: order._id, error: err });
            });
        });
    } catch (err) {
        throw err;
    }
};

/**
 * Voids the order's invoice and raises a full credit note against it - called when an order is
 * cancelled or rejected. Nothing to do if the order never got an invoice, or it is already void.
 * Deliberately NOT behind the feature flag: an invoice that exists must be corrected even if the
 * PDF feature was switched off afterwards.
 */
const voidInvoiceForOrder = async (order, reason) => {
    try {
        const invoice = await Invoice.findOne({ vendorId: order.vendorId, orderId: order._id, status: 'ISSUED' });
        if (!invoice) {
            return common.returnResult(true, 200, 'No invoice to void');
        }

        const now = new Date();
        const year = now.getFullYear();
        const sequence = await counterService.getNextSequenceValue(order.vendorId, `creditNoteNumber:${year}`);

        // Only flips an ISSUED invoice, so two racing cancellations can't both raise a credit note.
        const voided = await Invoice.findOneAndUpdate(
            { _id: invoice._id, status: 'ISSUED' },
            {
                $set: {
                    status: 'VOID',
                    voidedAt: now,
                    voidReason: reason || 'Order cancelled',
                    creditNote: { number: `${CREDIT_NOTE_PREFIX}${String(year).slice(-2)}/${sequence}`, sequence, year, issuedAt: now }
                }
            },
            { new: true }
        );
        if (voided) {
            logger.logInfo(1, 0, 'Invoice voided and credit note issued', { orderId: order._id, invoiceNumber: voided.invoiceNumber, creditNote: voided.creditNote.number });
        }
        return common.returnResult(true, 200, 'Invoice voided', { invoice: voided || invoice });
    } catch (err) {
        throw err;
    }
};

/** Never throws - a cancellation must not fail because of a problem with the invoice. */
const tryVoidInvoiceForOrder = (order, reason) =>
    voidInvoiceForOrder(order, reason).catch((err) => {
        logger.logWarning('invoiceService: could not void invoice for cancelled order', { orderId: order._id, error: err });
        return null;
    });

/**
 * Brings an order's ISSUED invoice back in line with the order after the order was edited
 * (products added, shipping price set/changed, delivery address changed). Invoices are issued when
 * the order is placed, and those edits are only allowed while the order is unpaid and open, so the
 * invoice is updated in place: same number, bumped `revision`. Without this the customer would
 * download (and a later credit note would reverse) figures from before the edit.
 * Only the order-derived fields change; the seller details stay as they were when it was issued.
 * Not behind the feature flag, for the same reason as voiding: an invoice that exists must stay correct.
 * Nothing to do if there is no invoice, it is void, or the order was cancelled.
 * @param {Object} [context]
 * @param {Object} [context.companySettingsData] - loaded from the DB when the caller has none to hand
 */
const refreshInvoiceForOrder = async (order, { companySettingsData } = {}) => {
    try {
        const { vendorId } = order;
        const invoice = await Invoice.findOne({ vendorId, orderId: order._id, status: 'ISSUED' });
        if (!invoice || order.cancelledAt || !order.items || order.items.length === 0) {
            return common.returnResult(true, 200, 'No invoice to refresh');
        }

        const settings = companySettingsData || await CompanySettings.findOne({ vendorId }).lean();
        const fields = await buildOrderDerivedInvoiceFields(order, { seller: invoice.seller, companySettingsData: settings });

        // Only touches an ISSUED invoice, so a cancellation that voided it meanwhile is never overwritten.
        const refreshed = await Invoice.findOneAndUpdate(
            { _id: invoice._id, status: 'ISSUED' },
            { $set: { ...fields, lastRevisedAt: new Date() }, $inc: { revision: 1 } },
            { returnDocument: 'after' }
        );
        if (!refreshed) {
            return common.returnResult(true, 200, 'No invoice to refresh');
        }

        logger.logInfo(1, 0, 'Invoice refreshed after order edit', { vendorId, orderId: order._id, invoiceNumber: refreshed.invoiceNumber, revision: refreshed.revision });
        return common.returnResult(true, 200, 'Invoice refreshed', { invoice: refreshed });
    } catch (err) {
        throw err;
    }
};

/** Never throws - an order edit must not fail because of a problem with the invoice. */
const tryRefreshInvoiceForOrder = (order, context) =>
    refreshInvoiceForOrder(order, context).catch((err) => {
        logger.logWarning('invoiceService: could not refresh invoice after order edit', { orderId: order._id, error: err });
        return null;
    });

/** What the order screens need to know: is there an invoice, what number, is it void, is there a credit note. */
const getInvoiceSummaryForOrder = async (vendorId, orderId) => {
    try {
        // The newest one: the live invoice, or - for a closed order - the one voided last. A
        // restarted order can also have an older voided invoice whose credit note still matters.
        const [invoice, latestCreditNote] = await Promise.all([
            Invoice.findOne({ vendorId, orderId }).sort({ createdAt: -1 }).select('invoiceNumber status creditNote').lean(),
            Invoice.findOne({ vendorId, orderId, 'creditNote.number': { $type: 'string' } }).sort({ createdAt: -1 }).select('creditNote').lean()
        ]);
        if (!invoice) return null;
        return { invoiceNumber: invoice.invoiceNumber, status: invoice.status, creditNoteNumber: latestCreditNote?.creditNote?.number || null };
    } catch (err) {
        throw err;
    }
};

/**
 * The PDF for one order: the invoice (issued first if it doesn't exist yet - older orders, or the
 * feature was off when the order was placed) or, with document 'credit-note', the credit note of a
 * cancelled order.
 * @param {string|null} userId - set for a customer download: they may only get their own orders' documents
 * @param {{ document?: 'invoice'|'credit-note' }} [options]
 */
const getInvoicePdfForOrder = async (vendorId, orderId, userId, context, { document = 'invoice' } = {}) => {
    try {
        const featureCheck = await isInvoiceFeatureOn(vendorId, context.websiteMasterData, context.companyMasterData);
        if (!featureCheck.isSuccess) return featureCheck;

        const orderFilter = { _id: orderId, vendorId, status: { $ne: 'D' } };
        if (userId) orderFilter.userId = userId;
        const order = await Order.findOne(orderFilter);
        if (!order) return common.returnResult(false, 404, 'Order not found.');

        // userId is set only for a customer's own download.
        if (userId && document !== 'credit-note' && !isInvoiceReleasedToCustomer(order)) {
            return common.returnResult(false, 403, 'Complete the payment to download the invoice.');
        }

        const copies = context.companySettingsData?.invoicePrintDuplicateCopy === true ? 2 : 1;

        if (document === 'credit-note') {
            // A restarted-then-closed-again order can have several; the latest credit note is the relevant one.
            const invoice = await Invoice.findOne({ vendorId, orderId: order._id, 'creditNote.number': { $type: 'string' } }).sort({ createdAt: -1 });
            if (!invoice) {
                return common.returnResult(false, 404, 'There is no credit note for this order.');
            }
            const buffer = await renderPdf(invoice, { document: 'credit-note', copies });
            const safeNumber = invoice.creditNote.number.replace(/[^A-Za-z0-9._-]/g, '-');
            return common.returnResult(true, 200, 'Credit note generated', { buffer, filename: `CreditNote-${safeNumber}.pdf` });
        }

        // A rejected/cancelled order can't be invoiced, but the invoice it already had (now void) can still be downloaded.
        let invoice;
        if (order.cancelledAt) {
            invoice = await Invoice.findOne({ vendorId, orderId: order._id }).sort({ createdAt: -1 });
            if (!invoice) return common.returnResult(false, 409, 'This order was cancelled, so no invoice can be issued for it.');
        } else {
            const issued = await issueInvoiceForOrder(order, context);
            if (!issued.isSuccess) return issued;
            invoice = issued.meta.invoice;
        }
        const buffer = await renderPdf(invoice, { copies });
        const safeNumber = invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '-');
        return common.returnResult(true, 200, 'Invoice generated', { buffer, filename: `Invoice-${safeNumber}.pdf` });
    } catch (err) {
        throw err;
    }
};

/**
 * The order's current (ISSUED) invoice as an email attachment, for an Order
 * step email template with "Attach invoice" ticked. null when the order has no
 * issued invoice (e.g. it was voided) or the payment is not complete - the
 * email then goes without it.
 */
const buildInvoiceAttachment = async (order, companySettingsData) => {
    try {
        if (!isInvoiceReleasedToCustomer(order)) return null;
        const invoice = await Invoice.findOne({ vendorId: order.vendorId, orderId: order._id, status: 'ISSUED' });
        if (!invoice) return null;
        const buffer = await renderPdf(invoice, { copies: companySettingsData?.invoicePrintDuplicateCopy === true ? 2 : 1 });
        const safeNumber = invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '-');
        return { filename: `Invoice-${safeNumber}.pdf`, content: buffer, mimeType: 'application/pdf', size: buffer.length };
    } catch (err) {
        throw err;
    }
};

module.exports = {
    resolveItemImageUrls,
    buildInvoiceAttachment,
    issueInvoiceForOrder,
    tryIssueInvoiceForOrder,
    emailInvoiceToCustomer,
    emailInvoiceAfterPaymentInBackground,
    voidInvoiceForOrder,
    tryVoidInvoiceForOrder,
    refreshInvoiceForOrder,
    tryRefreshInvoiceForOrder,
    getInvoiceSummaryForOrder,
    getInvoicePdfForOrder,
    // Exposed for unit tests only.
    _internal: { buildLinesAndTotals, renderPdf }
};
