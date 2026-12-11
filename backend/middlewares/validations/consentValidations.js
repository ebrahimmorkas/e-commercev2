const Joi = require('joi');

// Only the channels being changed need be sent; at least one is required.
const updateMarketingConsentSchema = Joi.object({
    email: Joi.boolean().strict(),
    sms: Joi.boolean().strict(),
    whatsapp: Joi.boolean().strict()
}).min(1);

// The token from a marketing email's unsubscribe link (encoded user id + signature).
const unsubscribeSchema = Joi.object({
    token: Joi.string().trim().max(200).pattern(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).required().label('Unsubscribe link')
});

module.exports = { updateMarketingConsentSchema, unsubscribeSchema };
