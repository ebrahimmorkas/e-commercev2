import { useEffect, useState } from 'react';
import Badge from '../../../../components/common/Badge';
import { getOrderRefundsAdmin } from '../api/orderAdminApi';
import { formatOrderMoney, formatOrderDateTime } from '../utils/formatOrder';

const GATEWAY_NAMES = { razorpay: 'Razorpay', stripe: 'Stripe', paytabs: 'PayTabs' };

const STATUS_BADGES = {
  PROCESSED: { variant: 'green', label: 'Refunded' },
  PENDING: { variant: 'yellow', label: 'On its way' },
  INITIATED: { variant: 'gray', label: 'Not confirmed' },
  FAILED: { variant: 'red', label: 'Failed' },
};

const SOURCE_LABELS = { ORDER: 'Whole order', RETURN: 'Return', EXCHANGE: 'Exchange difference' };

/**
 * The payment of an order paid through a gateway (Razorpay / Stripe /
 * PayTabs), and every refund sent back through it. Re-read whenever the
 * order's payment changes (a refund was just made).
 *
 * @param {Object} props.order - the admin order (payment read from it)
 */
const GatewayRefunds = ({ order }) => {
  const [refunds, setRefunds] = useState(null);
  const gateway = order?.payment?.gateway;
  const reloadKey = `${order?._id}:${order?.payment?.status}:${order?.payment?.refundedAmount}`;

  useEffect(() => {
    if (!gateway || !order?._id) return undefined;
    let cancelled = false;
    getOrderRefundsAdmin(order._id)
      .then((data) => !cancelled && setRefunds(data?.refunds || []))
      .catch(() => !cancelled && setRefunds([]));
    return () => {
      cancelled = true;
    };
    // reloadKey covers the order id and its payment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, gateway]);

  if (!gateway) return null;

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
                <Badge variant={badge.variant} size="sm">{badge.label}</Badge>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default GatewayRefunds;
