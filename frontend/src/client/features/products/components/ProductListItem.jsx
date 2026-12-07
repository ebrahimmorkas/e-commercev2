import { useState } from 'react';
import theme from '../../Home/theme/theme';
import QuantityStepper from './QuantityStepper';
import { useCurrency } from '../../../currency/useCurrency';
import { resolveBulkPrice } from '../utils/bulkTier';
import ProductRatingBadge from '../../reviews/components/ProductRatingBadge';

// Prices arrive in the store currency; formatMoney converts to the shopper's.
const formatPrice = (product, formatMoney) => {
  if (product.priceRange) return `${formatMoney(product.priceRange.min)} - ${formatMoney(product.priceRange.max)}`;
  if (typeof product.price === 'number') return formatMoney(product.price);
  return 'Price on request';
};

/**
 * Best (cheapest per-unit) bulk tier, used as the row's headline deal.
 */
const bestBulkTier = (bulkPricing) =>
  bulkPricing.reduce((best, tier) => (!best || tier.price < best.price ? tier : best), null);

const ProductThumb = ({ src, alt }) => {
  const [broken, setBroken] = useState(false);

  return (
    <div className={theme.listCard.imageWrapperLayout}>
      {src && !broken ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          className={theme.listCard.imageLayout}
        />
      ) : (
        <span className={`${theme.card.imageTextLayout} ${theme.card.imageText}`}>{alt}</span>
      )}
    </div>
  );
};

// A small one-line tag rather than a full box: the best tier, and how many more there are.
const BulkPricing = ({ bulkPricing, isApplied }) => {
  const { formatMoney } = useCurrency();
  if (!bulkPricing?.length) return null;
  const deal = bestBulkTier(bulkPricing);
  const moreTiers = bulkPricing.length - 1;

  return (
    <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs text-slate-700 sm:gap-2 sm:px-3 sm:py-1 sm:text-sm">
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-amber-600 sm:text-xs">Bulk</span>
      <span className="truncate">
        {deal.minimumQuantity}+ at {formatMoney(deal.price)}/unit
        {moreTiers > 0 && ` · +${moreTiers} more`}
      </span>
      {isApplied && <span className="shrink-0 font-semibold text-emerald-600">· applied</span>}
    </p>
  );
};

/**
 * Horizontal row alternative to ProductCard - same product data/props, laid
 * out thumbnail-left / details-right for a list view instead of a grid.
 * Independent of ProductCard so grid pages (HomePage, ProductDetailPage's
 * recommendations) stay untouched.
 *
 * @param {Object} props
 * @param {Object} props.product
 * @param {number} [props.quantity] - Current quantity of this product's default size in the cart.
 * @param {Function} [props.onAddToCart]
 * @param {Function} [props.onIncrement]
 * @param {Function} [props.onDecrement]
 * @param {(quantity: number) => void} [props.onSetQuantity] - A quantity typed into the stepper.
 * @param {Function} [props.onOpen] - Called with the product when the row (outside the Add to Cart control) is clicked, to open its detail page.
 */
const ProductListItem = ({ product, quantity = 0, onAddToCart, onIncrement, onDecrement, onSetQuantity, onOpen }) => {
  const { formatMoney } = useCurrency();
  // The stepper's quantity is of the default size, whose price is product.price -
  // so the tier it has reached prices that size live, same as the cart will.
  const bulk = resolveBulkPrice(product.bulkPricing, quantity, product.price);
  return (
    <div
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={() => onOpen?.(product)}
      onKeyDown={(e) => {
        if (onOpen && (e.key === 'Enter' || e.key === ' ')) onOpen(product);
      }}
      className={`${theme.listCard.layout} ${onOpen ? theme.listCard.clickable : ''} ${theme.card.background} ${theme.card.border} ${theme.card.shadow}`}
    >
      <ProductThumb src={product.image} alt={product.name || product.category} />
      <div className={theme.listCard.contentLayout}>
      <div className={theme.listCard.bodyLayout}>
        <p className={`${theme.card.categoryLayout} ${theme.card.category}`}>{product.category}</p>
        <h3 className={`${theme.card.nameLayout} ${theme.card.name} line-clamp-2 sm:line-clamp-3 sm:text-lg sm:font-medium`}>{product.name}</h3>
        <ProductRatingBadge averageRating={product.averageRating} totalReviews={product.totalReviews} className="mt-1" />
        <p className={`${theme.card.priceLayout} ${theme.card.price} sm:text-2xl`}>
          {bulk.isApplied ? formatMoney(bulk.unitPrice) : formatPrice(product, formatMoney)}
          {product.unit && <span className={theme.card.unit}> / {product.unit}</span>}
          {bulk.isApplied && <span className="ml-1.5 text-sm font-normal text-slate-400 line-through">{formatMoney(product.price)}</span>}
        </p>
        <BulkPricing bulkPricing={product.bulkPricing} isApplied={bulk.isApplied} />
      </div>
      <div className={theme.listCard.actionsWrapperLayout}>
        <QuantityStepper
          quantity={quantity}
          inStock={product.inStock}
          maxQuantity={product.stock}
          onAdd={() => onAddToCart?.(product)}
          onIncrement={onIncrement}
          onDecrement={onDecrement}
            onSetQuantity={onSetQuantity}
        />
      </div>
      </div>
    </div>
  );
};

export default ProductListItem;
