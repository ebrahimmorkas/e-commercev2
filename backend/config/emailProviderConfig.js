// Single source of truth for all email-provider credentials.
// One set of credentials per provider, read from .env (see .env.example).
// Which provider a given send actually uses is resolved per-vendor at
// runtime (see resolveEmailProvider in services/emailService.js) - these
// are just the infra credentials behind each provider name.

const emailProviderConfig = {
    nodemailer: {
        host: process.env.SMTP_HOST,
        port: process.env.SMTP_PORT,
        secure: process.env.SMTP_SECURE === 'true',
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    },
    sendgrid: {
        apiKey: process.env.SENDGRID_API_KEY
    },
    ses: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        region: process.env.AWS_SES_REGION || process.env.AWS_REGION
    },
    // The PLATFORM's own sending account - used for emails the platform sends
    // on a vendor's behalf that must not depend on the vendor's own email
    // account (Company Settings > Email) nor count in their email quota, e.g.
    // the "new order received" email to the vendor's admin (see
    // services/platformEmailService.js). `provider` picks which of the
    // credential sets above is used (nodemailer = the SMTP_* account).
    platform: {
        provider: (process.env.PLATFORM_EMAIL_PROVIDER || 'nodemailer').trim().toLowerCase(),
        // Falls back to SMTP_USER for nodemailer (most SMTP servers only let
        // the signed-in account send as itself).
        fromEmail: process.env.PLATFORM_EMAIL_FROM || null,
        // Display name used when the email itself doesn't supply one.
        fromName: process.env.PLATFORM_EMAIL_FROM_NAME || null
    }
};

module.exports = emailProviderConfig;
