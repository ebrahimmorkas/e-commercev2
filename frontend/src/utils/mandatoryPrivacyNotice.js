/**
 * Privacy notice text that is always shown at the top of every store's Privacy
 * Policy, ahead of whatever the vendor writes. It is NOT stored in the database
 * (Company Settings only holds the vendor's own text), so a vendor cannot delete
 * or edit it - the storefront adds it at render time (PolicyContent) and the
 * admin Policies tab shows it read-only (PoliciesSection).
 *
 * It must stay true to what the app really does - update it if data handling
 * changes (consent records: services/consentService.js).
 */
export const MANDATORY_PRIVACY_NOTICE_HTML = `
<h2>How we use your information</h2>
<p>We use your name, contact details, address and order information to create your account, deliver your orders and provide customer support.</p>
<p>When you create an account we keep a record of when you accepted our Terms &amp; Conditions and this Privacy Policy, and of any marketing choices you make, together with the time and the device and network details used. We keep this so we can show what you agreed to.</p>
<p>We only send you offers and updates by email, SMS or WhatsApp if you choose to receive them. You can change or withdraw this choice at any time under <strong>Privacy &amp; communication</strong> in your account. Order confirmations, delivery updates and account security messages are not promotional and will still be sent.</p>
`;

export default MANDATORY_PRIVACY_NOTICE_HTML;
