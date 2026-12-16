const crypto = require('crypto');
const logger = require('../utils/logger.js');
const common = require('../utils/common');

/*
| Live, every request must come through the frontend host (Vercel), which
| adds the x-proxy-secret header (see proxy.mjs at the repository root).
| The backend's own Render address is public, and with 'trust proxy' on,
| req.hostname is read from X-Forwarded-Host - so without this check anyone
| could call the backend directly and pick any vendor's domain.
|
| On only when PROXY_SHARED_SECRET is set (Render). Unset = local development,
| where the Vite proxy has no secret - every request is let through.
*/

const PROXY_SECRET_HEADER = 'x-proxy-secret';

// Timing-safe: both sides hashed first so their lengths always match.
const isSameSecret = (given, expected) => {
    try {
        const givenHash = crypto.createHash('sha256').update(String(given)).digest();
        const expectedHash = crypto.createHash('sha256').update(String(expected)).digest();
        return crypto.timingSafeEqual(givenHash, expectedHash);
    } catch (err) {
        throw err;
    }
};

const requireTrustedProxy = (req, res, next) => {
    try {
        const expected = (process.env.PROXY_SHARED_SECRET || '').trim();
        if (!expected) {
            return next();
        }
        const given = req.headers[PROXY_SECRET_HEADER];
        if (typeof given !== 'string' || !isSameSecret(given, expected)) {
            logger.logWarning('Request refused - it did not come through the trusted proxy', {
                additionalData: { path: req.originalUrl, hostname: req.hostname, ip: req.ip }
            });
            return common.sendError(res, 403, 'Forbidden.');
        }
        // Never passed on (e.g. into logs of the request headers).
        delete req.headers[PROXY_SECRET_HEADER];
        return next();
    } catch (error) {
        logger.logException('Exception in requireTrustedProxy middleware', error);
    }
};

module.exports = requireTrustedProxy;
