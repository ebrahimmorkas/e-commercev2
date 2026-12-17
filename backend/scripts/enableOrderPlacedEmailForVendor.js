// Turns the customer's "Order placed" email on for ONE vendor: the flag in
// WebsiteMaster (global switch) and in the vendor's CompanyMaster, plus the
// platform default template if there isn't one yet (an existing one is never
// overwritten). Other vendors keep it off until it is enabled for them too.
// Safe to re-run. The vendor also needs email sending on and their email
// account set up - exit code 2 tells you when one of those is missing.
// Restart the backend afterwards if Redis is off, or clear the website-master
// and company-master-configuration:<vendorId> Redis keys if it is on.
//   node scripts/enableOrderPlacedEmailForVendor.js <vendorId>
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');

const CompanyMaster = require('../models/CompanyMaster');
const WebsiteMaster = require('../models/WebsiteMaster');
const CompanySettings = require('../models/CompanySettings');
const DefaultEmailTemplateMaster = require('../models/DefaultEmailTemplateMaster');
const vendorSmtpProvider = require('../services/emailProviders/vendorSmtpProvider');
const orderPlacedEmail = require('../emailTemplates/orderPlacedEmail');
const { EMAIL_MODULES } = require('../constants/emailModuleConstants');

const FLAG = 'isEmailSendingFeatureOnAfterOrderPlaced';
const EMAIL_FLAG = 'isSendingEmailFeatureOn';

async function enableOrderPlacedEmailForVendor() {
    try {
        const vendorId = process.argv[2];
        if (!vendorId || !mongoose.Types.ObjectId.isValid(vendorId)) {
            throw new Error('Usage: node scripts/enableOrderPlacedEmailForVendor.js <vendorId>');
        }

        await mongoose.connect(process.env.MONGODB_URI);

        if (!await WebsiteMaster.exists({})) {
            throw new Error('No WebsiteMaster found - run seeds/seedWebsiteMaster.js first.');
        }
        const company = await CompanyMaster.findOneAndUpdate({ vendorId }, { $set: { [FLAG]: true } }, { returnDocument: 'after' });
        if (!company) {
            throw new Error(`No CompanyMaster found for vendor ${vendorId}.`);
        }
        const website = await WebsiteMaster.findOneAndUpdate({}, { $set: { [FLAG]: true } }, { returnDocument: 'after' });

        await DefaultEmailTemplateMaster.updateOne(
            { module: EMAIL_MODULES.ORDER_PLACED },
            { $setOnInsert: { subject: orderPlacedEmail.SUBJECT, htmlBody: orderPlacedEmail.HTML, textBody: orderPlacedEmail.TEXT, status: 'A' } },
            { upsert: true }
        );

        const settings = await CompanySettings.findOne({ vendorId });
        const missing = [];
        if (website[EMAIL_FLAG] !== true) missing.push(`${EMAIL_FLAG} is off in WebsiteMaster`);
        if (company[EMAIL_FLAG] !== true) missing.push(`${EMAIL_FLAG} is off in the vendor's CompanyMaster`);
        if (!vendorSmtpProvider.isAccountReady(settings?.emailAccount)) missing.push("the vendor's email account is not set up (Company Settings > Email)");
        if (missing.length > 0) {
            process.stderr.write(`Order placed email enabled, but nothing is sent yet: ${missing.join('; ')}.\n`);
            process.exit(2);
        }

        process.exit(0);
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
    }
}

enableOrderPlacedEmailForVendor();
