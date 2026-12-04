/**
 * Tax registration number rules per country, picked by the vendor's store
 * country (CompanySettings.storeCountryId -> CountryMaster.short_country_name,
 * the ISO 3166 alpha-2 code). The same number is the seller's own (Company
 * Settings > Invoice) and a business customer's (signup "I am tax registered"),
 * and its label is what the invoice PDF prints.
 *
 * KEEP IN SYNC with frontend/src/utils/taxId.js (same codes, labels, patterns).
 * To support another country, add an entry to both.
 */
const TAX_ID_PROFILES = {
    AE: {
        label: 'TRN',
        fullLabel: 'Tax Registration Number (TRN)',
        pattern: /^\d{15}$/,
        uppercase: false,
        invalidMessage: 'TRN must be exactly 15 digits.',
    },
    IN: {
        label: 'GSTIN',
        fullLabel: 'GST Number (GSTIN)',
        // 2-digit state code, 10-char PAN, entity number, "Z", check character.
        pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
        uppercase: true,
        invalidMessage: 'Enter a valid 15-character GSTIN, e.g. 27AAPFU0939F1ZV.',
    },
};

// Any other country, or no store country chosen yet.
const DEFAULT_TAX_ID_PROFILE = {
    label: 'Tax ID',
    fullLabel: 'Tax Registration Number',
    pattern: /^[A-Z0-9-]{5,20}$/,
    uppercase: true,
    invalidMessage: 'Tax ID must be 5 to 20 letters or numbers.',
};

const getTaxIdProfile = (isoCode) => TAX_ID_PROFILES[String(isoCode || '').toUpperCase()] || DEFAULT_TAX_ID_PROFILE;

// Trims (and upper-cases where the format is letters + digits) before checking.
const normalizeTaxId = (value, profile) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return profile.uppercase ? text.toUpperCase() : text;
};

module.exports = { TAX_ID_PROFILES, DEFAULT_TAX_ID_PROFILE, getTaxIdProfile, normalizeTaxId };
