const authService = require('../services/authService');
const taxIdService = require('../services/taxIdService');
const { sendSuccess, sendError, checkFeatureOnOrOff, encodeId, tryDecodeId } = require('../utils/common');
const { logInfo, logException, logWarning } = require('../utils/logger');
const { accessTokenCookieOptions, refreshTokenCookieOptions, guestCartCookieOptions, knownUserIdCookieOptions, locationCookieOptions } = require('../utils/cookieOptions');

const LOCATION_COOKIES = { countryId: 'Country', stateId: 'State', cityId: 'City' };

// Shoppers only: the account's own country/state/city ids become the
// Country/State/City cookies every location-aware feature reads (currency,
// tax, shipping, location exclusions). A pre-migration account with a typed
// name has no ids, so its cookies are cleared instead of holding junk.
const setLocationCookies = (res, user, location) => {
    try {
        if (user?.role !== 'user') return;
        Object.entries(LOCATION_COOKIES).forEach(([key, cookieName]) => {
            if (location?.[key]) {
                res.cookie(cookieName, location[key], locationCookieOptions);
            } else {
                res.clearCookie(cookieName, locationCookieOptions);
            }
        });
    } catch (err) {
        // Never fails the login/refresh it's part of.
        logWarning('authController: setLocationCookies - Exception while setting location cookies', err);
    }
};

const clearLocationCookies = (res) => {
    try {
        Object.values(LOCATION_COOKIES).forEach((cookieName) => res.clearCookie(cookieName, locationCookieOptions));
    } catch (err) {
        logWarning('authController: clearLocationCookies - Exception while clearing location cookies', err);
    }
};

// authService's register/login/refresh all return the same minimal
// { _id, name, username, email, [role] } shape - only _id needs encoding.
// Returns a NEW object rather than mutating the input, since login() still
// needs the original raw user._id for the knownUserId cookie/logging below.
const formatAuthUserForResponse = (user) => {
    if (!user) return user;
    return { ...user, _id: user._id ? encodeId(user._id) : user._id };
};

const getDeviceMeta = (req) => ({
    userAgent: req.headers['user-agent'] || 'unknown',
    ip: req.ip || req.connection?.remoteAddress || 'unknown'
});

// The business customer's tax number follows the vendor's store country
// (UAE TRN, India GSTIN, otherwise a generic Tax ID) - see constants/taxIdConstants.js.
const fetchVendorTaxIdProfile = (req) => taxIdService.fetchTaxIdProfileForCountry(req.companySettingsData?.storeCountryId);
const BUSINESS_FULL_NAME_MAX_LENGTH = 100;

// Three gates, all must be on: the global WebsiteMaster flag, the vendor's
// CompanyMaster entitlement (both via checkFeatureOnOrOff, like every other
// feature), and the vendor's own opt-in in Company Settings. A vendor with no
// settings document yet has the feature off, same as an explicit false.
const isTaxRegistrationEnabled = async (req) => {
    const masterCheck = await checkFeatureOnOrOff(
        req.vendorId, req.websiteMasterData, req.companyMasterData,
        'isTaxRegistrationFeatureOn', 'isTaxRegistrationFeatureOn'
    );
    return masterCheck.isSuccess && req.companySettingsData?.isTaxRegistrationOnSignupEnabled === true;
};

// The vendor's own "Make City Optional" choice (Company Settings > General).
// A vendor with no settings document yet keeps city required.
const isCityOptional = (req) => {
    try {
        return req.companySettingsData?.isCityOptional === true;
    } catch (err) {
        // Never fails the request it's part of - city just stays required.
        logWarning('authController: isCityOptional - Exception while reading the city setting', err);
        return false;
    }
};

// WhatsApp number is compulsory on signup unless the vendor's CompanyMaster
// switches it to optional (a missing field on an older cached doc = compulsory).
const isWhatsappOptional = (req) => req.companyMasterData?.isWhatsappNumberOptionalOnSignup === true;

// Public - the storefront register form asks this to decide whether to show the
// "I am tax registered" checkbox and whether City and WhatsApp number are mandatory. Only these
// booleans are exposed, never the rest of the vendor's settings.
const getRegistrationConfig = async (req, res) => {
    try {
        const taxRegistrationEnabled = await isTaxRegistrationEnabled(req);
        // Which tax number format the signup form asks for (ISO country code; the
        // storefront maps it to a label and check, see frontend/src/utils/taxId.js).
        const taxIdCountryCode = taxRegistrationEnabled ? (await fetchVendorTaxIdProfile(req)).isoCode : null;
        return sendSuccess(res, 200, 'Registration config fetched successfully', {
            taxRegistrationEnabled,
            taxIdCountryCode,
            cityOptional: isCityOptional(req),
            whatsappOptional: isWhatsappOptional(req)
        });
    } catch (err) {
        logException('Error while fetching registration config', err);
    }
};

const register = async (req, res) => {
    try {
        const vendorId = req.vendorId;
        if(!vendorId) {
            return sendError(res, 400, `Vendor Identification failed`);
        }
        const { name, username, email, phone_no, whatsapp_no, password, country, state, city, isTaxRegistered, businessFullName, trn, marketingConsent } = req.body;

        const cityOptional = isCityOptional(req);
        if (!name || !username || !email || !phone_no || !password || !country || !state || (!city && !cityOptional)) {
            logInfo(0, 1, 'Register failed - missing required fields', { username, email });
            return sendError(res, 400, `name, username, email, phone_no, password, country${cityOptional ? ' and state' : ', state and city'} are required`);
        }
        if (!whatsapp_no && !isWhatsappOptional(req)) {
            logInfo(0, 1, 'Register failed - missing WhatsApp number', { username, email });
            return sendError(res, 400, 'WhatsApp number is required');
        }
        if (city !== undefined && city !== null && typeof city !== 'string') {
            return sendError(res, 400, 'Please select a valid city.');
        }

        // Tax registration details: only honoured when the vendor has the feature on
        // AND the customer ticked the box. Otherwise they're dropped, so a stale or
        // hand-crafted business name / TRN can never be stored against an untick.
        let taxDetails = { isTaxRegistered: false };
        if (isTaxRegistered === true && await isTaxRegistrationEnabled(req)) {
            const cleanBusinessName = typeof businessFullName === 'string' ? businessFullName.trim() : '';
            const { profile: taxIdProfile } = await fetchVendorTaxIdProfile(req);
            const taxIdCheck = taxIdService.checkTaxId(trn, taxIdProfile);
            const cleanTrn = taxIdCheck.value;
            if (!cleanBusinessName || !cleanTrn) {
                logInfo(0, 1, 'Register failed - tax registered without business name/tax number', { username, email });
                return sendError(res, 400, `Business full name and ${taxIdProfile.label} are required when registering as tax registered`);
            }
            if (cleanBusinessName.length > BUSINESS_FULL_NAME_MAX_LENGTH) {
                return sendError(res, 400, `Business full name cannot exceed ${BUSINESS_FULL_NAME_MAX_LENGTH} characters`);
            }
            if (!taxIdCheck.isValid) {
                return sendError(res, 400, taxIdCheck.message);
            }
            taxDetails = { isTaxRegistered: true, businessFullName: cleanBusinessName, trn: cleanTrn };
        }

        const companyMasterData = req.companyMasterData;
        const { numberOfUsersAllowed } = companyMasterData;
        const countResult = await authService.getUserCount(vendorId);
        if (!countResult.isSuccess) {
            return sendError(res, countResult.statusCode, countResult.message);
        }
        // null/undefined = no limit (a bare `count >= null` would block every signup).
        if (numberOfUsersAllowed !== null && numberOfUsersAllowed !== undefined && countResult.meta.count >= numberOfUsersAllowed) {
            return sendError(res, 403, 'You have exceeded the number of users allowed');
        }

        // Country/State/City come from the signup dropdowns as encoded ids.
        const newUser = await authService.registerUser({
            vendorId,
            name,
            username,
            email,
            phone_no,
            whatsapp_no,
            password,
            country: tryDecodeId(country),
            state: tryDecodeId(state),
            // A city that fails to decode stays a (rejected) value rather than
            // quietly becoming "no city" when the city is optional.
            city: city ? (tryDecodeId(city) || city) : undefined,
            ...taxDetails,
            marketingConsent,
            consentContext: { ip: req.ip, userAgent: req.get('user-agent'), settings: req.companySettingsData }
        }, companyMasterData, cityOptional);

        if(!newUser.isSuccess) {
            logInfo(0, 1, newUser.message);
            return sendError(res, newUser.statusCode, newUser.message);
        }

        logInfo(1, 0, newUser.message, { userId: newUser.meta.user._id });
        return sendSuccess(res, newUser.statusCode, newUser.message, formatAuthUserForResponse(newUser.meta.user));
    } catch (err) {
        logException('Error while registering user', err);
        return sendError(res, 500, 'Could not create your account. Please try again.');
    }
};

const login = async (req, res) => {
    try {
        const vendorId = req.vendorId;
        if (!vendorId) {
            // Vendor detection fails
            return sendError(res, 400, 'nvalid credentials');
        }
        const { identifier, password } = req.body;

        if (!identifier || !password) {
            logInfo(0, 1, 'Login failed - missing credentials', { identifier });
            return sendError(res, 400, 'identifier and password are required');
        }

                const deviceMeta = getDeviceMeta(req);
        const guestCartId = req.cookies?.guestCartId || null;
        const locationContext = {
            countryId: req.cookies?.Country || null,
            stateId: req.cookies?.State || null,
            cityId: req.cookies?.City || null,
            zipCode: req.cookies?.zip_code || null,
            // Country for prices when the account has none: browsing, else IP country.
            pricingCountryId: req.cookies?.Country || req.ipCountryId || null
        };

        const loginUser = await authService.loginUser(
            { identifier, password },
            deviceMeta,
            vendorId,
            guestCartId,
            locationContext,
            req.companyMasterData,
            req.websiteMasterData,
            req.companySettingsData
        );

        if(!loginUser.isSuccess) {
            logInfo(0, 1, loginUser.message);
            return sendError(res, 400, loginUser.message);
        }

        const { accessToken, user } = loginUser.meta;

                res.cookie('refreshToken', loginUser.meta.refreshToken, refreshTokenCookieOptions);

        // Shoppers only - re-set on every login (never just once) so it
        // stays valid indefinitely and always points at the current account,
        // even across password changes/relogins. Admins never get this
        // cookie - it exists only to tag a later not-logged-in visit as
        // "possibly this known customer" for the abandoned-cart admin view.
        if (user.role === 'user') {
            res.cookie('knownUserId', user._id.toString(), knownUserIdCookieOptions);
        }
        setLocationCookies(res, user, loginUser.meta.location);

        if (guestCartId && loginUser.meta.cartMerged) {
            res.clearCookie('guestCartId', guestCartCookieOptions);
        }

        logInfo(1, 0, 'User logged in successfully', { userId: user._id });
        return sendSuccess(res, loginUser.statusCode, loginUser.message, { user: formatAuthUserForResponse(user), accessToken });
    } catch (err) {
        logException('Error while logging in user', err);
    }
};

const refreshToken = async (req, res) => {
    try {
        const incomingRefreshToken = req.cookies?.refreshToken;
        const deviceMeta = getDeviceMeta(req);

        const result = await authService.refreshAccessToken(incomingRefreshToken, deviceMeta);

        if(!result.isSuccess) {
            logInfo(0, 1, result.message);
            return sendError(res, result.statusCode, result.message);
        }

        const { accessToken, refreshToken: newRefreshToken, user } = result.meta;

        // newRefreshToken is null when this request didn't rotate (it lost a race against
        // another refresh with the same cookie) - the browser's cookie must then be left
        // alone, since the winning response is the one that carries the valid replacement.
        if (newRefreshToken) {
            res.cookie('refreshToken', newRefreshToken, refreshTokenCookieOptions);
        }
        // Keeps the location cookies in step with the account (e.g. after an admin edit).
        setLocationCookies(res, user, result.meta.location);

        logInfo(1, 0, result.message, {});
        return sendSuccess(res, result.statusCode, result.message, { accessToken, user: formatAuthUserForResponse(user) });
    } catch (err) {
        res.clearCookie('refreshToken', refreshTokenCookieOptions);
        logException('Error while refreshing access token', err);
    }
};

const logout = async (req, res) => {
    try {
const incomingRefreshToken = req.cookies?.refreshToken;
        const result = await authService.logoutUser(incomingRefreshToken);

        res.clearCookie('refreshToken', refreshTokenCookieOptions);
        clearLocationCookies(res);

        if (!result.isSuccess) {
            logInfo(0, 1, result.message);
            return sendError(res, result.statusCode, result.message);
        }

        logInfo(1, 0, result.message, {});
        return sendSuccess(res, result.statusCode, result.message);
    } catch (err) {
        logException('Error while logging out user', err);
    }
};

const logoutAll = async (req, res) => {
    try {
        const incomingRefreshToken = req.cookies?.refreshToken;
        const result = await authService.logoutAllDevices(incomingRefreshToken);

        res.clearCookie('refreshToken', refreshTokenCookieOptions);
        clearLocationCookies(res);

        if (!result.isSuccess) {
            logInfo(0, 1, result.message);
            return sendError(res, result.statusCode, result.message);
        }

        logInfo(1, 0, result.message, {});
        return sendSuccess(res, result.statusCode, result.message);
    } catch (err) {
        logException('Error while logging out from all devices', err);
    }
};

module.exports = {
    register,
    getRegistrationConfig,
    login,
    refreshToken,
    logout,
    logoutAll
};