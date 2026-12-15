import { useState } from 'react';
import theme from '../../Home/theme/theme';
import Modal from '../../../../components/common/Modal/Modal';
import AddressPicker from '../../address/components/AddressPicker';
import QuantityStepper from '../../products/components/QuantityStepper';
import Spinner from '../../../../components/common/Spinner/Spinner';
import EmptyState from '../../../../components/common/EmptyState/EmptyState';
import { useShippingEstimate } from '../hooks/useShippingEstimate';
import { useCartItemImages } from '../hooks/useCartItemImages';
import { formatShippingEstimate, shippingAmountForTotal } from '../utils/formatShipping';
import { useTaxEstimate, taxAmountForTotal } from '../hooks/useTaxEstimate';
import TaxEstimateRows from '../components/TaxEstimateRows';
import FreeCashPanel from '../components/FreeCashPanel';
import { useFreeCash } from '../hooks/useFreeCash';
import DiscountPanel from '../components/DiscountPanel';
import { useDiscounts } from '../hooks/useDiscounts';
import { useCurrency } from '../../../currency/useCurrency';


// item.sizeName is only the size's category (e.g. "Clothing Size") - the
// actual value the shopper picked (e.g. "S") lives separately in
// labelValue (LABEL-type sizes only; null for MEASURABLE-type).
const formatSize = (item) => (item.labelValue ? `${item.sizeName}: ${item.labelValue}` : item.sizeName);

const CartLineItem = ({ item, image, onIncrement, onDecrement, onSetQuantity, onRemove }) => {
  // unitPrice/originalUnitPrice are in the store currency.
  const { formatMoney } = useCurrency();
  return (
  <div className={`overflow-hidden rounded-xl border ${theme.card.background} ${theme.card.border}`}>
    <div className="flex items-start gap-3 p-3 sm:p-4">
      {/* Fit, not crop (same as the product cards); an empty box holds the place until the picture arrives. */}
      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100">
        {image && <img src={image} alt={item.productName} loading="lazy" className="h-full w-full object-contain" />}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className={`text-sm font-semibold truncate ${theme.card.name}`}>{item.productName}</h3>
        <p className="mt-0.5 text-xs text-slate-500 truncate">
          {item.variantName} · {formatSize(item)}
        </p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm wrap-anywhere">
          <span className={`font-bold ${theme.card.price}`}>{formatMoney(item.unitPrice)}</span>
          {item.isBulkPriceApplied && item.originalUnitPrice > item.unitPrice && (
            <>
              <span className="text-xs text-slate-400 line-through">{formatMoney(item.originalUnitPrice)}</span>
              <span className="text-xs font-semibold text-emerald-600">Bulk price</span>
            </>
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onRemove(item.sizeId)}
        aria-label={`Remove ${item.productName} from cart`}
        className="shrink-0 p-2 -mt-1 -mr-1 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-50 cursor-pointer transition-colors duration-150"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-4 h-4">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>

    {/* Quantity and total have their own strip; the total wraps below the
        quantity when it is too long, so no amount can cover a control. */}
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-slate-50 px-3 py-2.5 sm:px-4 ${theme.card.border}`}>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Qty</span>
        <QuantityStepper
          quantity={item.quantity}
          inStock
          onIncrement={() => onIncrement(item.sizeId)}
          onDecrement={() => onDecrement(item.sizeId)}
          onSetQuantity={(quantity) => onSetQuantity?.(item.sizeId, quantity)}
        />
      </div>
      <p className="ml-auto flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 text-right">
        <span className="text-xs font-medium text-slate-500">Total</span>
        <span className="min-w-0 text-base font-bold text-slate-900 wrap-anywhere">
          {formatMoney(item.unitPrice * item.quantity)}
        </span>
      </p>
    </div>
  </div>
  );
};

/**
 * Storefront cart view: full line-item list with quantity/remove controls
 * and a subtotal summary. Backed by the real cart (see
 * features/cart/hooks/useCart.js) via props, same lifting pattern as
 * ProductDetailPage - App.jsx owns the one useCart() instance.
 *
 * @param {Object} props
 * @param {Array} props.lineItems - Flattened cart line items (see utils/shapeCart.js).
 * @param {number} props.subtotal
 * @param {boolean} props.loading
 * @param {string} [props.error]
 * @param {Function} props.onBack - Called to return to shopping.
 * @param {Function} props.onIncrementItem - Called with a sizeId.
 * @param {Function} props.onDecrementItem - Called with a sizeId.
 * @param {Function} [props.onSetItemQuantity] - Called with a sizeId and a typed quantity.
 * @param {Function} props.onRemoveItem - Called with a sizeId.
 * @param {Function} [props.onCheckout] - Called when "Proceed to Checkout" is clicked.
 * @param {boolean} [props.isAuthenticated] - Saved addresses (and so changing the delivery address) need a login.
 * @param {string|null} [props.addressId] - Saved address the shipping estimate is priced against.
 * @param {Function} [props.onAddressChange] - Called with a saved address _id (or null).
 * @param {Function} [props.reload]
 * @param {Array} [props.appliedFreeCash] - cart.freeCash
 * @param {number} [props.totalFreeCashAmount] - cart.totalFreeCashAmount
 * @param {Function} [props.onCartUpdated] - Called with the cart returned by applying/removing Free Cash.
 * @param {Array} [props.appliedDiscounts] - cart.discounts
 * @param {number} [props.totalDiscountAmount] - cart.totalDiscountAmount
 * @param {Function} [props.onSignIn] - Opens the login modal (a guest can't use discounts or Free Cash).
 */
const CartPage = ({
  lineItems = [],
  subtotal = 0,
  loading,
  error,
  onBack,
  onIncrementItem,
  onDecrementItem,
  onSetItemQuantity,
  onRemoveItem,
  onCheckout,
  isAuthenticated = false,
  addressId = null,
  onAddressChange,
  reload,
  appliedFreeCash = [],
  totalFreeCashAmount = 0,
  appliedDiscounts = [],
  totalDiscountAmount = 0,
  onCartUpdated,
  onSignIn,
}) => {
  const { formatMoney } = useCurrency();
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const itemImages = useCartItemImages(lineItems);
  const itemCount =lineItems.reduce((sum, item) => sum + item.quantity, 0);
  const { estimate: shippingEstimate } = useShippingEstimate({
    addressId,
    refreshKey: `${itemCount}:${subtotal}`,
    skip: lineItems.length === 0,
  });
  const { estimate: taxEstimate } = useTaxEstimate({
    addressId,
    refreshKey: `${itemCount}:${subtotal}`,
    skip: lineItems.length === 0,
  });
  // Each one's eligibility depends on what the other takes off, so both lists
  // refetch whenever either applied total changes.
  const promotionsKey = `${itemCount}:${subtotal}:${isAuthenticated}:${totalDiscountAmount}:${totalFreeCashAmount}`;
  const discounts = useDiscounts({
    refreshKey: promotionsKey,
    skip: lineItems.length === 0,
    onCartUpdated,
  });
  const freeCash = useFreeCash({
    refreshKey: promotionsKey,
    skip: lineItems.length === 0,
    onCartUpdated,
  });
  const deliveringTo = shippingEstimate?.deliveringTo;
  // Together never more than the items are worth (same rule as the server).
  const discountDeduction = Math.min(totalDiscountAmount, subtotal);
  const freeCashDeduction = Math.min(totalFreeCashAmount, subtotal - discountDeduction);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-medium text-slate-500 hover:text-slate-700 cursor-pointer mb-4 sm:mb-6"
      >
        ← Continue shopping
      </button>

      <h1 className={`text-xl sm:text-2xl font-bold ${theme.section.heading}`}>Your Cart</h1>
      {(deliveringTo?.label || isAuthenticated) && (
        <p className="mt-1 text-sm text-slate-500">
          {deliveringTo?.label && (
            <>
              Delivering to: <span className="font-medium text-slate-700">{deliveringTo.addressName ? `${deliveringTo.addressName} - ` : ''}{deliveringTo.label}</span>
            </>
          )}
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => setAddressModalOpen(true)}
              className="ml-2 font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              {deliveringTo?.label ? 'Change' : 'Choose delivery address'}
            </button>
          )}
        </p>
      )}

      <Modal isOpen={addressModalOpen} onClose={() => setAddressModalOpen(false)} title="Delivery address" size="md">
        <AddressPicker selectedId={addressId} onSelect={onAddressChange} />
        <button
          type="button"
          onClick={() => setAddressModalOpen(false)}
          className="mt-4 w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer bg-slate-900 hover:bg-amber-600 text-white transition-colors duration-150"
        >
          Done
        </button>
      </Modal>

      {loading && (
        <div className="flex justify-center py-24">
          <Spinner size="lg" label="Loading cart" />
        </div>
      )}

      {!loading && error && (
        <EmptyState
          title="Couldn't load your cart"
          description={error}
          action={
            <button
              type="button"
              onClick={reload}
              className={`px-4 py-2 rounded-full text-sm font-semibold cursor-pointer ${theme.hero.cta}`}
            >
              Try Again
            </button>
          }
        />
      )}

      {!loading && !error && lineItems.length === 0 && (
        <EmptyState
          title="Your cart is empty"
          description="Add something you love and it'll show up here."
          action={
            <button
              type="button"
              onClick={onBack}
              className={`px-4 py-2 rounded-full text-sm font-semibold cursor-pointer ${theme.hero.cta}`}
            >
              Start Shopping
            </button>
          }
        />
      )}

      {!loading && !error && lineItems.length > 0 && (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
          <div className="h-fit min-w-0 md:col-span-2 space-y-3">
            {lineItems.map((item) => (
              <CartLineItem
                key={item.sizeId}
                item={item}
                image={itemImages[item.sizeId]}
                onIncrement={onIncrementItem}
                onDecrement={onDecrementItem}
                onSetQuantity={onSetItemQuantity}
                onRemove={onRemoveItem}
              />
            ))}
          </div>

          <div className="h-fit min-w-0 space-y-4">
            <DiscountPanel
              key={`${discounts.info ? 'loaded' : 'loading'}|${appliedDiscounts.map((d) => `${d.discountId}:${d.discountAmount}`).join(',')}|${(discounts.info?.discounts || []).filter((d) => !d.isLocked).map((d) => d.discountId).join(',')}`}
              info={discounts.info}
              appliedDiscounts={appliedDiscounts}
              saving={discounts.saving}
              rejections={discounts.rejections}
              onApply={discounts.apply}
              onRemove={discounts.remove}
              onSignIn={onSignIn}
              formatMoney={formatMoney}
            />
            <FreeCashPanel
              key={`${appliedFreeCash.map((f) => `${f.freeCashId}:${f.amountApplied}`).join(',')}|${(freeCash.info?.freeCash || []).filter((f) => !f.isLocked).map((f) => f.freeCashId).join(',')}`}
              info={freeCash.info}
              appliedFreeCash={appliedFreeCash}
              saving={freeCash.saving}
              rejections={freeCash.rejections}
              onApply={freeCash.apply}
              onRemove={freeCash.remove}
              onSignIn={onSignIn}
              formatMoney={formatMoney}
            />
            <div className={`rounded-xl border p-4 sm:p-5 ${theme.card.background} ${theme.card.border}`}>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Order Summary</h2>
              <div className="mt-4 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
                <span>Items ({itemCount})</span>
                <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(subtotal)}</span>
              </div>
              {shippingEstimate && (
                <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
                  <span>Shipping</span>
                  <span className="ml-auto min-w-0 wrap-anywhere">{formatShippingEstimate(shippingEstimate, formatMoney)}</span>
                </div>
              )}
              {shippingEstimate?.isShippingPending && (
                <p className="mt-1 text-xs text-slate-500">Shipping price will be manually calculated by admin.</p>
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
                <span>{shippingEstimate || taxEstimate || discountDeduction > 0 || freeCashDeduction > 0 ? 'Estimated total' : 'Subtotal'}</span>
                <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(subtotal - discountDeduction - freeCashDeduction + shippingAmountForTotal(shippingEstimate) + taxAmountForTotal(taxEstimate))}</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">Discounts, Free Cash and tax are confirmed when the order is placed.</p>
              <button
                type="button"
                onClick={onCheckout}
                className={`mt-5 w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer transition-colors duration-150 ${theme.card.button}`}
              >
                Proceed to Checkout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CartPage;
