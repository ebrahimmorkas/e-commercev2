/**
 * Tax registration number rules per country (ISO alpha-2 code of the vendor's
 * store country): UAE -> TRN, India -> GSTIN, anything else -> a generic Tax ID.
 * Used by Company Settings > Invoice (the seller's own number) and the
 * storefront signup "I am tax registered" field (a business customer's number).
 *
 * KEEP IN SYNC with backend/constants/taxIdConstants.js - the backend checks
 * the same rules on save, this copy only gives instant feedback.
 */
const TAX_ID_PROFILES = {
  AE: {
    label: 'TRN',
    fullLabel: 'Tax Registration Number (TRN)',
    placeholder: '15 digits',
    pattern: /^\d{15}$/,
    maxLength: 15,
    // Digits only - anything else typed is dropped as you type.
    sanitize: (value) => value.replace(/\D/g, ''),
    inputMode: 'numeric',
    invalidMessage: 'TRN must be exactly 15 digits.',
    notRegisteredText: 'tax registered',
  },
  IN: {
    label: 'GSTIN',
    fullLabel: 'GST Number (GSTIN)',
    placeholder: 'e.g. 27AAPFU0939F1ZV',
    // 2-digit state code, 10-char PAN, entity number, "Z", check character.
    pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    maxLength: 15,
    sanitize: (value) => value.replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
    inputMode: 'text',
    invalidMessage: 'Enter a valid 15-character GSTIN, e.g. 27AAPFU0939F1ZV.',
    notRegisteredText: 'GST registered',
  },
};

const DEFAULT_TAX_ID_PROFILE = {
  label: 'Tax ID',
  fullLabel: 'Tax Registration Number',
  placeholder: 'Your tax registration number',
  pattern: /^[A-Z0-9-]{5,20}$/,
  maxLength: 20,
  sanitize: (value) => value.replace(/[^A-Za-z0-9-]/g, '').toUpperCase(),
  inputMode: 'text',
  invalidMessage: 'Tax ID must be 5 to 20 letters or numbers.',
  notRegisteredText: 'tax registered',
};

export const getTaxIdProfile = (isoCode) => TAX_ID_PROFILES[String(isoCode || '').toUpperCase()] || DEFAULT_TAX_ID_PROFILE;

/** '' when the (non-empty) value fits the profile, otherwise the message to show. */
export const taxIdError = (value, profile) => {
  const text = String(value || '').trim();
  if (!text) return '';
  return profile.pattern.test(text) ? '' : profile.invalidMessage;
};

export default getTaxIdProfile;
