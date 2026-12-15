const CompanyMaster = require('../models/CompanyMaster');
const WebsiteMaster = require('../models/WebsiteMaster');
const CompanySettings = require('../models/CompanySettings');
const paymentService = require('./paymentService');
const orderService = require('./orderService');
const redisService = require('./redisService');
const redisKeys = require('../utils/redisKeys');
const {
    PAYMENT_MAINTENANCE_INTERVAL_MS,
    MIN_UNPAID_ORDER_EXPIRY_MINUTES
} = require('../constants/paymentGatewayConstants');
const logger = require('../utils/logger');

/*
|--------------------------------------------------------------------------
| BACKGROUND PAYMENT UPKEEP
|--------------------------------------------------------------------------
| Started at boot from server.js, every 5 minutes:
|   1. asks the gateway about payment pages still open here - records a
|      payment whose webhook never arrived and whose customer never came back;
|   2. cancels unpaid online orders (stock goes back), only when
|      UNPAID_ONLINE_ORDER_EXPIRY_MINUTES is set.
*/

// 0 = never cancel unpaid orders.
const unpaidOrderExpiryMinutes = () => {
    try {
        const minutes = Number(process.env.UNPAID_ONLINE_ORDER_EXPIRY_MINUTES || 0);
        return Number.isFinite(minutes) && minutes > 0 ? Math.max(minutes, MIN_UNPAID_ORDER_EXPIRY_MINUTES) : 0;
    } catch (err) {
        throw err;
    }
};

const loadVendorMasters = async (vendorId) => {
    try {
        const [companyMasterData, websiteMasterData, companySettingsData] = await Promise.all([
            CompanyMaster.findOne({ vendorId }).lean(),
            WebsiteMaster.findOne({}).lean(),
            CompanySettings.findOne({ vendorId }).lean()
        ]);
        return { companyMasterData: companyMasterData || {}, websiteMasterData: websiteMasterData || {}, companySettingsData: companySettingsData || {} };
    } catch (err) {
        throw err;
    }
};

const runPaymentMaintenance = async () => {
    try {
        await paymentService.reconcileOpenPayments();
        const expiryMinutes = unpaidOrderExpiryMinutes();
        if (expiryMinutes) {
            await orderService.cancelUnpaidOnlineOrders(expiryMinutes, loadVendorMasters);
        }
    } catch (err) {
        logger.logWarning('Exception in paymentMaintenanceService.runPaymentMaintenance', { error: err });
    }
};

let intervalHandle = null;

const runLocked = async () => {
    try {
        const lockSeconds = Math.floor(PAYMENT_MAINTENANCE_INTERVAL_MS / 1000) - 10;
        const acquired = await redisService.acquireLock(redisKeys.paymentMaintenanceLock(), lockSeconds);
        if (!acquired) return;
        await runPaymentMaintenance();
    } catch (err) {
        logger.logWarning('Exception in paymentMaintenanceService.runLocked', { error: err });
    }
};

const startPaymentMaintenance = () => {
    try {
        if (intervalHandle) return;
        intervalHandle = setInterval(runLocked, PAYMENT_MAINTENANCE_INTERVAL_MS);
        logger.logInfo(1, 0, 'Payment maintenance started', { intervalMs: PAYMENT_MAINTENANCE_INTERVAL_MS, unpaidOrderExpiryMinutes: unpaidOrderExpiryMinutes() });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    runPaymentMaintenance,
    startPaymentMaintenance
};
