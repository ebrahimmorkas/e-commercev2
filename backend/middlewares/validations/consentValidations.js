const Joi = require('joi');

// Only the channels being changed need be sent; at least one is required.
const updateMarketingConsentSchema = Joi.object({
    email: Joi.boolean().strict(),
    sms: Joi.boolean().strict(),
    whatsapp: Joi.boolean().strict()
}).min(1);

module.exports = { updateMarketingConsentSchema };
