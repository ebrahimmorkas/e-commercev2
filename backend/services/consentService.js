const crypto = require('crypto');
const User = require('../models/User');
const ConsentRecord = require('../models/ConsentRecord');
const common = require('../utils/common');
const { CONSENT_TYPES, MARKETING_CHANNELS, CONSENT_ACTIONS, CONSENT_SOURCES } = require('../constants/consentConstants');

/**
 * Consent records (see models/ConsentRecord.js). Terms acceptance, the Privacy
 * Policy notice and each marketing channel are recorded as separate rows - one
 * blanket "agree" never stands in for the others.
 */

// The policy text is vendor-edited HTML, so there is no manual version number to
// keep in step: the version IS a fingerprint of the text. Editing the policy
// changes it, and a record always says exactly which wording the customer saw.
const computePolicyVersion = (html) => {
    const text = typeof html === 'string' ? html.trim() : '';
    if (!text) return 'unpublished';
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
};

const getPolicyVersions = (settings) => ({
    terms: computePolicyVersion(settings?.termsAndConditions),
    privacy: computePolicyVersion(settings?.privacyPolicy)
});

const buildRow = ({ vendorId, userId, consentType, action, policyVersion = null, source, ctx }) => ({
    vendorId,
    userId,
    consentType,
    action,
    policyVersion,
    source,
    ipAddress: ctx?.ip || null,
    userAgent: ctx?.userAgent ? String(ctx.userAgent).slice(0, 300) : null
});

// Rows for a new account: Terms + Privacy notice (both required to register) and
// one GRANTED row per marketing channel the customer ticked.
const recordRegistrationConsents = async ({ vendorId, userId, settings, marketing = {}, ctx }) => {
    try {
        const versions = getPolicyVersions(settings);
        const base = { vendorId, userId, action: CONSENT_ACTIONS.GRANTED, source: CONSENT_SOURCES.REGISTRATION, ctx };
        const rows = [
            buildRow({ ...base, consentType: CONSENT_TYPES.TERMS, policyVersion: versions.terms }),
            buildRow({ ...base, consentType: CONSENT_TYPES.PRIVACY, policyVersion: versions.privacy })
        ];
        Object.entries(MARKETING_CHANNELS).forEach(([channel, consentType]) => {
            if (marketing[channel] === true) rows.push(buildRow({ ...base, consentType }));
        });
        await ConsentRecord.insertMany(rows);
    } catch (err) {
        throw err;
    }
};

const emptyMarketing = () => ({ email: false, sms: false, whatsapp: false });

// The customer's current consent state + what the store's policies say now.
const getMyConsents = async (vendorId, userId, settings) => {
    try {
        const user = await User.findOne({ _id: userId, vendorId }).select('marketingConsent').lean();
        if (!user) return common.returnResult(false, 404, 'User not found');

        const latest = await ConsentRecord.aggregate([
            { $match: { vendorId, userId } },
            { $sort: { createdAt: -1, _id: -1 } },
            { $group: { _id: '$consentType', action: { $first: '$action' }, policyVersion: { $first: '$policyVersion' }, at: { $first: '$createdAt' } } }
        ]);
        const byType = Object.fromEntries(latest.map((r) => [r._id, r]));
        const current = getPolicyVersions(settings);

        return common.returnResult(true, 200, 'Consent preferences fetched successfully', {
            marketing: { ...emptyMarketing(), ...(user.marketingConsent || {}) },
            terms: {
                acceptedVersion: byType.TERMS?.policyVersion || null,
                acceptedAt: byType.TERMS?.at || null,
                currentVersion: current.terms
            },
            privacy: {
                acknowledgedVersion: byType.PRIVACY?.policyVersion || null,
                acknowledgedAt: byType.PRIVACY?.at || null,
                currentVersion: current.privacy
            }
        });
    } catch (err) {
        throw err;
    }
};

// Grants or withdraws marketing consent per channel. Only channels whose value
// actually changes get a new ledger row (a repeated save writes nothing).
const updateMarketingConsent = async (vendorId, userId, changes, ctx) => {
    try {
        const user = await User.findOne({ _id: userId, vendorId, status: { $ne: 'D' } }).select('marketingConsent');
        if (!user) return common.returnResult(false, 404, 'User not found');

        const current = { ...emptyMarketing(), ...(user.marketingConsent?.toObject?.() || user.marketingConsent || {}) };
        const rows = [];
        const next = { ...current };
        Object.entries(MARKETING_CHANNELS).forEach(([channel, consentType]) => {
            if (typeof changes[channel] !== 'boolean' || changes[channel] === current[channel]) return;
            next[channel] = changes[channel];
            rows.push(buildRow({
                vendorId, userId, consentType,
                action: changes[channel] ? CONSENT_ACTIONS.GRANTED : CONSENT_ACTIONS.WITHDRAWN,
                source: CONSENT_SOURCES.ACCOUNT_SETTINGS, ctx
            }));
        });

        if (rows.length > 0) {
            // Ledger first: if the snapshot write fails the history still shows the customer's choice.
            await ConsentRecord.insertMany(rows);
            await User.updateOne({ _id: userId, vendorId }, { $set: { marketingConsent: next } });
        }
        return common.returnResult(true, 200, rows.length ? 'Preferences saved' : 'No changes to save', { marketing: next });
    } catch (err) {
        throw err;
    }
};

// The customer's own full history, newest first.
const getMyConsentHistory = async (vendorId, userId) => {
    try {
        const records = await ConsentRecord.find({ vendorId, userId })
            .sort({ createdAt: -1, _id: -1 })
            .limit(200)
            .select('consentType action policyVersion source createdAt')
            .lean();
        return common.returnResult(true, 200, 'Consent history fetched successfully', { records });
    } catch (err) {
        throw err;
    }
};

module.exports = {
    computePolicyVersion,
    getPolicyVersions,
    recordRegistrationConsents,
    getMyConsents,
    updateMarketingConsent,
    getMyConsentHistory
};
