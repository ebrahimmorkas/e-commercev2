import { useCallback, useEffect, useState } from 'react';
import * as companySettingsApi from '../api/companySettingsApi';
import { useToast } from '../../../../components/common/Toast';

/**
 * The vendor's own Razorpay account (Company Settings > Payment & Bank).
 * Saved on its own (not through the page's Save button), and only after
 * Razorpay accepted the keys - then online payments are live at once.
 * Secrets are never sent back - only hasKeySecret / hasWebhookSecret.
 *
 * @param {boolean} enabled - load only once the company settings exist
 * @returns {{ isAvailable: boolean, account: Object|null, webhookUrl: string|null, loaded: boolean, busy: 'save'|'remove'|null, save: Function, remove: Function }}
 */
export const useRazorpayAccount = (enabled) => {
  const [state, setState] = useState({ isAvailable: false, account: null, webhookUrl: null });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(null);
  const toast = useToast();

  const apply = useCallback((data) => {
    setState({
      isAvailable: data?.isAvailable === true,
      account: data?.account || null,
      webhookUrl: data?.webhookUrl || null,
    });
    setLoaded(true);
  }, []);

  // State is only set once the request settles.
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    companySettingsApi
      .getRazorpayAccount()
      .then((data) => !cancelled && apply(data))
      .catch(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [enabled, apply]);

  const run = async (kind, action, onSuccess) => {
    setBusy(kind);
    try {
      const data = await action();
      onSuccess(data);
      return true;
    } catch (err) {
      toast.error(err.message || 'Something went wrong');
      return false;
    } finally {
      setBusy(null);
    }
  };

  return {
    ...state,
    loaded,
    busy,
    save: (fields) =>
      run('save', () => companySettingsApi.saveRazorpayAccount(fields), (data) => {
        apply(data);
        toast.success('Razorpay accepted your keys - online payments are live.');
      }),
    remove: () =>
      run('remove', () => companySettingsApi.removeRazorpayAccount(), (data) => {
        apply(data);
        toast.success('Razorpay account removed. Customers can no longer pay online.');
      }),
  };
};

export default useRazorpayAccount;
