const VendorPaymentGatewayCredentials = require('../models/VendorPaymentGatewayCredentials');
const razorpayProvider = require('./providers/payment/razorpayProvider');
const { resolvePaymentGateway, areTestPaymentsAllowed } = require('./paymentGatewayResolver');
const { PAYMENT_GATEWAYS } = require('../constants/paymentGatewayConstants');
const logger = require('../utils/logger');
const common = require('../utils/common');

/*
|--------------------------------------------------------------------------
| THE VENDOR'S OWN RAZORPAY ACCOUNT (Company Settings > Payment & Bank)
|--------------------------------------------------------------------------
| Each vendor has their own Razorpay account - the money of their store's
| online payments goes straight to their bank account. They enter their own
| Key ID, Key Secret and webhook secret here. The keys are saved (encrypted)
| only after Razorpay accepted them in a test call, and are live at once.
| Secrets are never returned - only whether one is saved.
|
| Offered only while online payment is granted (isPaymentGatewayFeatureOn on
| WebsiteMaster AND CompanyMaster) and the store's gateway is Razorpay
| (WebsiteMaster.mainPaymentGateway, else CompanyMaster.paymentGateway).
*/

const GATEWAY = PAYMENT_GATEWAYS.RAZORPAY;

const isRazorpayGranted = (websiteMasterData, companyMasterData) => {
    try {
        return websiteMasterData?.isPaymentGatewayFeatureOn === true
            && companyMasterData?.isPaymentGatewayFeatureOn === true
            && resolvePaymentGateway(websiteMasterData, companyMasterData) === GATEWAY;
    } catch (err) {
        throw err;
    }
};

// What the admin page may see - never a secret.
const toPublicAccount = (credentials) => {
    try {
        if (!credentials || credentials.status === 'D') return null;
        return {
            keyId: credentials.encryptedClientKey ? common.decryptSecret(credentials.encryptedClientKey) : null,
            mode: credentials.mode || null,
            hasKeySecret: !!credentials.encryptedServerKey,
            hasWebhookSecret: !!credentials.encryptedWebhookSecret,
            isActive: credentials.isActive === true,
            verifiedAt: credentials.verifiedAt || null
        };
    } catch (err) {
        throw err;
    }
};

// The webhook URL the vendor pastes into their Razorpay Dashboard.
const webhookUrlFor = (vendorDomain) => {
    try {
        return vendorDomain ? `https://${vendorDomain}/api/payments/callback/${GATEWAY}` : null;
    } catch (err) {
        throw err;
    }
};

const fetchRazorpayAccount = async (vendorId, vendorDomain, websiteMasterData, companyMasterData) => {
    try {
        if (!isRazorpayGranted(websiteMasterData, companyMasterData)) {
            return common.returnResult(true, 200, 'Razorpay is not available for your store.', { isAvailable: false, account: null, webhookUrl: null });
        }
        const credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway: GATEWAY }).lean();
        return common.returnResult(true, 200, 'Razorpay account fetched successfully', {
            isAvailable: true,
            account: toPublicAccount(credentials),
            webhookUrl: webhookUrlFor(vendorDomain)
        });
    } catch (err) {
        throw err;
    }
};

// data: { keyId, keySecret?, webhookSecret? } - validated. keySecret /
// webhookSecret may be left out to keep the saved ones (a changed key id
// still needs its secret).
const saveRazorpayAccount = async (vendorId, userId, vendorDomain, data, websiteMasterData, companyMasterData) => {
    try {
        if (!isRazorpayGranted(websiteMasterData, companyMasterData)) {
            return common.returnResult(false, 403, 'Razorpay is not available for your store.');
        }

        // Test keys take fake payments - on the live server they would mark
        // real orders paid.
        if (razorpayProvider.modeOfKeyId(data.keyId) === 'test' && !areTestPaymentsAllowed()) {
            logger.logInfo(0, 1, 'Vendor tried to save Razorpay TEST keys on the live server', { vendorId });
            return common.returnResult(false, 400, 'Test keys (rzp_test_...) can\'t be used on the live store. Use your Live Key ID and Key Secret (rzp_live_...) from Razorpay Dashboard > Account & Settings > API Keys in Live mode.');
        }

        let credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway: GATEWAY });
        const isLive = credentials && credentials.status !== 'D';
        const savedKeyId = isLive && credentials.encryptedClientKey ? common.decryptSecret(credentials.encryptedClientKey) : null;
        const isSameKeyId = savedKeyId === data.keyId;

        const keySecret = data.keySecret
            || (isLive && isSameKeyId && credentials.encryptedServerKey ? common.decryptSecret(credentials.encryptedServerKey) : null);
        if (!keySecret) {
            return common.returnResult(false, 400, isSameKeyId || !savedKeyId
                ? 'Please enter the Key Secret.'
                : 'You changed the Key ID - please enter its Key Secret too.');
        }

        const webhookSecret = data.webhookSecret
            || (isLive && credentials.encryptedWebhookSecret ? common.decryptSecret(credentials.encryptedWebhookSecret) : null);
        if (!webhookSecret) {
            return common.returnResult(false, 400, 'Please enter the webhook secret (the one you typed when adding the webhook in your Razorpay Dashboard).');
        }

        const test = await razorpayProvider.testCredentials({ credentials: { clientKey: data.keyId, serverKey: keySecret } });
        if (!test.isSuccess) {
            logger.logInfo(0, 1, 'Vendor Razorpay keys were not accepted by Razorpay', { vendorId, isAuthError: test.isAuthError === true });
            return common.returnResult(false, 400, test.message);
        }

        if (!credentials) {
            credentials = new VendorPaymentGatewayCredentials({ vendorId, gateway: GATEWAY, createdBy: userId });
        }
        credentials.encryptedClientKey = common.encryptSecret(data.keyId);
        credentials.encryptedServerKey = common.encryptSecret(keySecret);
        credentials.encryptedWebhookSecret = common.encryptSecret(webhookSecret);
        credentials.mode = razorpayProvider.modeOfKeyId(data.keyId);
        credentials.profileId = null;
        credentials.baseUrl = null;
        credentials.verifiedAt = new Date();
        // Self-service gateway: live as soon as Razorpay accepted the keys.
        credentials.isActive = true;
        credentials.status = 'A';
        credentials.deletedBy = undefined;
        credentials.activeMarkedBy = userId;
        credentials.activeMarkedDate = new Date();
        credentials.updatedBy = userId;
        await credentials.save();

        logger.logInfo(1, 0, 'Vendor Razorpay account saved', { vendorId, mode: credentials.mode });
        return common.returnResult(true, 200, 'Razorpay account saved - Razorpay accepted your keys. Online payments are live.', {
            isAvailable: true,
            account: toPublicAccount(credentials),
            webhookUrl: webhookUrlFor(vendorDomain)
        });
    } catch (err) {
        throw err;
    }
};

// Turns online payment off for the store until keys are added again. Paid
// orders stay refundable only while keys are saved, so the page warns first.
const removeRazorpayAccount = async (vendorId, userId, vendorDomain, websiteMasterData, companyMasterData) => {
    try {
        if (!isRazorpayGranted(websiteMasterData, companyMasterData)) {
            return common.returnResult(false, 403, 'Razorpay is not available for your store.');
        }
        const credentials = await VendorPaymentGatewayCredentials.findOne({ vendorId, gateway: GATEWAY, status: { $ne: 'D' } });
        if (!credentials) {
            return common.returnResult(false, 404, 'No Razorpay account is saved.');
        }

        credentials.status = 'D';
        credentials.isActive = false;
        credentials.deletedBy = userId;
        credentials.inActiveMarkedBy = userId;
        credentials.inactiveMarkedDate = new Date();
        credentials.updatedBy = userId;
        await credentials.save();

        logger.logInfo(1, 0, 'Vendor Razorpay account removed', { vendorId });
        return common.returnResult(true, 200, 'Razorpay account removed. Customers can no longer pay online until you add it again.', {
            isAvailable: true,
            account: null,
            webhookUrl: webhookUrlFor(vendorDomain)
        });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    isRazorpayGranted,
    fetchRazorpayAccount,
    saveRazorpayAccount,
    removeRazorpayAccount
};
