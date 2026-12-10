const mongoose = require('mongoose');
const { CONSENT_TYPES, CONSENT_ACTIONS, CONSENT_SOURCES } = require('../constants/consentConstants');

/**
 * Append-only consent ledger: one row per grant or withdrawal. Rows are never
 * updated or deleted by the application (a withdrawal is a NEW row), so the full
 * history of what a customer agreed to, when, and under which policy text can be
 * produced on request. The current state is the latest row per (userId, consentType).
 *
 * policyVersion is a short fingerprint of the policy text shown at the time
 * (see consentService.computePolicyVersion) - null for marketing rows, which
 * are not tied to a policy document.
 */
const consentRecordSchema = new mongoose.Schema({
    vendorId: { type: mongoose.Types.ObjectId, required: true, index: true },
    userId: { type: mongoose.Types.ObjectId, ref: 'User', required: true },
    consentType: { type: String, enum: Object.values(CONSENT_TYPES), required: true },
    action: { type: String, enum: Object.values(CONSENT_ACTIONS), required: true },
    policyVersion: { type: String, default: null },
    source: { type: String, enum: Object.values(CONSENT_SOURCES), required: true },
    // Evidence of where the consent came from. Personal data itself - keep only as long as the consent record is kept.
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 300 }
}, { timestamps: { createdAt: true, updatedAt: false } });

consentRecordSchema.index({ userId: 1, consentType: 1, createdAt: -1 });

// Defence in depth: the ledger must stay append-only.
const blockMutation = function (next) {
    next(new Error('ConsentRecord is append-only and cannot be modified or deleted.'));
};
['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete', 'deleteOne', 'deleteMany', 'replaceOne'].forEach((op) => {
    consentRecordSchema.pre(op, blockMutation);
});

module.exports = mongoose.model('ConsentRecord', consentRecordSchema);
