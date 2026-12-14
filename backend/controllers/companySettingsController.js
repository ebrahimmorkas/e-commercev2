const mongoose = require('mongoose');
const companySettingsService = require('../services/companySettingsService');
const bankFieldTemplateService = require('../services/bankFieldTemplateService');
const blogService = require('../services/blogService');
const razorpayAccountService = require('../services/razorpayAccountService');
const logger = require('../utils/logger.js');
const common = require('../utils/common.js');

// companyLogo/paymentScanner/partnerCertificate each hold { url, imageAssetId }.
const encodeNestedImage = (field) => {
    if (!field) return field;
    return { ...field, imageAssetId: field.imageAssetId ? common.encodeId(field.imageAssetId) : field.imageAssetId };
};

// emailAttachments / emailImages entries - their own _id (used to remove
// them) and the stored asset's id are encoded like every other id.
const encodeEmailContentEntry = (entry, assetField) => ({
    ...entry,
    _id: entry._id ? common.encodeId(entry._id) : entry._id,
    [assetField]: entry[assetField] ? common.encodeId(entry[assetField]) : entry[assetField],
});

const formatEmailContentLists = (lists) => ({
    emailAttachments: (lists.emailAttachments || []).map((entry) => encodeEmailContentEntry(entry, 'fileAssetId')),
    emailImages: (lists.emailImages || []).map((entry) => encodeEmailContentEntry(entry, 'imageAssetId')),
});

// createdBy/updatedBy here are non-standard: { userID, vendorID } (capital
// ID), not the app-wide audit boilerplate.
const encodeAuditSubfield = (field) => {
    if (!field) return field;
    return {
        ...field,
        userID: field.userID ? common.encodeId(field.userID) : field.userID,
        vendorID: field.vendorID ? common.encodeId(field.vendorID) : field.vendorID,
    };
};

// Admin view of the catalogue list - ids encoded, never the storage details.
const formatCatalogues = (catalogues) => (catalogues || []).map((entry) => ({
    _id: common.encodeId(entry._id),
    name: entry.name,
    originalName: entry.originalName,
    size: entry.size,
    uploadedAt: entry.uploadedAt,
}));

// An encoded catalogue id from the URL -> ObjectId string, or null when it
// isn't one of ours (bad base64, wrong key, not an ObjectId).
const decodeCatalogueId = (encodedId) => {
    try {
        const id = common.decodeId(encodedId);
        return mongoose.Types.ObjectId.isValid(id) ? id : null;
    } catch {
        return null;
    }
};

// Converts a CompanySettings mongoose doc into a response-safe object with
// every ObjectId field encoded via common.encodeId.
const formatCompanySettingsForResponse = (doc) => {
    if (!doc) return doc;
    const settings = doc.toObject ? doc.toObject() : doc;

    return {
        ...settings,
        _id: settings._id ? common.encodeId(settings._id) : settings._id,
        vendorId: settings.vendorId ? common.encodeId(settings.vendorId) : settings.vendorId,
        currencyId: settings.currencyId ? common.encodeId(settings.currencyId) : settings.currencyId,
        storeCountryId: settings.storeCountryId ? common.encodeId(settings.storeCountryId) : settings.storeCountryId,
        storeStateId: settings.storeStateId ? common.encodeId(settings.storeStateId) : settings.storeStateId,
        storeCityId: settings.storeCityId ? common.encodeId(settings.storeCityId) : settings.storeCityId,
        companyLogo: encodeNestedImage(settings.companyLogo),
        paymentScanner: encodeNestedImage(settings.paymentScanner),
        partnerCertificate: encodeNestedImage(settings.partnerCertificate),
        catalogues: formatCatalogues(settings.catalogues),
        // Pre-list single catalogue (see scripts/migrateCatalogueToList.js) - never sent.
        catalogue: undefined,
        createdBy: encodeAuditSubfield(settings.createdBy),
        updatedBy: encodeAuditSubfield(settings.updatedBy),
        emailTemplateAssignments: (settings.emailTemplateAssignments || []).map((entry) => ({
            ...entry,
            templateId: entry.templateId ? common.encodeId(entry.templateId) : entry.templateId,
        })),
        // [{ countryId (encoded like storeCountryId), values: { <fieldKey>: value } }]
        bankDetails: (settings.bankDetails || []).map((entry) => ({
            countryId: entry.countryId ? common.encodeId(entry.countryId) : entry.countryId,
            values: Object.fromEntries((entry.values || []).map((item) => [item.key, item.value])),
        })),
        ...formatEmailContentLists(settings),
    };
};

// Every settings response also says what the Email tab may show (CC/BCC,
// attachments, images) and their limits - the page replaces its copy of the
// settings with each response, so this must travel with all of them.
const withEmailFeatureAccess = (req, formatted) => {
    // The email account is private (this route is public): it's only served
    // by GET /email-account, and never with its password. Only whether one
    // is set up travels here.
    const { emailAccount, ...rest } = formatted;
    return {
        ...rest,
        hasEmailAccount: !!(emailAccount && emailAccount.host && emailAccount.encryptedPassword),
        emailFeatureAccess: companySettingsService.getEmailFeatureAccess(req.companyMasterData, req.websiteMasterData),
    };
};

// currencyId/storeCountryId/storeStateId/storeCityId are dropdown-sourced FK fields -
// decode when present (both create and update send them optionally).
const decodeCompanySettingsRefFields = (payload) => {
    const decoded = { ...payload };
    if (decoded.currencyId) decoded.currencyId = common.decodeId(decoded.currencyId);
    if (decoded.storeCountryId) decoded.storeCountryId = common.decodeId(decoded.storeCountryId);
    if (decoded.storeStateId) decoded.storeStateId = common.decodeId(decoded.storeStateId);
    if (decoded.storeCityId) decoded.storeCityId = common.decodeId(decoded.storeCityId);
    // An undecodable country is left as null - the service then rejects it
    // as not matching the store country.
    if (decoded.bankDetails) {
        decoded.bankDetails = { ...decoded.bankDetails, countryId: common.tryDecodeId(decoded.bankDetails.countryId) };
    }
    return decoded;
};

// The subset of CompanySettings safe to serve with NO authentication (the
// storefront route resolves the vendor from the hostname alone - see
// vendorDetection.js). contactEmail/contactPhoneNumber/contactAddress are
// the storefront's own public "Contact Us" fields (footer) - deliberately
// separate from adminEmail/adminPhoneNumber/adminAddress, which are the
// admin's own contact details for internal order/system notifications and
// must stay private. Bank transfer fields, TRN/invoice settings and email
// config also have no legitimate storefront use and must never be
// reachable by an anonymous request.
const PUBLIC_COMPANY_SETTINGS_FIELDS = [
    'companyName', 'companyLogo', 'instagramId', 'facebookId',
    'contactEmail', 'contactPhoneNumber', 'contactAddress',
    'privacyPolicy', 'cancelPolicy', 'termsAndConditions', 'returnRefundPolicy', 'shippingPolicy', 'aboutUs', 'policyDisplayMode',
    'showAnnouncements', 'isAnnouncementRotationOn', 'showBanners', 'isBannerRotationOn',
    'showReviewsToCustomers',
    'blogNavLabel',
    // The storefront address form needs it to know whether City is mandatory.
    'isCityOptional',
];

const formatPublicCompanySettings = (doc) => {
    if (!doc) return doc;
    const settings = doc.toObject ? doc.toObject() : doc;
    const publicSettings = {};
    for (const field of PUBLIC_COMPANY_SETTINGS_FIELDS) {
        publicSettings[field] = settings[field];
    }
    publicSettings.companyLogo = encodeNestedImage(settings.companyLogo);
    return publicSettings;
};

// --- Catalogues (storefront navbar "Catalogue" menu) ------------------------
const addCatalogue = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.addCatalogue(
      vendorId, req.user._id, req.file, req.body.name, req.companyMasterData, req.websiteMasterData
    );
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, { catalogues: formatCatalogues(result.meta.catalogues) });
  } catch (error) {
    logger.logException('companySettingsController: addCatalogue - Exception while uploading catalogue', { vendorId, error });
    return common.sendError(res, 500, 'Could not upload the catalogue.');
  }
};

const removeCatalogue = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const catalogueId = decodeCatalogueId(req.params.id);
    if (!catalogueId) {
      return common.sendError(res, 404, 'Catalogue not found.');
    }
    const result = await companySettingsService.removeCatalogue(vendorId, req.user._id, catalogueId);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, { catalogues: formatCatalogues(result.meta.catalogues) });
  } catch (error) {
    logger.logException('companySettingsController: removeCatalogue - Exception while removing catalogue', { vendorId, error });
    return common.sendError(res, 500, 'Could not remove the catalogue.');
  }
};

// Public (storefront) - streams one catalogue PDF as a download.
const downloadCatalogue = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const catalogueId = decodeCatalogueId(req.params.id);
    if (!catalogueId) {
      return common.sendError(res, 404, 'Catalogue not available.');
    }
    const result = await companySettingsService.getCatalogueFile(vendorId, catalogueId, req.companyMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    const fileName = String(result.meta.fileName);
    const asciiName = fileName.replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Length', result.meta.buffer.length);
    return res.status(200).end(result.meta.buffer);
  } catch (error) {
    logger.logException('companySettingsController: downloadCatalogue - Exception while serving catalogue', { vendorId, error });
    return common.sendError(res, 500, 'Could not download the catalogue.');
  }
};

const createCompanySettings = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const companyMasterData = req.companyMasterData;
        const websiteMasterData = req.websiteMasterData;

        const payload = decodeCompanySettingsRefFields(req.body);
        const result = await companySettingsService.createCompanySettings(
            vendorId, req.user._id, payload, req.files, companyMasterData, websiteMasterData
        );
        if (!result.isSuccess) {
            // meta.errors (when present) names the failing fields, e.g. taxRegistrationNumber.
            return common.sendError(res, result.statusCode, result.message, result.meta?.errors || null);
        }
        return common.sendSuccess(res, result.statusCode, result.message, withEmailFeatureAccess(req, formatCompanySettingsForResponse(result.meta.settings)));
    } catch (error) {
        logger.logException('companySettingsController: createCompanySettings - Exception while creating company settings', { vendorId, error });
    }
};

const updateCompanySettings = async (req, res) => {
    const vendorId = req.vendorId;
    try {
        const hasBodyFields = Object.keys(req.body || {}).length > 0;
        const hasFiles = !!(req.files?.companyLogo?.[0] || req.files?.paymentScanner?.[0] || req.files?.partnerCertificate?.[0]);
        if (!hasBodyFields && !hasFiles) {
            return common.sendError(res, 400, 'At least one field or file must be provided for update');
        }

        const companyMasterData = req.companyMasterData;
        const websiteMasterData = req.websiteMasterData;

        const payload = decodeCompanySettingsRefFields(req.body);
        const result = await companySettingsService.updateCompanySettings(
            vendorId, req.user._id, payload, req.files, companyMasterData, websiteMasterData
        );
        if (!result.isSuccess) {
            // meta.errors (when present) names the failing fields, e.g. taxRegistrationNumber.
            return common.sendError(res, result.statusCode, result.message, result.meta?.errors || null);
        }
        return common.sendSuccess(res, result.statusCode, result.message, withEmailFeatureAccess(req, formatCompanySettingsForResponse(result.meta.settings)));
    } catch (error) {
        logger.logException('companySettingsController: updateCompanySettings - Exception while updating company settings', { vendorId, error });
    }
};

// Public/storefront read - no authentication (mirrors get-all-announcement /
// get-all-banner: vendor is resolved from the hostname, and the response is
// filtered down to fields that have a legitimate public use). Admins should
// use getCompanySettingsAdmin instead, which returns the full document.
const getCompanySettings = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const settings = await companySettingsService.fetchCompanySettingsByVendorId(vendorId);
    if (!settings) {
      return common.sendError(res, 404, "Company settings not found");
    }
    const publicSettings = formatPublicCompanySettings(settings);
    // Navbar "Catalogue" menu: name + download id of each catalogue - never
    // storage details. Empty while the feature is off or the vendor hid them.
    publicSettings.catalogues = companySettingsService.isCatalogueOn(req.companyMasterData) && settings.showCatalogue !== false
      ? (settings.catalogues || []).map((entry) => ({ _id: common.encodeId(entry._id), name: entry.name }))
      : [];
    // Navbar Blog link: both feature switches, the vendor's own toggle, and at
    // least one published post.
    publicSettings.blogAvailable = settings.showBlog !== false
      && !!req.websiteMasterData?.isBlogFeatureOn
      && !!req.companyMasterData?.isBlogFeatureOn
      && await blogService.hasPublishedBlogs(vendorId);
    publicSettings.blogNavLabel = settings.blogNavLabel || 'Blog';
    // Header certificate badge: needs the feature on in WebsiteMaster AND CompanyMaster, and an uploaded image.
    const certificateOn = !!req.websiteMasterData?.isShowingPartnerCertificateFeatureOn
      && !!req.companyMasterData?.isShowingPartnerCertificateFeatureOn;
    publicSettings.partnerCertificate = certificateOn && settings.partnerCertificate?.url
      ? { url: settings.partnerCertificate.url }
      : null;
    publicSettings.partnerCertificateText = publicSettings.partnerCertificate ? (settings.partnerCertificateText || '') : '';
    // Hero badge text: same two feature switches as the certificate, but not dependent on an image.
    publicSettings.partnerBadgeText = certificateOn ? (settings.partnerBadgeText || '') : '';
    // Floating social buttons: per icon, both feature switches + the vendor's own toggle + a value to link to.
    const floatOn = (flag) => !!req.websiteMasterData?.[flag] && !!req.companyMasterData?.[flag];
    const waDigits = String(settings.whatsappNumber || '').replace(/\D/g, '');
    const handle = (v) => String(v || '').trim().replace(/^@/, '');
    const floatingSocial = [];
    if (settings.showFloatingWhatsapp !== false && floatOn('isFloatingWhatsappFeatureOn') && waDigits) {
      floatingSocial.push({ type: 'whatsapp', url: `https://wa.me/${waDigits}` });
    }
    if (settings.showFloatingInstagram !== false && floatOn('isFloatingInstagramFeatureOn') && handle(settings.instagramId)) {
      floatingSocial.push({ type: 'instagram', url: `https://instagram.com/${handle(settings.instagramId)}` });
    }
    if (settings.showFloatingFacebook !== false && floatOn('isFloatingFacebookFeatureOn') && handle(settings.facebookId)) {
      floatingSocial.push({ type: 'facebook', url: `https://facebook.com/${handle(settings.facebookId)}` });
    }
    publicSettings.floatingSocial = floatingSocial;
    // Footer logo + About Us blurb; on unless the vendor's CompanyMaster says false
    // (the cached doc may predate the field).
    publicSettings.isFooterAboutSectionOn = req.companyMasterData?.isFooterAboutSectionOn !== false;
    // Whether the storefront shows the Virtual Try-On button.
    publicSettings.isFaceDetectionAvailable = await companySettingsService.isFaceDetectionOn(req.companyMasterData, req.websiteMasterData);
    return common.sendSuccess(res, 200, "Company settings fetched successfully", publicSettings);
  } catch (error) {
    logger.logException('Error fetching company settings', { vendorId, error });
  }
};

// Admin-only read of the full CompanySettings document (bank details, admin
// contact info, TRN/invoice settings, email config, ...) - gated by
// authenticate + authorize('admin') on the route.
const getCompanySettingsAdmin = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const settings = await companySettingsService.fetchCompanySettingsByVendorId(vendorId);
    if (!settings) {
      return common.sendError(res, 404, "Company settings not found");
    }
    return common.sendSuccess(res, 200, "Company settings fetched successfully", withEmailFeatureAccess(req, formatCompanySettingsForResponse(settings)));
  } catch (error) {
    logger.logException('Error fetching company settings', { vendorId, error });
  }
};

// The steps of the order workflow assigned to this vendor - what the order
// step settings (cancellation cutoff, payment step, delivery agent step
// change) can be set to.
const getAssignedOrderSteps = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.fetchAssignedOrderSteps(req.companyMasterData, req.websiteMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: getAssignedOrderSteps - Exception while fetching order steps', { vendorId, error });
  }
};

// The bank detail fields of a country (Company Settings > Payment & Bank
// draws its form from them) - the store country, or one just picked on the
// General tab before saving. countryId is encoded like storeCountryId.
const getBankFields = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const countryId = common.tryDecodeId(req.params.countryId);
    if (!countryId) {
      return common.sendError(res, 400, 'Invalid country.');
    }
    const result = await bankFieldTemplateService.getBankFieldsForCountry(countryId, {
      useIban: bankFieldTemplateService.isIbanFeatureOn(req.websiteMasterData, req.companyMasterData),
    });
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    const { country, fields } = result.meta;
    return common.sendSuccess(res, result.statusCode, result.message, {
      country: country ? { _id: common.encodeId(country._id), name: country.name } : null,
      fields,
    });
  } catch (error) {
    logger.logException('companySettingsController: getBankFields - Exception while fetching bank fields', { vendorId, error });
  }
};

const assignEmailTemplate = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const websiteMasterData = req.websiteMasterData;
    const companyMasterData = req.companyMasterData;
    const validityResult = await common.checkFeatureOnOrOff(vendorId, websiteMasterData, companyMasterData, 'isEmailTemplateFeatureOn', 'isEmailTemplateFeatureOn');
    if (!validityResult.isSuccess) {
      return common.sendError(res, validityResult.statusCode, validityResult.message);
    }

    // templateId refers to EmailTemplateMaster, which is now common.encodeId-
    // encoded - decode it here even though the rest of CompanySettings isn't
    // rolled out yet, so assigning a template to a module doesn't break.
    const { module } = req.body;
    const templateId = common.decodeId(req.body.templateId);
    const result = await companySettingsService.assignEmailTemplate(vendorId, module, templateId, req.user._id);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, withEmailFeatureAccess(req, formatCompanySettingsForResponse(result.meta.settings)));
  } catch (error) {
    logger.logException('companySettingsController: assignEmailTemplate - Exception while assigning email template', { vendorId, error });
  }
};

const unassignEmailTemplate = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const { module } = req.body;
    const result = await companySettingsService.unassignEmailTemplate(vendorId, module, req.user._id);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, withEmailFeatureAccess(req, formatCompanySettingsForResponse(result.meta.settings)));
  } catch (error) {
    logger.logException('companySettingsController: unassignEmailTemplate - Exception while unassigning email template', { vendorId, error });
  }
};

// --- Email tab: attachments and images -------------------------------------

const addEmailAttachment = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.addEmailAttachment(
      vendorId, req.user._id, req.file, req.body.displayName, req.companyMasterData, req.websiteMasterData
    );
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, formatEmailContentLists(result.meta));
  } catch (error) {
    logger.logException('companySettingsController: addEmailAttachment - Exception while adding email attachment', { vendorId, error });
  }
};

const removeEmailAttachment = async (req, res) => {
  const vendorId = req.vendorId;
  let attachmentId;
  try {
    attachmentId = common.decodeId(req.params.id);
    const result = await companySettingsService.removeEmailAttachment(vendorId, req.user._id, attachmentId);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, formatEmailContentLists(result.meta));
  } catch (error) {
    logger.logException('companySettingsController: removeEmailAttachment - Exception while removing email attachment', { vendorId, attachmentId, error });
  }
};

const addEmailImage = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.addEmailImage(
      vendorId, req.user._id, req.file, req.body.name, req.companyMasterData, req.websiteMasterData
    );
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, formatEmailContentLists(result.meta));
  } catch (error) {
    logger.logException('companySettingsController: addEmailImage - Exception while adding email image', { vendorId, error });
  }
};

const removeEmailImage = async (req, res) => {
  const vendorId = req.vendorId;
  let imageId;
  try {
    imageId = common.decodeId(req.params.id);
    const result = await companySettingsService.removeEmailImage(vendorId, req.user._id, imageId);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, formatEmailContentLists(result.meta));
  } catch (error) {
    logger.logException('companySettingsController: removeEmailImage - Exception while removing email image', { vendorId, imageId, error });
  }
};

// --- Email tab: the vendor's own email account ------------------------------

const getEmailAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.fetchEmailAccount(vendorId, req.companyMasterData, req.websiteMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: getEmailAccount - Exception while fetching the email account', { vendorId, error });
  }
};

const saveEmailAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.saveEmailAccount(vendorId, req.user._id, req.body, req.companyMasterData, req.websiteMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: saveEmailAccount - Exception while saving the email account', { vendorId, error });
  }
};

const removeEmailAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.removeEmailAccount(vendorId, req.user._id);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: removeEmailAccount - Exception while removing the email account', { vendorId, error });
  }
};

const sendTestEmail = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await companySettingsService.sendTestEmail(vendorId, req.user._id, req.body.to, req.companyMasterData, req.websiteMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message);
  } catch (error) {
    logger.logException('companySettingsController: sendTestEmail - Exception while sending a test email', { vendorId, error });
  }
};

// --- Payment & Bank tab: the vendor's own Razorpay account -------------------

const getRazorpayAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await razorpayAccountService.fetchRazorpayAccount(vendorId, req.vendorData?.domain, req.websiteMasterData, req.companyMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: getRazorpayAccount - Exception while fetching the Razorpay account', { vendorId, error });
  }
};

const saveRazorpayAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await razorpayAccountService.saveRazorpayAccount(vendorId, req.user._id, req.vendorData?.domain, req.body, req.websiteMasterData, req.companyMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: saveRazorpayAccount - Exception while saving the Razorpay account', { vendorId, error });
  }
};

const removeRazorpayAccount = async (req, res) => {
  const vendorId = req.vendorId;
  try {
    const result = await razorpayAccountService.removeRazorpayAccount(vendorId, req.user._id, req.vendorData?.domain, req.websiteMasterData, req.companyMasterData);
    if (!result.isSuccess) {
      return common.sendError(res, result.statusCode, result.message);
    }
    return common.sendSuccess(res, result.statusCode, result.message, result.meta);
  } catch (error) {
    logger.logException('companySettingsController: removeRazorpayAccount - Exception while removing the Razorpay account', { vendorId, error });
  }
};

module.exports = {
  getRazorpayAccount,
  saveRazorpayAccount,
  removeRazorpayAccount,
  addCatalogue,
  removeCatalogue,
  downloadCatalogue,
  getEmailAccount,
  saveEmailAccount,
  removeEmailAccount,
  sendTestEmail,
  addEmailAttachment,
  removeEmailAttachment,
  addEmailImage,
  removeEmailImage,
  createCompanySettings,
  updateCompanySettings,
  getCompanySettings,
  getCompanySettingsAdmin,
  getAssignedOrderSteps,
  getBankFields,
  assignEmailTemplate,
  unassignEmailTemplate
};