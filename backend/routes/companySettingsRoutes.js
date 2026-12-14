const express = require('express');
const { createCompanySettings, updateCompanySettings, getCompanySettings, getCompanySettingsAdmin, getAssignedOrderSteps, getBankFields, assignEmailTemplate, unassignEmailTemplate, addEmailAttachment, removeEmailAttachment, addEmailImage, removeEmailImage, getEmailAccount, saveEmailAccount, removeEmailAccount, sendTestEmail, addCatalogue, removeCatalogue, downloadCatalogue } = require('../controllers/companySettingsController');
const { getRazorpayAccount, saveRazorpayAccount, removeRazorpayAccount } = require('../controllers/companySettingsController');
const { saveRazorpayAccountSchema } = require('../middlewares/validations/companySettingsValidations');
const { createCompanySettingsSchema, updateCompanySettingsSchema, assignEmailTemplateSchema, unassignEmailTemplateSchema, addEmailAttachmentSchema, addEmailImageSchema, emailContentIdParamSchema, saveEmailAccountSchema, sendTestEmailSchema, bankFieldsCountryParamSchema, addCatalogueSchema } = require('../middlewares/validations/companySettingsValidations');
const emailContentUpload = require('../middlewares/emailContentUpload');
const validate = require('../middlewares/validate');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const checkModuleAssigned = require('../middlewares/checkModuleAssigned');
const companySettingsUpload = require('../middlewares/imageUpload');
const router = express.Router();

const companySettingsFileFields = companySettingsUpload.fields([
    { name: 'companyLogo', maxCount: 1 },
    { name: 'paymentScanner', maxCount: 1 },
    { name: 'partnerCertificate', maxCount: 1 }
]);

// Public/storefront read - filtered to fields safe for an anonymous visitor
// (see formatPublicCompanySettings). The full document, including bank
// details and admin contact info, is only ever served from the -admin route
// below, which requires authentication.
router.get('/get-company-settings', checkModuleAssigned('COMPANY_SETTINGS'), getCompanySettings);
router.get('/get-company-settings-admin', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), getCompanySettingsAdmin);
router.get('/order-steps', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), getAssignedOrderSteps);
// The bank detail fields of a country (BankFieldTemplate) - the Payment & Bank form is drawn from them.
router.get('/bank-fields/:countryId', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), validate(bankFieldsCountryParamSchema, 'params'), getBankFields);
router.post('/create-company-settings', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), companySettingsFileFields, validate(createCompanySettingsSchema, 'body'), createCompanySettings);
router.put('/update-company-settings', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), companySettingsFileFields, validate(updateCompanySettingsSchema, 'body'), updateCompanySettings);
router.post('/assign-email-template', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), validate(assignEmailTemplateSchema, 'body'), assignEmailTemplate);
router.delete('/unassign-email-template', authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS'), validate(unassignEmailTemplateSchema, 'body'), unassignEmailTemplate);

// Email tab: files and images kept ready for emails. Saved immediately (not
// through create/update), one file per request, in the "file" field.
const emailContentAccess = [authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS')];
router.post('/email-attachments', ...emailContentAccess, emailContentUpload.single('file'), validate(addEmailAttachmentSchema, 'body'), addEmailAttachment);
router.delete('/email-attachments/:id', ...emailContentAccess, validate(emailContentIdParamSchema, 'params'), removeEmailAttachment);
router.post('/email-images', ...emailContentAccess, emailContentUpload.single('file'), validate(addEmailImageSchema, 'body'), addEmailImage);
router.delete('/email-images/:id', ...emailContentAccess, validate(emailContentIdParamSchema, 'params'), removeEmailImage);

// Email tab: the vendor's own email account (SMTP) - admin only; the
// password is never returned.
router.get('/email-account', ...emailContentAccess, getEmailAccount);
router.put('/email-account', ...emailContentAccess, validate(saveEmailAccountSchema, 'body'), saveEmailAccount);
router.delete('/email-account', ...emailContentAccess, removeEmailAccount);
router.post('/email-account/test', ...emailContentAccess, validate(sendTestEmailSchema, 'body'), sendTestEmail);

// Payment & Bank tab: the vendor's own Razorpay account (Key ID, Key Secret,
// webhook secret) - admin only; secrets are never returned. Saved only after
// Razorpay accepts the keys, live at once. Offered while online payment is
// granted (isPaymentGatewayFeatureOn on WebsiteMaster + CompanyMaster) and
// the store's gateway is Razorpay - GET answers isAvailable: false otherwise.
const razorpayAccountAccess = [authenticate, authorize('admin'), checkModuleAssigned('COMPANY_SETTINGS')];
router.get('/razorpay-account', ...razorpayAccountAccess, getRazorpayAccount);
router.put('/razorpay-account', ...razorpayAccountAccess, validate(saveRazorpayAccountSchema, 'body'), saveRazorpayAccount);
router.delete('/razorpay-account', ...razorpayAccountAccess, removeRazorpayAccount);

// Catalogue PDFs: add/remove named catalogues from Company Settings (admin),
// download one from the storefront navbar's Catalogue menu (public; 404 unless
// the feature is on, catalogues are shown and that catalogue exists).
router.post('/catalogues', ...emailContentAccess, emailContentUpload.single('file'), validate(addCatalogueSchema, 'body'), addCatalogue);
router.delete('/catalogues/:id', ...emailContentAccess, validate(emailContentIdParamSchema, 'params'), removeCatalogue);
router.get('/catalogues/:id/download', downloadCatalogue);

module.exports = router;
