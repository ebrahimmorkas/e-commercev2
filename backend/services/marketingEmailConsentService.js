const crypto = require('crypto');
const Vendor = require('../models/Vendor');
const common = require('../utils/common');

/*
|--------------------------------------------------------------------------
| MARKETING EMAIL CONSENT
|--------------------------------------------------------------------------
| A promotional email (discount, Free Cash offers, an admin's promotional
| Send Email) goes only to customers whose User.marketingConsent.email is
| true. Customers opt in or out on the storefront's "Privacy & communication"
| page, or opt out with the unsubscribe link every promotional email carries.
| Order receipts and account notices are not marketing and go to everyone.
|
| The unsubscribe link needs no login: its token is the customer's encoded id
| plus an HMAC over vendor + customer, so it only works on that vendor's
| domain, for that customer, and can't be made up for anyone else.
*/

// Added to a User query to keep only customers who agreed to marketing email.
const MARKETING_EMAIL_FILTER = Object.freeze({ 'marketingConsent.email': true });

const UNSUBSCRIBE_PATH = '/unsubscribe';

const tokenSecret = () => {
    const secret = process.env.UNSUBSCRIBE_TOKEN_SECRET || process.env.ACCESS_TOKEN_SECRET;
    if (!secret) throw new Error('UNSUBSCRIBE_TOKEN_SECRET (or ACCESS_TOKEN_SECRET) must be set to sign unsubscribe links');
    return secret;
};

const sign = (vendorId, userId) => crypto
    .createHmac('sha256', tokenSecret())
    .update(`unsubscribe:email:${vendorId}:${userId}`)
    .digest('base64url')
    .slice(0, 32);

const createUnsubscribeToken = (vendorId, userId) => {
    try {
        return `${common.encodeId(String(userId))}.${sign(String(vendorId), String(userId))}`;
    } catch (err) {
        throw err;
    }
};

// The customer id the token is for, or null when it's malformed or not for this vendor.
const verifyUnsubscribeToken = (vendorId, token) => {
    try {
        const [encodedUserId, signature] = String(token || '').split('.');
        if (!encodedUserId || !signature) return null;
        let userId;
        try {
            userId = String(common.decodeId(encodedUserId));
        } catch {
            return null;
        }
        if (!/^[a-f0-9]{24}$/i.test(userId)) return null;
        const expected = Buffer.from(sign(String(vendorId), userId));
        const given = Buffer.from(signature);
        if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
        return userId;
    } catch (err) {
        throw err;
    }
};

// The vendor's storefront address. Production storefronts are https on the vendor's
// domain (as payment return URLs are); a local domain points at the Vite dev server.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const storefrontOrigin = (domain) => {
    if (process.env.STOREFRONT_BASE_URL) return process.env.STOREFRONT_BASE_URL.replace(/\/+$/, '');
    if (LOCAL_HOSTS.has(domain)) return `http://${domain}:${process.env.STOREFRONT_DEV_PORT || 5173}`;
    return `https://${domain}`;
};

/**
 * Builds the per-customer unsubscribe URL for one vendor. The vendor's domain
 * is read once and reused for every customer in a send.
 * @returns {Promise<(userId) => string|null>} null for a vendor without a domain.
 */
const makeUnsubscribeUrlBuilder = async (vendorId) => {
    try {
        const vendor = await Vendor.findById(vendorId).select('domain').lean();
        const domain = vendor?.domain ? String(vendor.domain).trim().toLowerCase() : null;
        if (!domain) return () => null;
        const origin = storefrontOrigin(domain);
        return (userId) => `${origin}${UNSUBSCRIBE_PATH}?token=${encodeURIComponent(createUnsubscribeToken(vendorId, userId))}`;
    } catch (err) {
        throw err;
    }
};

const escapeHtml = (value) => String(value || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Adds the "why you got this / unsubscribe" footer to an email's HTML and text.
const appendUnsubscribeFooter = ({ html, text, url, storeName }) => {
    try {
        if (!url) return { html, text };
        const store = storeName ? escapeHtml(storeName) : 'this store';
        const footerHtml = `<div style="margin-top:32px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;">`
            + `You're receiving this because you agreed to marketing emails from ${store}. `
            + `<a href="${escapeHtml(url)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a></div>`;
        const footerText = `\n\n--\nYou're receiving this because you agreed to marketing emails from ${storeName || 'this store'}. Unsubscribe: ${url}`;
        const body = String(html || '');
        // Inside </body> when the email is a full document, otherwise at the end.
        const closeBody = body.search(/<\/body\s*>/i);
        return {
            html: closeBody >= 0 ? `${body.slice(0, closeBody)}${footerHtml}${body.slice(closeBody)}` : `${body}${footerHtml}`,
            text: text ? `${text}${footerText}` : text
        };
    } catch (err) {
        throw err;
    }
};

module.exports = {
    MARKETING_EMAIL_FILTER,
    UNSUBSCRIBE_PATH,
    createUnsubscribeToken,
    verifyUnsubscribeToken,
    makeUnsubscribeUrlBuilder,
    appendUnsubscribeFooter
};
