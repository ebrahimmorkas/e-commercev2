const CountryMaster = require('../models/CountryMaster');
const { getTaxIdProfile, normalizeTaxId, DEFAULT_TAX_ID_PROFILE } = require('../constants/taxIdConstants');

/**
 * Tax registration number rules for a store country (see constants/taxIdConstants.js):
 * UAE -> TRN, India -> GSTIN, anything else -> a generic Tax ID.
 */

// The ISO alpha-2 code of a country id, or null (no country / not found).
const fetchCountryIsoCode = async (countryId) => {
    try {
        if (!countryId) return null;
        const country = await CountryMaster.findById(countryId).select('short_country_name').lean();
        return country?.short_country_name || null;
    } catch (err) {
        throw err;
    }
};

// { isoCode, profile } for a store country id.
const fetchTaxIdProfileForCountry = async (countryId) => {
    try {
        const isoCode = await fetchCountryIsoCode(countryId);
        return { isoCode, profile: isoCode ? getTaxIdProfile(isoCode) : DEFAULT_TAX_ID_PROFILE };
    } catch (err) {
        throw err;
    }
};

// Checks one number against the profile. Returns { isValid, value (normalized), message }.
const checkTaxId = (rawValue, profile) => {
    const value = normalizeTaxId(rawValue, profile);
    if (!value) return { isValid: true, value: '', message: null };
    return profile.pattern.test(value)
        ? { isValid: true, value, message: null }
        : { isValid: false, value, message: profile.invalidMessage };
};

module.exports = { fetchCountryIsoCode, fetchTaxIdProfileForCountry, checkTaxId };
