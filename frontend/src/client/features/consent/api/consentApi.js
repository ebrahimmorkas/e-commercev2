import { apiRequest } from '../../../../utils/apiClient';

/** The logged-in customer's consent state: { marketing: {email, sms, whatsapp}, terms, privacy }. */
export const getMyConsents = () => apiRequest('/consent/me');

/** Grant or withdraw marketing consent per channel - send only what changed: { email?, sms?, whatsapp? }. */
export const updateMarketingConsent = (changes) => apiRequest('/consent/me/marketing', { method: 'PATCH', body: changes });

/** The unsubscribe link in a marketing email - no login; the token says who it is for. */
export const unsubscribeFromEmail = (token) => apiRequest('/consent/unsubscribe', { method: 'POST', body: { token }, auth: false });

/** The customer's own consent history, newest first. */
export const getMyConsentHistory = () => apiRequest('/consent/me/history');
