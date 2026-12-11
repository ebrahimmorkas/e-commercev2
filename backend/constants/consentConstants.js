/**
 * Consent types and record vocabulary. Each purpose is its own type on purpose:
 * accepting the Terms is not agreement to the Privacy Policy's processing notice,
 * and neither is agreement to marketing - and each marketing channel (email, SMS,
 * WhatsApp) is consented to, and withdrawn, separately.
 *
 * Marketing types map to the keys of User.marketingConsent.
 */
const CONSENT_TYPES = {
    TERMS: 'TERMS',
    PRIVACY: 'PRIVACY',
    MARKETING_EMAIL: 'MARKETING_EMAIL',
    MARKETING_SMS: 'MARKETING_SMS',
    MARKETING_WHATSAPP: 'MARKETING_WHATSAPP'
};

const MARKETING_CHANNELS = {
    email: CONSENT_TYPES.MARKETING_EMAIL,
    sms: CONSENT_TYPES.MARKETING_SMS,
    whatsapp: CONSENT_TYPES.MARKETING_WHATSAPP
};

const CONSENT_ACTIONS = { GRANTED: 'GRANTED', WITHDRAWN: 'WITHDRAWN' };
// EMAIL_UNSUBSCRIBE = the unsubscribe link in a marketing email (marketingEmailConsentService).
const CONSENT_SOURCES = { REGISTRATION: 'REGISTRATION', ACCOUNT_SETTINGS: 'ACCOUNT_SETTINGS', EMAIL_UNSUBSCRIBE: 'EMAIL_UNSUBSCRIBE' };

module.exports = { CONSENT_TYPES, MARKETING_CHANNELS, CONSENT_ACTIONS, CONSENT_SOURCES };
