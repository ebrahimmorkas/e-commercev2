const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const logger = require('../utils/logger.js');
const common = require('../utils/common');

/*
|--------------------------------------------------------------------------
| RATE LIMITS (express-rate-limit, in memory - one backend process)
|--------------------------------------------------------------------------
| Customer / admin payment routes count per logged-in user (vendor + user id),
| so customers behind one shared IP never block each other - mount them AFTER
| authenticate. The webhook counts per vendor + IP (Razorpay calls every store
| from the same few addresses).
|
| validate.trustProxy is off on purpose: server.js trusts the proxy chain
| (Vercel -> Render) for req.hostname / req.ip, and requireTrustedProxy keeps
| anyone else from reaching the backend directly.
*/

const MINUTE_MS = 60 * 1000;

// Answers in the app's usual { success, message } shape.
const limitHandler = (message) => (req, res) => {
    try {
        logger.logInfo(0, 1, 'Request refused - rate limit reached', {
            vendorId: req.vendorId, userId: req.user?._id, path: req.originalUrl
        });
        return common.sendError(res, 429, message);
    } catch (error) {
        logger.logException('rateLimiters: limitHandler - Exception while refusing a rate-limited request', { error });
    }
};

const userKey = (req) => {
    try {
        return `${req.vendorId}:${req.user?._id || ipKeyGenerator(req.ip || '')}`;
    } catch (err) {
        throw err;
    }
};

const vendorIpKey = (req) => {
    try {
        return `${req.vendorId}:${ipKeyGenerator(req.ip || '')}`;
    } catch (err) {
        throw err;
    }
};

const buildLimiter = ({ windowMs, limit, keyGenerator, message }) => rateLimit({
    windowMs,
    limit,
    keyGenerator,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: limitHandler(message),
    validate: { trustProxy: false }
});

// Starting a gateway payment (creates a payment page at the gateway each time).
const paymentInitiateLimiter = buildLimiter({
    windowMs: 10 * MINUTE_MS,
    limit: 10,
    keyGenerator: userKey,
    message: 'Too many payment attempts. Please wait a few minutes and try again.'
});

// The payment result page polls this every few seconds - and every call asks
// the gateway, so it must not be hammered.
const paymentStatusLimiter = buildLimiter({
    windowMs: MINUTE_MS,
    limit: 40,
    keyGenerator: userKey,
    message: 'Too many payment status checks. Please wait a moment.'
});

// Other customer payment routes (options, COD, bank transfer, report a problem).
const paymentCustomerLimiter = buildLimiter({
    windowMs: MINUTE_MS,
    limit: 30,
    keyGenerator: userKey,
    message: 'Too many requests. Please wait a moment and try again.'
});

// Admin payment / refund routes.
const paymentAdminLimiter = buildLimiter({
    windowMs: MINUTE_MS,
    limit: 30,
    keyGenerator: userKey,
    message: 'Too many requests. Please wait a moment and try again.'
});

// Gateway webhooks - generous (bursts after an outage), but not unlimited.
const paymentWebhookLimiter = buildLimiter({
    windowMs: MINUTE_MS,
    limit: 300,
    keyGenerator: vendorIpKey,
    message: 'Too many requests.'
});

module.exports = {
    paymentInitiateLimiter,
    paymentStatusLimiter,
    paymentCustomerLimiter,
    paymentAdminLimiter,
    paymentWebhookLimiter
};
