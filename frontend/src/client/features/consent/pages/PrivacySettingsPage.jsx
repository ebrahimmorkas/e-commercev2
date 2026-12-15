import { useEffect, useState } from 'react';
import theme from '../../Home/theme/theme';
import Spinner from '../../../../components/common/Spinner/Spinner';
import { useToast } from '../../../../components/common/Toast';
import { getMyConsents, updateMarketingConsent, getMyConsentHistory } from '../api/consentApi';

const CHANNELS = [
  { key: 'email', label: 'Email', hint: 'Offers, new arrivals and news by email.' },
  { key: 'sms', label: 'SMS', hint: 'Offers and updates by text message.' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Offers and updates on WhatsApp.' },
];

const TYPE_LABELS = {
  TERMS: 'Terms & Conditions',
  PRIVACY: 'Privacy Policy notice',
  MARKETING_EMAIL: 'Email marketing',
  MARKETING_SMS: 'SMS marketing',
  MARKETING_WHATSAPP: 'WhatsApp marketing',
};

const formatDate = (value) => (value ? new Date(value).toLocaleString() : '');

/**
 * Privacy & communication preferences: the customer can turn each marketing
 * channel on or off at any time (a withdrawal is as easy as the opt-in), and
 * see their consent history. Order and account emails (receipts, delivery
 * updates, password resets) are service messages and are not affected.
 */
const PrivacySettingsPage = ({ onBack }) => {
  const toast = useToast();
  const [state, setState] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({ email: false, sms: false, whatsapp: false });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [consents, historyData] = await Promise.all([getMyConsents(), getMyConsentHistory()]);
      setState(consents);
      setDraft({ ...consents.marketing });
      setHistory(historyData?.records || []);
    } catch (err) {
      setError(err.message || 'Could not load your preferences.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  const changes = state ? CHANNELS.filter(({ key }) => draft[key] !== state.marketing[key]) : [];

  const handleSave = async () => {
    const payload = Object.fromEntries(changes.map(({ key }) => [key, draft[key]]));
    setSaving(true);
    try {
      await updateMarketingConsent(payload);
      toast.success('Your preferences have been saved.');
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not save your preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10">
      <button type="button" onClick={onBack} className="text-sm font-medium text-amber-600 hover:text-amber-700 mb-6 cursor-pointer">
        &larr; Back to Home
      </button>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Privacy &amp; communication</h1>
      <p className="text-sm text-slate-500 mb-6">Choose how we may contact you with offers. You can change this at any time.</p>

      {loading ? (
        <div className="flex justify-center py-10"><Spinner size="lg" /></div>
      ) : error ? (
        <div className="px-3 py-2 rounded-lg text-sm bg-red-50 border border-red-200 text-red-700" role="alert">
          {error}{' '}
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer">Try again</button>
        </div>
      ) : (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Promotional messages</h2>
            <div className="space-y-3">
              {CHANNELS.map(({ key, label, hint }) => (
                <label key={key} className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!draft[key]}
                    onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.checked }))}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-amber-600 cursor-pointer"
                    disabled={saving}
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">{label}</span>
                    <span className="block text-xs text-slate-500">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-4">
              Order confirmations, delivery updates and account security messages are not promotional and will still be sent.
            </p>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || changes.length === 0}
              className={`mt-4 px-5 py-2 rounded-full text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${theme.hero.cta}`}
            >
              {saving ? 'Saving...' : 'Save preferences'}
            </button>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 mt-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Your consent history</h2>
            {history.length === 0 ? (
              <p className="text-sm text-slate-500">No records yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {history.map((record) => (
                  <li key={`${record.consentType}-${record.createdAt}`} className="py-2 flex flex-wrap justify-between gap-x-4 text-sm">
                    <span className="text-slate-800">
                      {TYPE_LABELS[record.consentType] || record.consentType} -{' '}
                      <span className={record.action === 'WITHDRAWN' ? 'text-red-600' : 'text-emerald-700'}>
                        {record.action === 'WITHDRAWN' ? 'withdrawn' : 'agreed'}
                      </span>
                    </span>
                    <span className="text-xs text-slate-500">{formatDate(record.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default PrivacySettingsPage;
