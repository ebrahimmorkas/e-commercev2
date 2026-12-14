import { useState } from 'react';
import InputField from '../../../../components/common/InputField';
import Button from '../../../../components/common/Buttons';
import Alert from '../../../../components/common/Alert';
import Modal from '../../../../components/common/Modal';
import Badge from '../../../../components/common/Badge';
import { useToast } from '../../../../components/common/Toast';
import { useRazorpayAccount } from '../hooks/useRazorpayAccount';
import theme from '../theme/theme';

// What the vendor must tick when adding the webhook in their Razorpay Dashboard.
const WEBHOOK_EVENTS = ['payment_link.paid', 'payment_link.expired', 'payment_link.cancelled', 'refund.processed', 'refund.failed'];

const KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]{8,40}$/;
const KEY_SECRET_PATTERN = /^[A-Za-z0-9]{16,64}$/;

const formFrom = (account) => ({ keyId: account?.keyId || '', keySecret: '', webhookSecret: '' });

/**
 * "Your Razorpay account": customers pay online (cards, UPI, netbanking,
 * wallets, international cards) on Razorpay's page and the money goes
 * straight to the vendor's own Razorpay account. Saved only after Razorpay
 * accepted the keys - then online payments are live at once. Shown only when
 * the platform has given the store online payment with Razorpay.
 *
 * @param {boolean} props.exists - company settings have been created
 */
const RazorpayAccountSection = ({ exists }) => {
  const razorpay = useRazorpayAccount(exists);
  const { isAvailable, account, webhookUrl, loaded, busy, save, remove } = razorpay;
  const toast = useToast();
  const [form, setForm] = useState(() => formFrom(account));
  const [formFor, setFormFor] = useState(account);
  const [editing, setEditing] = useState(!account);
  const [error, setError] = useState('');
  const [removeOpen, setRemoveOpen] = useState(false);

  // Reset the form whenever the saved account changes (loaded / saved / removed).
  if (formFor !== account) {
    setFormFor(account);
    setForm(formFrom(account));
    setEditing(!account);
  }

  if (!exists || !loaded || !isAvailable) return null;

  const patch = (changes) => {
    setForm((prev) => ({ ...prev, ...changes }));
    setError('');
  };

  const keyIdChanged = !!account && form.keyId.trim() !== account.keyId;

  const handleSave = async () => {
    const keyId = form.keyId.trim();
    const keySecret = form.keySecret.trim();
    const webhookSecret = form.webhookSecret.trim();
    if (!KEY_ID_PATTERN.test(keyId)) {
      setError('Key ID must look like rzp_test_XXXXXXXXXXXXXX or rzp_live_XXXXXXXXXXXXXX.');
      return;
    }
    if ((!account?.hasKeySecret || keyIdChanged) && !keySecret) {
      setError(keyIdChanged ? 'You changed the Key ID - please enter its Key Secret too.' : 'Please enter the Key Secret.');
      return;
    }
    if (keySecret && !KEY_SECRET_PATTERN.test(keySecret)) {
      setError('Key Secret must be the letters and digits Razorpay showed when the key was generated.');
      return;
    }
    if (!account?.hasWebhookSecret && !webhookSecret) {
      setError('Please enter the webhook secret.');
      return;
    }
    if (webhookSecret && (webhookSecret.length < 8 || /\s/.test(webhookSecret))) {
      setError('The webhook secret must be at least 8 characters, without spaces.');
      return;
    }
    const saved = await save({
      keyId,
      keySecret: keySecret || undefined,
      webhookSecret: webhookSecret || undefined,
    });
    if (saved) setEditing(false);
  };

  const copyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast.success('Webhook URL copied.');
    } catch {
      toast.error('Could not copy - select the URL and copy it by hand.');
    }
  };

  return (
    <div className="pt-4 border-t border-gray-100">
      <div className="border border-gray-200 rounded-lg p-4 space-y-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Razorpay</h3>
            {account?.isActive && <Badge variant="green" size="sm">Live</Badge>}
            {account?.mode === 'test' && <Badge variant="yellow" size="sm">Test mode</Badge>}
          </div>
          <p className={`mt-1 text-xs ${theme.text.muted}`}>
            Customers pay online on Razorpay&apos;s page (cards, UPI, netbanking, wallets - and international cards if
            your Razorpay account accepts them). The money goes straight to your own Razorpay account, and refunds you
            give from an order, return or exchange are sent back through it.
          </p>
        </div>

        {!account && (
          <Alert variant="warning">No Razorpay account is set up - customers can&apos;t pay online yet.</Alert>
        )}
        {account?.mode === 'test' && (
          <Alert variant="info">
            These are <strong>test</strong> keys: no real money moves. Switch to your live keys (rzp_live_...) when you are ready to take real payments.
          </Alert>
        )}

        {webhookUrl && (
          <div className={`text-xs ${theme.text.body} space-y-2 bg-gray-50 rounded-md p-3`}>
            <p className={`font-medium ${theme.text.heading}`}>Set up once in your Razorpay Dashboard</p>
            <ol className="list-decimal ml-4 space-y-1">
              <li>
                <span className="font-medium">Account &amp; Settings &gt; API Keys</span>: generate a key and copy the Key ID and Key Secret below.
              </li>
              <li>
                <span className="font-medium">Account &amp; Settings &gt; Webhooks &gt; Add New Webhook</span>: paste this URL, type a secret of your
                own (copy it into &quot;Webhook secret&quot; below) and tick these events: {WEBHOOK_EVENTS.join(', ')}.
              </li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <code className="px-2 py-1 bg-white border border-gray-200 rounded break-all">{webhookUrl}</code>
              <Button variant={theme.button.secondary} size="sm" onClick={copyWebhookUrl}>
                Copy
              </Button>
            </div>
            <p className={theme.text.muted}>
              Test and live mode have separate keys and separate webhooks - set up the webhook again when you switch.
            </p>
          </div>
        )}

        {account && !editing ? (
          <div className="space-y-3">
            <div className={`text-sm ${theme.text.body} space-y-1`}>
              <p>
                Key ID <span className={`font-medium ${theme.text.heading}`}>{account.keyId}</span>
              </p>
              <p className={`text-xs ${theme.text.muted}`}>
                Key Secret {account.hasKeySecret ? 'saved' : 'missing'} · Webhook secret {account.hasWebhookSecret ? 'saved' : 'missing'}
                {account.verifiedAt ? ` · accepted by Razorpay ${new Date(account.verifiedAt).toLocaleString()}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant={theme.button.secondary} size="sm" onClick={() => setEditing(true)} disabled={!!busy}>
                Change
              </Button>
              <Button variant={theme.button.ghost} size="sm" onClick={() => setRemoveOpen(true)} disabled={!!busy}>
                Remove
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InputField
                label="Key ID"
                name="razorpayKeyId"
                placeholder="rzp_live_XXXXXXXXXXXXXX"
                value={form.keyId}
                onChange={(e) => patch({ keyId: e.target.value })}
                maxLength={60}
                autoComplete="off"
                required
              />
              <InputField
                type="password"
                label="Key Secret"
                name="razorpayKeySecret"
                placeholder={account?.hasKeySecret && !keyIdChanged ? 'Saved - leave empty to keep it' : ''}
                value={form.keySecret}
                onChange={(e) => patch({ keySecret: e.target.value })}
                maxLength={64}
                autoComplete="new-password"
              />
              <InputField
                type="password"
                label="Webhook secret"
                name="razorpayWebhookSecret"
                placeholder={account?.hasWebhookSecret ? 'Saved - leave empty to keep it' : 'The secret you typed in the Razorpay webhook'}
                value={form.webhookSecret}
                onChange={(e) => patch({ webhookSecret: e.target.value })}
                maxLength={256}
                autoComplete="new-password"
              />
            </div>
            <p className={`text-xs ${theme.text.muted}`}>
              Saving checks the keys with Razorpay first - they are only saved if Razorpay accepts them, and online
              payments go live straight away. Secrets are stored encrypted and never shown again.
            </p>

            {error && <p className={`text-sm ${theme.text.error}`}>{error}</p>}

            <div className="flex justify-end gap-2">
              {account && (
                <Button
                  variant={theme.button.ghost}
                  onClick={() => {
                    setForm(formFrom(account));
                    setEditing(false);
                    setError('');
                  }}
                  disabled={busy === 'save'}
                >
                  Cancel
                </Button>
              )}
              <Button variant={theme.button.primary} onClick={handleSave} loading={busy === 'save'}>
                Check and save
              </Button>
            </div>
          </div>
        )}
      </div>

      <Modal
        isOpen={removeOpen}
        onClose={() => setRemoveOpen(false)}
        title="Remove Razorpay account?"
        size="sm"
        footer={
          <>
            <Button variant={theme.button.ghost} onClick={() => setRemoveOpen(false)} disabled={busy === 'remove'}>
              Cancel
            </Button>
            <Button
              variant={theme.button.danger}
              loading={busy === 'remove'}
              onClick={async () => {
                if (await remove()) setRemoveOpen(false);
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className={`text-sm ${theme.text.body}`}>
          Customers will no longer be able to pay online, and refunds of orders already paid through Razorpay can&apos;t
          be sent back automatically until you add the account again.
        </p>
      </Modal>
    </div>
  );
};

export default RazorpayAccountSection;
