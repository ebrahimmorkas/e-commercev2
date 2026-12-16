// Checks run once at boot, before anything else (server.js). On the live
// server (NODE_ENV=production) a missing secret that would silently break
// things later stops the process instead, with a clear message in the
// hosting platform's log.

const isHexKey = (value) => {
    try {
        return /^[0-9a-f]{64}$/i.test(String(value || '').trim());
    } catch (err) {
        throw err;
    }
};

const runStartupChecks = () => {
    try {
        const isProduction = process.env.NODE_ENV === 'production';

        // Without a fixed key, every vendor's saved payment gateway keys are
        // encrypted with a random per-process key and can't be read after the
        // next restart (utils/common.js encryptSecret / decryptSecret).
        if (!isHexKey(process.env.CREDENTIALS_ENCRYPTION_KEY)) {
            const message = 'CREDENTIALS_ENCRYPTION_KEY is missing or is not 64 hex characters - saved payment gateway keys would become unreadable after a restart.';
            if (isProduction) {
                console.error(`[startup] FATAL: ${message} Set it in the server environment and restart.`);
                process.exit(1);
            }
            console.warn(`[startup] WARNING: ${message}`);
        }

        // Without it, the backend's own public address accepts any
        // X-Forwarded-Host (middlewares/requireTrustedProxy.js).
        if (isProduction && !String(process.env.PROXY_SHARED_SECRET || '').trim()) {
            console.warn('[startup] WARNING: PROXY_SHARED_SECRET is not set - requests reaching the backend directly (not through the frontend host) are not refused.');
        }
    } catch (err) {
        throw err;
    }
};

module.exports = {
    runStartupChecks
};
