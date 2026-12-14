import { useCallback, useEffect, useRef, useState } from 'react';
import theme from '../../Home/theme/theme';
import Spinner from '../../../../components/common/Spinner/Spinner';
import { getPaymentStatus, initiateOnlinePayment } from '../api/paymentApi';

// The gateway usually confirms within seconds; the status endpoint asks the
// gateway itself each time, so a few polls settle it even without the webhook.
const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 20;

const PAID_STATUSES = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];

/**
 * Where the payment gateway (Razorpay) sends the customer back to after
 * paying: /checkout/payment-result?orderId=<encoded order id>. Never trusts
 * the query string the gateway adds - it asks the backend, which checks with
 * the gateway, until the payment is settled.
 *
 * @param {string|null} props.orderId - from the query string
 * @param {Function} props.onViewOrder - called with the order id
 * @param {Function} props.onGoHome
 */
const PaymentResultPage = ({ orderId, onViewOrder, onGoHome }) => {
  const [state, setState] = useState({ phase: 'checking', data: null, error: '' });
  const [retrying, setRetrying] = useState(false);
  const polls = useRef(0);

  const check = useCallback(async () => {
    try {
      const data = await getPaymentStatus(orderId);
      const paymentStatus = data?.payment?.status;
      const attempt = data?.transaction?.transactionStatus;
      if (PAID_STATUSES.includes(paymentStatus)) return { phase: 'paid', data };
      if (attempt === 'FAILED' || paymentStatus === 'FAILED') return { phase: 'failed', data };
      return { phase: 'checking', data };
    } catch (err) {
      return { phase: 'error', data: null, error: err.message || 'Could not check your payment.' };
    }
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return undefined;
    let cancelled = false;
    let timer = null;
    polls.current = 0;

    const run = async () => {
      const next = await check();
      if (cancelled) return;
      polls.current += 1;
      if (next.phase === 'checking' && polls.current >= MAX_POLLS) {
        setState({ ...next, phase: 'slow' });
        return;
      }
      setState(next);
      if (next.phase === 'checking') timer = setTimeout(run, POLL_INTERVAL_MS);
    };
    run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [orderId, check]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      const { redirectUrl } = await initiateOnlinePayment(orderId);
      window.location.assign(redirectUrl);
    } catch (err) {
      setRetrying(false);
      setState((prev) => ({ ...prev, error: err.message || 'Could not start the payment.' }));
    }
  };

  const orderNumber = state.data?.orderNumber;
  const viewOrderButton = (
    <button
      type="button"
      onClick={() => onViewOrder(orderId)}
      className={`px-5 py-2 rounded-full text-sm font-semibold cursor-pointer ${theme.hero.cta}`}
    >
      View order
    </button>
  );

  const body = () => {
    if (!orderId) {
      return (
        <>
          <h1 className={`text-xl font-bold ${theme.section.heading}`}>Payment</h1>
          <p className="mt-2 text-sm text-slate-500">This link is missing its order. Open your orders to see the payment.</p>
          <div className="mt-6">
            <button type="button" onClick={onGoHome} className={`px-5 py-2 rounded-full text-sm font-semibold cursor-pointer ${theme.hero.cta}`}>
              Back to the shop
            </button>
          </div>
        </>
      );
    }
    if (state.phase === 'checking') {
      return (
        <>
          <Spinner size="lg" label="Checking your payment" />
          <h1 className={`mt-4 text-xl font-bold ${theme.section.heading}`}>Confirming your payment...</h1>
          <p className="mt-2 text-sm text-slate-500">This usually takes a few seconds. Please don&apos;t close this page.</p>
        </>
      );
    }
    if (state.phase === 'paid') {
      return (
        <>
          <div className="mx-auto w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-2xl" aria-hidden="true">✓</div>
          <h1 className={`mt-4 text-xl font-bold ${theme.section.heading}`}>Payment successful</h1>
          <p className="mt-2 text-sm text-slate-500">
            Thank you! {orderNumber ? `Order ${orderNumber} is paid.` : 'Your order is paid.'}
          </p>
          <div className="mt-6">{viewOrderButton}</div>
        </>
      );
    }
    if (state.phase === 'failed') {
      return (
        <>
          <div className="mx-auto w-14 h-14 rounded-full bg-red-100 text-red-600 flex items-center justify-center text-2xl" aria-hidden="true">!</div>
          <h1 className={`mt-4 text-xl font-bold ${theme.section.heading}`}>Payment not completed</h1>
          <p className="mt-2 text-sm text-slate-500">
            {state.data?.transaction?.failureReason || 'The payment was cancelled or did not go through.'} No money was taken for this attempt.
            {orderNumber ? ` Order ${orderNumber} is placed and waiting for payment.` : ''}
          </p>
          {state.error && <p className="mt-3 text-sm text-red-600" role="alert">{state.error}</p>}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="px-5 py-2 rounded-full text-sm font-semibold cursor-pointer text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
            >
              {retrying ? 'Opening payment...' : 'Try again'}
            </button>
            {viewOrderButton}
          </div>
        </>
      );
    }
    if (state.phase === 'slow') {
      return (
        <>
          <h1 className={`text-xl font-bold ${theme.section.heading}`}>Still waiting for the payment</h1>
          <p className="mt-2 text-sm text-slate-500">
            We haven&apos;t heard back yet. If you completed the payment, it will show on your order shortly - you
            don&apos;t need to pay again.
          </p>
          <div className="mt-6">{viewOrderButton}</div>
        </>
      );
    }
    return (
      <>
        <h1 className={`text-xl font-bold ${theme.section.heading}`}>We couldn&apos;t check your payment</h1>
        <p className="mt-2 text-sm text-slate-500">{state.error} If you paid, it will show on your order shortly.</p>
        <div className="mt-6">{viewOrderButton}</div>
      </>
    );
  };

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-16 text-center">
      <div className={`rounded-xl border p-6 sm:p-8 ${theme.card.background} ${theme.card.border}`}>{body()}</div>
    </div>
  );
};

export default PaymentResultPage;
