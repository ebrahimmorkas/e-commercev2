import { useMemo, useState } from 'react';
import theme from '../../Home/theme/theme';
import Spinner from '../../../../components/common/Spinner/Spinner';
import Modal from '../../../../components/common/Modal/Modal';
import StatusErrorPage from '../../../components/errors/StatusErrorPage';
import { useToast } from '../../../../components/common/Toast';
import { useInvoiceDownload } from '../../../../hooks/useInvoiceDownload';
import { downloadMyInvoice, downloadMyCreditNote } from '../api/ordersApi';
import { useOrder } from '../hooks/useOrder';
import { usePaymentOptions } from '../hooks/usePaymentOptions';
import { selectManualTransfer, initiateOnlinePayment } from '../api/paymentApi';
import BankTransferModal from '../components/BankTransferModal';
import { useAuth } from '../../auth/hooks/useAuth';
import OrderStatusTimeline from '../components/OrderStatusTimeline';
import OrderItems from '../components/OrderItems';
import { formatOrderMoney, formatOrderShipping, formatOrderDate, isOrderCancellable } from '../utils/formatOrder';
import { buildTaxRows, orderTaxEntries, hasGstSplit } from '../../../../utils/taxRows';
import { useReviewSettings } from '../../reviews/hooks/useReviewSettings';
import { useMyOrderReviewStatus } from '../../reviews/hooks/useMyReviewStatus';
import ReviewFormModal from '../../reviews/components/ReviewFormModal';

const SummaryRow = ({ label, value, bold = false }) => (
  <div className={`flex justify-between text-sm ${bold ? 'font-bold text-slate-900' : 'text-slate-600'}`}>
    <span>{label}</span>
    <span>{value}</span>
  </div>
);

const AddressBlock = ({ title, snapshot }) => {
  if (!snapshot) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      <p className="mt-1 text-sm text-slate-700">
        {snapshot.addressName ? `${snapshot.addressName} · ` : ''}
        {[snapshot.roomNo, snapshot.floor ? `Floor ${snapshot.floor}` : null, snapshot.building]
          .filter(Boolean)
          .join(', ')}
        <br />
        {snapshot.addressInWords}
        <br />
        {[snapshot.cityName, snapshot.stateName, snapshot.countryName].filter(Boolean).join(', ')} -{' '}
        {snapshot.pincode}
      </p>
    </div>
  );
};

/**
 * Single-order view. Backed by GET /api/orders/my-orders/:id, gated behind
 * the store's isOrderTrakingAllowed feature server-side (see
 * orderController.js's getMyOrderById) - a 403 from that feature check
 * renders StatusErrorPage's dedicated 403 view below.
 */
const OrderDetailPage = ({ orderId, onBack, onGoHome, onOpenProduct }) => {
  const { order, loading, error, statusCode, cancelling, reload, cancel } = useOrder(orderId);
  const toast = useToast();
  const { download: downloadInvoice, downloading: downloadingInvoice } = useInvoiceDownload(downloadMyInvoice);
  const { download: downloadCreditNote, downloading: downloadingCreditNote } = useInvoiceDownload(downloadMyCreditNote);
  const { user } = useAuth();
  // The payment choices stay on the order until the store marks it paid.
  const { options: paymentOptions } = usePaymentOptions();
  const [payOpen, setPayOpen] = useState(false);
  // On its way to the payment gateway's page.
  const [startingGatewayPayment, setStartingGatewayPayment] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelError, setCancelError] = useState('');

  // Reviews: offered per item once the order is delivered (backend decides
  // eligibility; the feature switches are checked there too).
  const { settings: reviewSettings, isEnabled: reviewsEnabled } = useReviewSettings();
  const orderReviews = useMyOrderReviewStatus(order?._id, reviewsEnabled && !!order?.deliveredAt && !order?.cancelledAt);
  const reviewsByProductId = useMemo(() => {
    if (!orderReviews.data?.isDelivered) return null;
    return Object.fromEntries((orderReviews.data.products || []).map((entry) => [entry.productId, entry]));
  }, [orderReviews.data]);
  const [reviewForm, setReviewForm] = useState(null); // { item, review? }

  const handlePayNow = async () => {
    // Always told to the server, even when already "online": it closes a gateway
    // payment page left open. The details are only shown when it agrees.
    try {
      await selectManualTransfer(order._id);
    } catch (err) {
      toast.error(err.message || 'Could not switch the payment method. Please try again.');
      reload();
      return;
    }
    reload();
    setPayOpen(true);
  };

  // Pay through the payment gateway (e.g. Razorpay) - the gateway brings the
  // customer back to /checkout/payment-result.
  const handlePayWithGateway = async () => {
    setStartingGatewayPayment(true);
    try {
      const { redirectUrl } = await initiateOnlinePayment(order._id);
      window.location.assign(redirectUrl);
    } catch (err) {
      setStartingGatewayPayment(false);
      toast.error(err.message || 'Could not start the payment. Please try again.');
      reload();
    }
  };

  const handleCancelSubmit = async (e) => {
    e.preventDefault();
    setCancelError('');
    try {
      await cancel(reason.trim());
      toast.success('Order cancelled');
      setCancelOpen(false);
      setReason('');
    } catch (err) {
      setCancelError(err.message || 'Could not cancel order');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Spinner size="lg" label="Loading order" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <StatusErrorPage
        statusCode={statusCode ?? 404}
        message={error || 'This order could not be found.'}
        onRetry={reload}
        onGoHome={onGoHome}
      />
    );
  }

  // The invoice is offered only once the money is in (a refunded order was paid, so it keeps it).
  const isAwaitingPayment = !['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.payment?.status);

  // Offered until the store marks the payment complete. Not on a cancelled order,
  // nor while the shipping charge is still to be added (the total is incomplete).
  const canPayNow =
    !!paymentOptions?.online &&
    isAwaitingPayment &&
    !order.cancelledAt &&
    !order.shippingPriceBreakdown?.isShippingPending;
  // Same rules, through the payment gateway. Not on an order already refunded.
  const gateway = paymentOptions?.gateway || null;
  const canPayWithGateway =
    !!gateway &&
    isAwaitingPayment &&
    !order.cancelledAt &&
    !order.shippingPriceBreakdown?.isShippingPending;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-medium text-slate-500 hover:text-slate-700 cursor-pointer mb-4 sm:mb-6"
      >
        ← Back to orders
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={`text-xl sm:text-2xl font-bold ${theme.section.heading}`}>{order.orderNumber}</h1>
          <p className="text-sm text-slate-500">Placed on {formatOrderDate(order.orderPlacedAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Decided by the server: feature on, order invoiceable (older orders and never-invoiced cancelled orders are not). */}
          {order.invoiceDownloadable && !isAwaitingPayment && (
            <button
              type="button"
              onClick={() => downloadInvoice(order._id)}
              disabled={downloadingInvoice}
              className="px-4 py-2 rounded-full text-sm font-semibold cursor-pointer border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {downloadingInvoice ? 'Preparing invoice...' : 'Download invoice'}
            </button>
          )}
          {order.creditNoteDownloadable && (
            <button
              type="button"
              onClick={() => downloadCreditNote(order._id)}
              disabled={downloadingCreditNote}
              className="px-4 py-2 rounded-full text-sm font-semibold cursor-pointer border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {downloadingCreditNote ? 'Preparing credit note...' : 'Download credit note'}
            </button>
          )}
          {canPayWithGateway && (
            <button
              type="button"
              onClick={handlePayWithGateway}
              disabled={startingGatewayPayment}
              className="px-4 py-2 rounded-full text-sm font-semibold cursor-pointer text-white bg-emerald-600 hover:bg-emerald-700 transition-colors duration-150 disabled:opacity-60"
            >
              {startingGatewayPayment ? 'Opening payment...' : `Pay with ${gateway.name}`}
            </button>
          )}
          {canPayNow && (
            <button
              type="button"
              onClick={handlePayNow}
              className="px-4 py-2 rounded-full text-sm font-semibold cursor-pointer text-white bg-emerald-600 hover:bg-emerald-700 transition-colors duration-150"
            >
              {order.payment?.method === 'ONLINE' ? 'Pay now' : 'Pay online instead'}
            </button>
          )}
          {isOrderCancellable(order) && (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="px-4 py-2 rounded-full text-sm font-semibold cursor-pointer border border-red-200 text-red-600 hover:bg-red-50"
            >
              Cancel order
            </button>
          )}
        </div>
      </div>

      {order.invoiceDownloadable && isAwaitingPayment && !order.isClosed && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Complete the payment to download your invoice.
        </p>
      )}

      <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
        <div className={`md:col-span-2 rounded-xl border p-4 sm:p-5 ${theme.card.background} ${theme.card.border}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-4">Status</h2>
          <OrderStatusTimeline statusHistory={order.statusHistory} />

          {!order.isClosed && (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Tracking number</h3>
              {order.trackingNumber ? (
                <p className="mt-1 text-sm font-semibold text-slate-900 select-all">
                  {order.trackingNumber}
                  {order.courierName ? <span className="font-normal text-slate-500"> · {order.courierName}</span> : null}
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-600">
                  Your tracking number will be shared here soon. Thank you for your patience - we're getting your order ready.
                </p>
              )}
            </div>
          )}

          {order.items?.length > 0 && (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <OrderItems
                order={order}
                onOpenProduct={onOpenProduct}
                reviewsByProductId={reviewsByProductId}
                onWriteReview={(item) => setReviewForm({ item })}
                onEditReview={(item, review) => setReviewForm({ item, review })}
              />
            </div>
          )}

          <div className="mt-6 pt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <AddressBlock title="Shipping address" snapshot={order.shippingAddressSnapshot} />
            {!order.shippingAddressSnapshot && order.adminEnteredAddress && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Shipping address</h3>
                <p className="mt-1 text-sm text-slate-700 whitespace-pre-line">{order.adminEnteredAddress}</p>
              </div>
            )}
            <AddressBlock title="Billing address" snapshot={order.billingAddressSnapshot} />
          </div>

          {order.cancellationReason && (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cancellation reason</h3>
              <p className="mt-1 text-sm text-slate-700">{order.cancellationReason}</p>
            </div>
          )}
        </div>

        <div className={`h-fit rounded-xl border p-4 sm:p-5 ${theme.card.background} ${theme.card.border}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-3">Order Summary</h2>
          <div className="space-y-1.5">
            <SummaryRow label="Subtotal" value={formatOrderMoney(order, order.subtotal)} />
            {order.totalDiscountAmount > 0 && (
              <SummaryRow label="Discount" value={`- ${formatOrderMoney(order, order.totalDiscountAmount)}`} />
            )}
            {order.totalFreeCashAmount > 0 && (
              <SummaryRow label="Free cash used" value={`- ${formatOrderMoney(order, order.totalFreeCashAmount)}`} />
            )}
            {/* Indian GST: one row per CGST/SGST/IGST part instead of a single Tax row. */}
            {hasGstSplit(orderTaxEntries(order))
              ? buildTaxRows(orderTaxEntries(order)).map((row) => (
                <SummaryRow key={row.key} label={row.label} value={formatOrderMoney(order, row.amount)} />
              ))
              : <SummaryRow label="Tax" value={formatOrderMoney(order, order.totalTaxAmount)} />}
            <SummaryRow label="Shipping" value={formatOrderShipping(order)} />
            {order.shippingPriceBreakdown?.isShippingPending && (
              <p className="text-xs text-slate-500">Shipping price will be manually calculated by admin.</p>
            )}
            {order.additionalCharges > 0 && (
              <SummaryRow label="Additional charges" value={formatOrderMoney(order, order.additionalCharges)} />
            )}
          </div>
          <div className="mt-2 pt-3 border-t border-slate-200">
            <SummaryRow label="Grand total" value={formatOrderMoney(order, order.grandTotal)} bold />
          </div>
          <div className="mt-4 pt-4 border-t border-slate-200 text-xs text-slate-500 flex justify-between">
            <span>Payment</span>
            <span className="font-medium text-slate-700">{order.payment?.status || 'PENDING'}</span>
          </div>
        </div>
      </div>

      <BankTransferModal
        isOpen={payOpen}
        online={paymentOptions?.online}
        order={order}
        customerName={user?.name}
        doneLabel="Close"
        onDone={() => setPayOpen(false)}
      />

      <ReviewFormModal
        isOpen={!!reviewForm}
        onClose={() => setReviewForm(null)}
        productId={reviewForm?.item?.productId}
        productName={reviewForm?.item?.productName}
        orderId={order._id}
        review={reviewForm?.review}
        settings={reviewSettings}
        onSaved={orderReviews.reload}
        onDeleted={orderReviews.reload}
      />

      <Modal isOpen={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this order?" size="sm">
        {cancelError && (
          <div className="mb-4 px-3 py-2 rounded-lg text-sm bg-red-50 border border-red-200 text-red-700" role="alert">
            {cancelError}
          </div>
        )}
        <form onSubmit={handleCancelSubmit} className="space-y-3">
          <textarea
            placeholder="Tell us why you're cancelling"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm min-h-24 resize-none outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500"
            required
            minLength={1}
            maxLength={500}
            disabled={cancelling}
          />
          <button
            type="submit"
            disabled={cancelling}
            className="w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer bg-red-600 hover:bg-red-700 text-white transition-colors duration-150 disabled:opacity-60"
          >
            {cancelling ? 'Cancelling...' : 'Confirm cancellation'}
          </button>
        </form>
      </Modal>
    </div>
  );
};

export default OrderDetailPage;
