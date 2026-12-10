const express = require('express');
const router = express.Router();

const consentController = require('../controllers/consentController');
const authenticate = require('../middlewares/authenticate');
const vendorDetection = require('../middlewares/vendorDetection');
const ensureVendorDataCached = require('../middlewares/ensureVendorDataCached');
const validate = require('../middlewares/validate');
const { updateMarketingConsentSchema } = require('../middlewares/validations/consentValidations');

// A customer reads and changes only their own consent (req.user), never an id from the client.
const consentAccess = [authenticate, vendorDetection, ensureVendorDataCached];

router.get('/me', ...consentAccess, consentController.getMyConsents);
router.get('/me/history', ...consentAccess, consentController.getMyConsentHistory);
router.patch('/me/marketing', ...consentAccess, validate(updateMarketingConsentSchema, 'body'), consentController.updateMarketingConsent);

module.exports = router;
