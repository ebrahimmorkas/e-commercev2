import { useEffect, useState } from 'react';
import Badge from '../../../../components/common/Badge';
import { useToast } from '../../../../components/common/Toast';
import { getOrderRefundsAdmin, retryRefundAdmin, refundExtraPaymentAdmin } from '../api/orderAdminApi';
import { formatOrderMoney, formatOrderDateTime } from '../utils/formatOrder';

const GATEWAY_NAMES = { razorpay: 'Razorpay', stripe: 'Stripe', paytabs: 'PayTabs' };

const STATUS_BADGES = {
  PROCESSED: { variant: 'green', label: 'Refunded' },
  PENDING: { variant: 'yellow', label: 'On its way' },
  INITIATED: { variant: 'gray', label: 'Not confirmed' },
  FAILED: { variant: 'red', label: 'Failed' },
};

const SOURCE_LABELS = { ORDER: 'Whole order', RETURN: 'Return', EXCHANGE: 'Exchange difference', DUPLICATE: 'Extra payment' };

const ALERT_TEXT = {
  DUPLICATE: 'The customer paid twice.',
  CANCELLED_ORDER: 'Paid after the order was cancelled. Use "Mark as Refunded".',
  TOTAL_MISMATCH: 'The amount paid is not what the order now costs. Collect or return the difference.',
  AMOUNT_MISMATCH: 'The gateway reported a different amount, so the order was not marked paid. Check the gateway dashboard.',
};

/**
 * The payment of an order paid through a gateway (Razorpay / Stripe /
 * PayTabs), and every refund sent back through it. Re-read whenever the
 * order's payment changes (a refund was just made).
 *
 * @param {Object} props.order - the admin order (payment read from it)
 */
const GatewayRefunds = ({ order }) => {
  const [refunds, setRefunds] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [version, setVersion] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const toast = useToast();
  const gateway = order?.payment?.gateway;
  const reloadKey = `${order?._id}:${order?.payment?.status}:${order?.payment?.refundedAmount}`;

  useEffect(() => {
    if (!gateway || !order?._id) return undefined;
    let cancelled = false;
    getOrderRefundsAdmin(order._id)
      .then((data) => {
        if (cancelled) return;
        setRefunds(data?.refunds || []);
        setAlerts(data?.alerts || []);
      })
      .catch(() => !cancelled && setRefunds([]));
    return () => {
      cancelled = true;
    };
    // reloadKey covers the order id and its payment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, gateway, version]);

  if (!gateway) return null;

  const send = async (id, request) => {
    setBusyId(id);
    try {
      await request(id);
      toast.success('Refund sent.');
    } catch (err) {
      toast.error(err.message || 'Could not send the refund.');
    }
    setBusyId(null);
    setVersion((current) => current + 1);
  };

  const actionButton = (id, request, label) => (
    <button
      type="button"
      onClick={() => send(id, request)}
      disabled={busyId === id}
      className="px-2 py-1 rounded border border-gray-300 text-gray-700 font-medium cursor-pointer hover:bg-gray-50 disabled:opacity-60"
    >
      {busyId === id ? 'Sending...' : label}
    </button>
  );

  return (
    <div className="text-xs text-gray-500 space-y-1">
      <div className="flex justify-between">
        <span>Paid through</span>
        <span className="font-medium text-gray-700">{GATEWAY_NAMES[gateway] || gateway}</span>
      </div>
      {order.payment?.transactionId && (
        <div className="flex justify-between gap-2">
          <span>Payment id</span>
          <span className="font-mono text-gray-700 break-all text-right">{order.payment.transactionId}</span>
        </div>
      )}
      {order.payment?.refundedAmount > 0 && (
        <div className="flex justify-between">
          <span>Refunded</span>
          <span className="font-medium text-gray-700">{formatOrderMoney(order, order.payment.refundedAmount)}</span>
        </div>
      )}
      {alerts.map((alert) => (
        <div key={alert._id} role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-amber-800">
          <span>
            {ALERT_TEXT[alert.type] || 'This payment needs your attention.'}
            <span className="block break-all">
              {formatOrderMoney(order, alert.amount)}{alert.paymentRef ? ` · ${alert.paymentRef}` : ''}
            </span>
          </span>
          {alert.type === 'DUPLICATE' && actionButton(alert._id, refundExtraPaymentAdmin, 'Refund extra payment')}
        </div>
      ))}
      {refunds?.length > 0 && (
        <ul className="pt-1 space-y-1.5">
          {refunds.map((refund) => {
            const badge = STATUS_BADGES[refund.refundStatus] || STATUS_BADGES.INITIATED;
            return (
              <li key={refund._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-100 px-2 py-1.5">
                <span>
                  {SOURCE_LABELS[refund.source] || refund.source} · {formatOrderMoney(order, refund.amount)}
                  <span className="block text-gray-400">{formatOrderDateTime(refund.createdAt)}{refund.gatewayRefundRef ? ` · ${refund.gatewayRefundRef}` : ''}</span>
                  {refund.refundStatus === 'FAILED' && refund.failureReason && (
                    <span className="block text-red-600">{refund.failureReason}</span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant={badge.variant} size="sm">{badge.label}</Badge>
                  {refund.canRetry && actionButton(refund._id, retryRefundAdmin, 'Retry')}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default GatewayRefunds;
