const VendorPaymentGatewayCredentials = require('../models/VendorPaymentGatewayCredentials');
const { PAYMENT_GATEWAYS, SELF_SERVICE_PAYMENT_GATEWAYS } = require('../constants/paymentGatewayConstants');
const logger = require('../utils/logger');
const common = require('../utils/common');

// Which gateways require a profileId alongside the secret key. PayTabs'
// server_key alone doesn't identify the merchant profile - Stripe's secret
// key does, so it has no equivalent requirement.
const GATEWAYS_REQUIRING_PROFILE_ID = [PAYMENT_GATEWAYS.PAYTABS];

// Admin-entered - see scripts/manageVendorPaymentGatewayCredentials.js.
// Re-saving resets isActive back to false, since credentials changing means
// they haven't been reconfirmed working yet.
const saveOrUpdateCredentials = async (vendorId, adminUserId, gateway, data) => {
    try {
        // Razorpay keys (and the webhook secret every Razorpay webhook is
        // checked with) are entered by the vendor in Company Settings >
        // Payment & Bank, where they are tested with Razorpay before saving.
        if (SELF_SERVICE_PAYMENT_GATEWAYS.includes(gateway)) {
            return common.returnResult(false, 400, `${gateway} credentials are entered by the vendor in Company Settings > Payment & Bank, not with this script. activate / deactivate / view still work.`);
        }
        if (!data.serverKey) {
            return common.returnResult(false, 400, 'serverKey is required.');
        }
        if (GATEWAYS_REQUIRING_PROFILE_ID.includes(gateway) && !data.profileId) {
            return common.returnResult(false, 400, `profileId is required for ${gateway}.`);
        }

        let credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway });
        if (!credentials) {
            credentials = new VendorPaymentGatewayCredentials({ vendorId, gateway, createdBy: adminUserId });
        }

        credentials.profileId = data.profileId || null;
        credentials.encryptedServerKey = common.encryptSecret(data.serverKey);
        credentials.encryptedClientKey = data.clientKey ? common.encryptSecret(data.clientKey) : null;
        credentials.baseUrl = data.baseUrl || null;
        credentials.notes = data.notes || null;
        credentials.isActive = false;
        credentials.updatedBy = adminUserId;

        await credentials.save();

        logger.logInfo(1, 0, 'Vendor payment gateway credentials saved', { vendorId, gateway });
        return common.returnResult(true, 200, 'Credentials saved. Run `activate` once you have confirmed a real test payment works.', { credentials: redact(credentials) });
    } catch (err) {
        throw err;
    }
};

// Manual go-live switch - flipped by the platform owner only after they've
// actually confirmed a test payment works end-to-end for this vendor.
const setActive = async (vendorId, adminUserId, gateway, isActive) => {
    try {
        const credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway });
        if (!credentials) {
            return common.returnResult(false, 404, 'No credentials saved for this vendor yet.');
        }

        credentials.isActive = isActive;
        credentials.updatedBy = adminUserId;
        await credentials.save();

        logger.logInfo(1, 0, 'Vendor payment gateway credentials activation changed', { vendorId, gateway, isActive });
        return common.returnResult(true, 200, `Credentials are now ${isActive ? 'active' : 'inactive'}.`, { credentials: redact(credentials) });
    } catch (err) {
        throw err;
    }
};

// Returns the DECRYPTED credentials for internal use only (paymentService
// building an actual gateway request) - never send this straight back out
// through any controller/API response.
const fetchDecryptedCredentials = async (vendorId, gateway) => {
    try {
        // status 'D' = the vendor removed their keys in Company Settings.
        const credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway, isActive: true, status: { $ne: 'D' } });
        if (!credentials) {
            return null;
        }

        return {
            profileId: credentials.profileId,
            serverKey: common.decryptSecret(credentials.encryptedServerKey),
            clientKey: common.decryptSecret(credentials.encryptedClientKey),
            webhookSecret: credentials.encryptedWebhookSecret ? common.decryptSecret(credentials.encryptedWebhookSecret) : null,
            baseUrl: credentials.baseUrl
        };
    } catch (err) {
        throw err;
    }
};

// Redacted view for CLI/log output - never surfaces the encrypted secret
// blobs, let alone plaintext.
const redact = (credentials) => ({
    vendorId: credentials.vendorId,
    gateway: credentials.gateway,
    profileId: credentials.profileId,
    hasServerKey: !!credentials.encryptedServerKey,
    hasClientKey: !!credentials.encryptedClientKey,
    hasWebhookSecret: !!credentials.encryptedWebhookSecret,
    mode: credentials.mode || null,
    verifiedAt: credentials.verifiedAt || null,
    baseUrl: credentials.baseUrl,
    isActive: credentials.isActive,
    // 'D' = the vendor removed it from Company Settings.
    status: credentials.status,
    notes: credentials.notes
});

const fetchCredentialsSummary = async (vendorId, gateway) => {
    try {
        const credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway });
        return credentials ? redact(credentials) : null;
    } catch (err) {
        throw err;
    }
};

module.exports = {
    saveOrUpdateCredentials,
    setActive,
    fetchDecryptedCredentials,
    fetchCredentialsSummary
};
