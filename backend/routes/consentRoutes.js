const express = require('express');
const router = express.Router();

const consentController = require('../controllers/consentController');
const authenticate = require('../middlewares/authenticate');
const vendorDetection = require('../middlewares/vendorDetection');
const ensureVendorDataCached = require('../middlewares/ensureVendorDataCached');
const validate = require('../middlewares/validate');
const { updateMarketingConsentSchema, unsubscribeSchema } = require('../middlewares/validations/consentValidations');

// A customer reads and changes only their own consent (req.user), never an id from the client.
const consentAccess = [authenticate, vendorDetection, ensureVendorDataCached];

router.get('/me', ...consentAccess, consentController.getMyConsents);
router.get('/me/history', ...consentAccess, consentController.getMyConsentHistory);
router.patch('/me/marketing', ...consentAccess, validate(updateMarketingConsentSchema, 'body'), consentController.updateMarketingConsent);

// The unsubscribe link in marketing emails - no login; the signed token says who it is for
// and only works on the vendor's own domain. POST (from a confirm button), so a mail
// scanner that opens links can't unsubscribe anyone.
router.post('/unsubscribe', vendorDetection, ensureVendorDataCached, validate(unsubscribeSchema, 'body'), consentController.unsubscribeEmail);

module.exports = router;
