import { useState } from 'react';
import { unsubscribeFromEmail } from '../api/consentApi';
import { useStorefrontCompanySettings } from '../../companySettings/hooks/useStorefrontCompanySettings';

/**
 * /unsubscribe?token=... - opened from the link at the bottom of a marketing
 * email. No login needed: the token says which customer it is for. The customer
 * confirms with a button (a link alone never unsubscribes, so mail scanners that
 * open links can't do it by accident). Order and account emails keep coming.
 *
 * @param {string} props.token
 * @param {Function} props.onGoHome
 * @param {Function} [props.onOpenPreferences] - "Privacy & communication" page (signed-in customers).
 */
const UnsubscribePage = ({ token, onGoHome, onOpenPreferences }) => {
  const { companySettings } = useStorefrontCompanySettings();
  const storeName = companySettings?.companyName || 'this store';
  const [status, setStatus] = useState(token ? 'idle' : 'invalid'); // idle | working | done | invalid | error
  const [message, setMessage] = useState('');

  const handleUnsubscribe = async () => {
    setStatus('working');
    try {
      await unsubscribeFromEmail(token);
      setStatus('done');
    } catch (err) {
      setStatus(err.statusCode === 400 ? 'invalid' : 'error');
      setMessage(err.message || '');
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-16 text-center">
      {status === 'done' ? (
        <>
          <h1 className="text-2xl font-bold text-slate-900">You&apos;re unsubscribed</h1>
          <p className="mt-3 text-sm text-slate-600">
            You won&apos;t get marketing emails from {storeName} any more. You&apos;ll still get emails about your orders and account.
          </p>
          <p className="mt-2 text-sm text-slate-600">Changed your mind? You can turn them back on any time in Privacy &amp; communication.</p>
        </>
      ) : status === 'invalid' ? (
        <>
          <h1 className="text-2xl font-bold text-slate-900">This link doesn&apos;t work</h1>
          <p className="mt-3 text-sm text-slate-600">
            {message || 'This unsubscribe link is not valid.'} Sign in and open Privacy &amp; communication to change which emails you get.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-bold text-slate-900">Unsubscribe from marketing emails?</h1>
          <p className="mt-3 text-sm text-slate-600">
            You&apos;ll stop getting offers and news by email from {storeName}. Emails about your orders and account will still come.
          </p>
          {status === 'error' && <p className="mt-3 text-sm text-red-600">{message || 'Something went wrong. Please try again.'}</p>}
          <button
            type="button"
            onClick={handleUnsubscribe}
            disabled={status === 'working'}
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-slate-900 px-6 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {status === 'working' ? 'Unsubscribing…' : 'Unsubscribe'}
          </button>
        </>
      )}

      <div className="mt-8 flex justify-center gap-6 text-sm">
        <button type="button" onClick={onGoHome} className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer">
          Go to the store
        </button>
        {onOpenPreferences && (
          <button type="button" onClick={onOpenPreferences} className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer">
            Privacy &amp; communication
          </button>
        )}
      </div>
    </div>
  );
};

export default UnsubscribePage;
