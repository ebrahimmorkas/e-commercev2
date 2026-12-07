const EmailLog = require('../models/EmailLog');
const emailProviderConfig = require('../config/emailProviderConfig');
const { getProvider, SUPPORTED_EMAIL_PROVIDERS } = require('./emailProviders/emailProviderFactory');
const common = require('../utils/common');
const logger = require('../utils/logger');

/*
|--------------------------------------------------------------------------
| PLATFORM EMAIL
|--------------------------------------------------------------------------
| Emails the platform sends to a vendor through the PLATFORM's own sending
| account (PLATFORM_EMAIL_* in .env, see config/emailProviderConfig.js), not
| the vendor's own email account - e.g. the "new order received" email to the
| vendor's admin. Unlike emailService.sendEmail:
|   - it does not need the vendor's email account to be set up,
|   - it ignores the email feature switch (isSendingEmailFeatureOn) and the
|     vendor's email quota - it is not the vendor's email,
|   - it still writes an EmailLog row (isPlatformEmail: true), so it shows in
|     the email history but is never counted in the quota.
| Which provider is used is PLATFORM_EMAIL_PROVIDER (nodemailer / sendgrid /
| ses), with that provider's normal credentials from .env.
*/

const resolveFromEmail = () => {
    try {
        const { platform, nodemailer } = emailProviderConfig;
        if (platform.fromEmail) return platform.fromEmail;
        // Most SMTP servers only let the signed-in account send as itself.
        return platform.provider === 'nodemailer' ? nodemailer.user || null : null;
    } catch (err) {
        throw err;
    }
};

// Whether the platform account has everything its provider needs to send.
const isConfigured = () => {
    try {
        const { platform, nodemailer, sendgrid, ses } = emailProviderConfig;
        if (!SUPPORTED_EMAIL_PROVIDERS.includes(platform.provider)) return false;
        if (!resolveFromEmail()) return false;
        if (platform.provider === 'nodemailer') return !!(nodemailer.host && nodemailer.port && nodemailer.user && nodemailer.pass);
        if (platform.provider === 'sendgrid') return !!sendgrid.apiKey;
        if (platform.provider === 'ses') return !!ses.region;
        return false;
    } catch (err) {
        throw err;
    }
};

// '"Name" <address>' - quotes, angle brackets and line breaks are removed
// from the name so it can't break the header.
const formatFrom = (fromName) => {
    try {
        const address = resolveFromEmail();
        const name = String(fromName || emailProviderConfig.platform.fromName || '').replace(/["<>\r\n]/g, '').trim();
        return name ? `"${name}" <${address}>` : address;
    } catch (err) {
        throw err;
    }
};

/**
 * Sends one email through the platform's account and records it in EmailLog.
 * A refusal (platform account not set up, nothing to send to) is a returned
 * result; a provider error is thrown, leaving the EmailLog row as FAILED.
 * @returns {Promise<Object>} returnResult - meta { emailLogId, messageId } on success
 */
const sendPlatformEmail = async ({ vendorId, module, to, subject, html, text, fromName = null, userId = null }) => {
    try {
        if (!module) {
            return common.returnResult(false, 400, 'module is required.');
        }
        if (!subject) {
            return common.returnResult(false, 400, 'subject is required.');
        }
        if (!html && !text) {
            return common.returnResult(false, 400, 'Either text or html body is required.');
        }
        const toList = [...new Set((Array.isArray(to) ? to : [to]).filter(Boolean).map((email) => String(email).toLowerCase().trim()))];
        if (toList.length === 0) {
            return common.returnResult(false, 400, 'At least one recipient email is required.');
        }
        if (!isConfigured()) {
            return common.returnResult(false, 503, 'The platform email account is not set up (PLATFORM_EMAIL_* in .env).');
        }

        const providerName = emailProviderConfig.platform.provider;
        const from = formatFrom(fromName);

        // Written as FAILED before the send, flipped to SENT once the provider
        // accepts it - same bookkeeping as emailService.sendEmail.
        const emailLog = await EmailLog.create({
            vendorId,
            module,
            provider: providerName,
            from,
            to: toList,
            subject,
            html: html || null,
            text: text || null,
            isDefaultTemplate: true,
            isPlatformEmail: true,
            sendStatus: 'FAILED',
            createdBy: userId
        });

        const result = await getProvider(providerName).send({ from, to: toList, subject, text, html });

        emailLog.sendStatus = 'SENT';
        emailLog.providerMessageId = result.messageId || null;
        await emailLog.save();

        logger.logInfo(1, 0, 'Platform email sent', { vendorId, module, provider: providerName });
        return common.returnResult(true, 200, 'Email sent successfully', { emailLogId: emailLog._id, messageId: result.messageId || null });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    isConfigured,
    sendPlatformEmail
};
