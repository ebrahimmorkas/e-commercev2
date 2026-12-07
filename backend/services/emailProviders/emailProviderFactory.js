// Each adapter is required only when it is first asked for, so a provider
// that isn't configured (e.g. no SENDGRID_API_KEY) is never loaded at boot.
const providerLoaders = {
    nodemailer: () => require('./nodemailerProvider'),
    sendgrid: () => require('./sendgridProvider'),
    ses: () => require('./sesProvider')
};

const SUPPORTED_EMAIL_PROVIDERS = Object.keys(providerLoaders);

// Every provider adapter implements the same interface:
//   send({ from, to, cc, bcc, subject, text, html, attachments }) -> Promise<{ messageId }>
const getProvider = (providerName) => {
    try {
        const loadProvider = providerLoaders[providerName];
        if (!loadProvider) {
            throw new Error(`Unsupported email provider: ${providerName}`);
        }
        return loadProvider();
    } catch (err) {
        throw err;
    }
};

module.exports = {
    SUPPORTED_EMAIL_PROVIDERS,
    getProvider
};
