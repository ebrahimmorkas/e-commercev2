import { useState } from 'react';
import theme from '../../Home/theme/theme';
import Spinner from '../../../../components/common/Spinner/Spinner';
import EmptyState from '../../../../components/common/EmptyState/EmptyState';
import AddressPicker from '../../address/components/AddressPicker';
import { placeOrder } from '../api/ordersApi';
import { selectCashOnDelivery, selectManualTransfer, initiateOnlinePayment } from '../api/paymentApi';
import { useToast } from '../../../../components/common/Toast';
import { usePaymentOptions } from '../hooks/usePaymentOptions';
import PaymentMethodModal, { PAYMENT_METHOD_CHOICES } from '../components/PaymentMethodModal';
import BankTransferModal from '../components/BankTransferModal';
import PaymentUnavailableNotice from '../components/PaymentUnavailableNotice';
import { CHECKOUT_ISSUE_REASONS } from '../checkoutIssueConstants';
import { useAuth } from '../../auth/hooks/useAuth';
import { useShippingEstimate } from '../../cart/hooks/useShippingEstimate';
import { formatShippingEstimate, shippingAmountForTotal } from '../../cart/utils/formatShipping';
import { useTaxEstimate, taxAmountForTotal } from '../../cart/hooks/useTaxEstimate';
import TaxEstimateRows from '../../cart/components/TaxEstimateRows';
import { useCurrency } from '../../../currency/useCurrency';
import { useDeliveryPricing } from '../hooks/useDeliveryPricing';


/**
 * Address selection + order placement. POSTs to /api/orders/place-order,
 * which re-validates/re-prices the cart server-side one final time (see
 * orderService.js's createOrderFromCart) - eligibleSubtotal/grandTotal shown
 * here are only an estimate from the cart itself, not guaranteed to match
 * exactly what the placed order comes back with.
 *
 * @param {Array} lineItems
 * @param {number} subtotal
 * @param {number} [totalFreeCashAmount] - Free Cash applied on the cart page.
 * @param {number} [totalDiscountAmount] - Discounts applied on the cart page.
 * @param {boolean} cartLoading
 * @param {string|null} [initialAddressId] - Address already chosen on the cart page.
 * @param {Function} onBack - Back to cart.
 * @param {Function} onPlaced - Called with the new order's _id on success.
 * @param {Function} [onOrderFailed] - Called when placing fails, so the cart is re-read (e.g. a
 *   discount that no longer applies was taken off and the totals changed).
 */
const CheckoutPage = ({
  lineItems = [],
  subtotal: cartSubtotal = 0,
  totalFreeCashAmount: cartFreeCashAmount = 0,
  totalDiscountAmount: cartDiscountAmount = 0,
  cartLoading,
  initialAddressId = null,
  onBack,
  onPlaced,
  onOrderFailed,
}) => {
  // Amounts here are in the store currency; shown in the shopper's (the one the order is charged in).
  const { formatMoney: browsingFormatMoney, currency: browsingCurrency, isInternationalPrice: isBrowsingInternational } = useCurrency();
  const [selectedAddressId, setSelectedAddressId] = useState(initialAddressId);
  // The cart re-priced for the chosen address: with international pricing its
  // country decides local vs international prices and the currency - what the
  // order will actually charge. Until it loads, the cart page's prices show.
  const deliveryPricing = useDeliveryPricing(
    selectedAddressId,
    `${lineItems.length}:${cartSubtotal}:${cartDiscountAmount}:${cartFreeCashAmount}`
  );
  const subtotal = deliveryPricing ? deliveryPricing.subtotal : cartSubtotal;
  const totalDiscountAmount = deliveryPricing ? deliveryPricing.totalDiscountAmount : cartDiscountAmount;
  const totalFreeCashAmount = deliveryPricing ? deliveryPricing.totalFreeCashAmount : cartFreeCashAmount;
  const formatMoney = deliveryPricing ? deliveryPricing.formatMoney : browsingFormatMoney;
  const isRepricedForAddress = !!deliveryPricing
    && (deliveryPricing.isInternationalPrice !== isBrowsingInternational || deliveryPricing.currency?.code !== browsingCurrency?.code);
  const [placing, setPlacing] = useState(false);
  // On its way to the payment gateway's page - the button stays busy until the browser leaves.
  const [redirecting, setRedirecting] = useState(false);
  const toast = useToast();
  const [error, setError] = useState('');
  const { user } = useAuth();
  // What the store offers (COD / pay by QR or bank transfer), from Company Settings.
  const { options: paymentOptions, loading: paymentOptionsLoading, error: paymentOptionsError, reload: reloadPaymentOptions } = usePaymentOptions();
  const [methodModalOpen, setMethodModalOpen] = useState(false);
  const [methodError, setMethodError] = useState('');
  // Set once an order placed with "Pay online" is waiting on the QR / bank details modal.
  const [transferOrder, setTransferOrder] = useState(null);
  // Re-priced whenever the shopper picks a different saved address (location-based
  // methods depend on it). The final amount is still recomputed server-side at placement.
  const { estimate: shippingEstimate } = useShippingEstimate({
    addressId: selectedAddressId,
    refreshKey: `${lineItems.length}:${subtotal}`,
    skip: lineItems.length === 0,
  });
  // Tax for the selected address - the same one the order will be taxed at.
  const { estimate: taxEstimate } = useTaxEstimate({
    addressId: selectedAddressId,
    refreshKey: `${lineItems.length}:${subtotal}`,
    skip: lineItems.length === 0,
  });

  // Together never more than the items are worth (same rule as the server).
  const discountDeduction = Math.min(totalDiscountAmount, subtotal);
  const freeCashDeduction = Math.min(totalFreeCashAmount, subtotal - discountDeduction);

  // Creates the order. Returns the order, or null after showing why it failed.
  const submitOrder = async (setFailure) => {
    setPlacing(true);
    try {
      const result = await placeOrder({ shippingAddressId: selectedAddressId });
      return result.order;
    } catch (err) {
      setFailure(err.message || 'Could not place order');
      onOrderFailed?.();
      return null;
    } finally {
      setPlacing(false);
    }
  };

  const offersCod = paymentOptions?.cod === true;
  const offersOnline = !!paymentOptions?.online;
  // Pay on the payment gateway's page (e.g. Razorpay) - { key, name } or null.
  const gateway = paymentOptions?.gateway || null;
  // No way to pay: the options could not be loaded (so it's unknown whether
  // COD is allowed), or COD is off and there is neither a payment gateway nor
  // bank details to show.
  // The order is blocked - never placed without a payment method.
  const paymentIssueReason = paymentOptionsLoading
    ? null
    : !paymentOptions
      ? CHECKOUT_ISSUE_REASONS.OPTIONS_FAILED
      : !offersCod && !offersOnline && !gateway
        ? CHECKOUT_ISSUE_REASONS.NO_PAYMENT_OPTION
        : null;

  const handlePlaceOrder = async () => {
    if (!selectedAddressId) {
      setError('Please select a shipping address.');
      return;
    }
    setError('');

    // No way to pay - the notice under the button explains it (the server refuses too).
    if (paymentIssueReason) return;

    // Ask how they want to pay before confirming.
    setMethodError('');
    setMethodModalOpen(true);
  };

  const handleConfirmMethod = async (method) => {
    setMethodError('');
    const order = await submitOrder(setMethodError);
    if (!order) return;

    // The order exists now; recording the choice is best effort so a hiccup
    // here never strands a placed order.
    if (method === PAYMENT_METHOD_CHOICES.COD) {
      await selectCashOnDelivery(order._id).catch(() => {});
      setMethodModalOpen(false);
      onPlaced(order._id);
      return;
    }

    // Pay on the gateway's page; it sends the customer back to
    // /checkout/payment-result. If the payment can't be started, the order
    // still exists - its page offers "Pay online" again.
    if (method === PAYMENT_METHOD_CHOICES.GATEWAY) {
      setRedirecting(true);
      try {
        const { redirectUrl } = await initiateOnlinePayment(order._id);
        window.location.assign(redirectUrl);
      } catch (err) {
        setRedirecting(false);
        setMethodModalOpen(false);
        toast.error(`${err.message || 'Could not start the payment.'} Your order is placed - you can pay for it from the order page.`);
        onPlaced(order._id);
      }
      return;
    }

    await selectManualTransfer(order._id).catch(() => {});
    setMethodModalOpen(false);
    setTransferOrder(order);
  };

  if (cartLoading) {
    return (
      <div className="flex justify-center py-24">
        <Spinner size="lg" label="Loading checkout" />
      </div>
    );
  }

  if (lineItems.length === 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <EmptyState
          title="Your cart is empty"
          description="Add something to your cart before checking out."
          action={
            <button
              type="button"
              onClick={onBack}
              className={`px-4 py-2 rounded-full text-sm font-semibold cursor-pointer ${theme.hero.cta}`}
            >
              Back to Cart
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-medium text-slate-500 hover:text-slate-700 cursor-pointer mb-4 sm:mb-6"
      >
        ← Back to cart
      </button>

      <h1 className={`text-xl sm:text-2xl font-bold ${theme.section.heading}`}>Checkout</h1>

      {error && (
        <div className="mt-4 px-3 py-2 rounded-lg text-sm bg-red-50 border border-red-200 text-red-700" role="alert">
          {error}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
        <div className={`md:col-span-2 rounded-xl border p-4 sm:p-5 ${theme.card.background} ${theme.card.border}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-4">Shipping address</h2>
          <AddressPicker selectedId={selectedAddressId} onSelect={setSelectedAddressId} />
        </div>

        <div className={`h-fit rounded-xl border p-4 sm:p-5 ${theme.card.background} ${theme.card.border}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Order Summary</h2>
          {isRepricedForAddress && (
            <p className="mt-3 px-3 py-2 rounded-lg text-xs bg-amber-50 border border-amber-200 text-amber-800" role="status">
              Prices updated for delivery to this address{deliveryPricing.currency?.code ? ` - shown in ${deliveryPricing.currency.code}` : ''}.
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
            <span>Items ({lineItems.reduce((sum, item) => sum + item.quantity, 0)})</span>
            <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(subtotal)}</span>
          </div>
          {shippingEstimate && (
            <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
              <span>Shipping</span>
              <span className="ml-auto min-w-0 wrap-anywhere">{formatShippingEstimate(shippingEstimate, formatMoney)}</span>
            </div>
          )}
          {shippingEstimate?.isShippingPending && (
            <p className="mt-1 text-xs text-slate-400">Shipping price will be manually calculated by admin.</p>
          )}
          {shippingEstimate?.estimatedCountryName && !shippingEstimate.isShippingPending && (
            <p className="mt-1 text-xs text-slate-400">Shipping is estimated for {shippingEstimate.estimatedCountryName}, based on your location.</p>
          )}
          <TaxEstimateRows estimate={taxEstimate} formatMoney={formatMoney} />
          {discountDeduction > 0 && (
            <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-emerald-600">
              <span>Discount</span>
              <span className="ml-auto min-w-0 wrap-anywhere">− {formatMoney(discountDeduction)}</span>
            </div>
          )}
          {freeCashDeduction > 0 && (
            <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-emerald-600">
              <span>Free Cash</span>
              <span className="ml-auto min-w-0 wrap-anywhere">− {formatMoney(freeCashDeduction)}</span>
            </div>
          )}
          <div className="mt-2 pt-3 border-t border-slate-200 flex flex-wrap justify-between gap-x-3 text-base font-bold text-slate-900">
            <span>Estimated total</span>
            <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(subtotal - discountDeduction - freeCashDeduction + shippingAmountForTotal(shippingEstimate) + taxAmountForTotal(taxEstimate))}</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">Discounts and Free Cash are confirmed when the order is placed.</p>
          <button
            type="button"
            onClick={handlePlaceOrder}
            disabled={placing || paymentOptionsLoading || !!paymentIssueReason}
            className={`mt-5 w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer transition-colors duration-150 disabled:opacity-60 ${theme.card.button}`}
          >
            {placing ? 'Placing order...' : 'Place Order'}
          </button>
          {paymentIssueReason && (
            <PaymentUnavailableNotice
              reason={paymentIssueReason}
              errorMessage={paymentOptionsError}
              cartTotal={formatMoney(subtotal - discountDeduction - freeCashDeduction + shippingAmountForTotal(shippingEstimate) + taxAmountForTotal(taxEstimate))}
              itemCount={lineItems.reduce((sum, item) => sum + item.quantity, 0)}
              retrying={paymentOptionsLoading}
              onRetry={reloadPaymentOptions}
            />
          )}
        </div>
      </div>

      <PaymentMethodModal
        isOpen={methodModalOpen}
        codEnabled={offersCod}
        onlineEnabled={offersOnline}
        gateway={gateway}
        placing={placing || redirecting}
        error={methodError}
        onClose={() => setMethodModalOpen(false)}
        onConfirm={handleConfirmMethod}
      />

      <BankTransferModal
        isOpen={!!transferOrder}
        online={paymentOptions?.online}
        order={transferOrder}
        customerName={user?.name}
        onDone={() => onPlaced(transferOrder._id)}
      />
    </div>
  );
};

export default CheckoutPage;
