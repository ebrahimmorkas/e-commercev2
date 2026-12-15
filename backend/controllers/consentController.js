const consentService = require('../services/consentService');
const { sendSuccess, sendError } = require('../utils/common');
const { logException } = require('../utils/logger');

const requestContext = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

const getMyConsents = async (req, res) => {
    try {
        const result = await consentService.getMyConsents(req.vendorId, req.user._id, req.companySettingsData);
        if (!result.isSuccess) return sendError(res, result.statusCode, result.message);
        return sendSuccess(res, result.statusCode, result.message, result.meta);
    } catch (err) {
        logException('Error while fetching consent preferences', err);
        return sendError(res, 500, 'Could not load your preferences. Please try again.');
    }
};

const updateMarketingConsent = async (req, res) => {
    try {
        const result = await consentService.updateMarketingConsent(req.vendorId, req.user._id, req.body, requestContext(req));
        if (!result.isSuccess) return sendError(res, result.statusCode, result.message);
        return sendSuccess(res, result.statusCode, result.message, result.meta);
    } catch (err) {
        logException('Error while updating marketing consent', err);
        return sendError(res, 500, 'Could not save your preferences. Please try again.');
    }
};

const unsubscribeEmail = async (req, res) => {
    try {
        const result = await consentService.unsubscribeEmailByToken(req.vendorId, req.body.token, requestContext(req));
        if (!result.isSuccess) return sendError(res, result.statusCode, result.message);
        return sendSuccess(res, result.statusCode, result.message);
    } catch (err) {
        logException('Error while unsubscribing from marketing emails', err);
        return sendError(res, 500, 'Could not unsubscribe you right now. Please try again.');
    }
};

const getMyConsentHistory = async (req, res) => {
    try {
        const result = await consentService.getMyConsentHistory(req.vendorId, req.user._id);
        if (!result.isSuccess) return sendError(res, result.statusCode, result.message);
        return sendSuccess(res, result.statusCode, result.message, result.meta);
    } catch (err) {
        logException('Error while fetching consent history', err);
        return sendError(res, 500, 'Could not load your history. Please try again.');
    }
};

module.exports = { getMyConsents, updateMarketingConsent, unsubscribeEmail, getMyConsentHistory };
