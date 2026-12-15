import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import theme from '../../Home/theme/theme';
import { useStorefrontProductDetail } from '../hooks/useStorefrontProductDetail';
import { useRecommendedProducts } from '../hooks/useRecommendedProducts';
import QuantityStepper from '../components/QuantityStepper';
import ProductCard from '../components/ProductCard';
import Spinner from '../../../../components/common/Spinner/Spinner';
import StatusErrorPage from '../../../components/errors/StatusErrorPage';
import { useCurrency } from '../../../currency/useCurrency';
import { resolveBulkPrice } from '../utils/bulkTier';
import { buildSizeGallery } from '../utils/shapeProduct';
import { useSwipe } from '../hooks/useSwipe';
import { useHoverZoom } from '../hooks/useHoverZoom';
import ImageViewer from '../components/ImageViewer';
import { useReviewSettings } from '../../reviews/hooks/useReviewSettings';
import ProductReviewsSection from '../../reviews/components/ProductReviewsSection';
import { StarRating } from '../../reviews/components/StarRating';

const PlayIcon = () => (
  <svg className="w-6 h-6 text-white drop-shadow" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8 5.14v13.72a1 1 0 001.52.85l10.6-6.86a1 1 0 000-1.7L9.52 4.29A1 1 0 008 5.14z" />
  </svg>
);

const pickDefaultVariant = (variants) => variants.find((v) => v.isDefaultVariant) || variants[0] || null;
const pickDefaultSize = (variant) =>
  variant?.sizes.find((s) => s.isDefaultSize) || variant?.sizes[0] || null;

const formatPolicy = (label, policy) => {
  if (!policy?.isAvailable) return null;
  const duration = policy.duration
    ? `${policy.duration} ${policy.durationType?.toLowerCase() || ''}`.trim()
    : null;
  return duration ? `${label} (${duration})` : label;
};

const BulkPricingTable = ({ bulkPricing, activeTier }) => {
  const { formatMoney } = useCurrency();
  if (!bulkPricing?.length) return null;
  return (
    <div className={`mt-6 rounded-xl overflow-hidden ${theme.card.bulkBackground}`}>
      <p className={`px-4 pt-3 text-xs font-bold tracking-wide uppercase ${theme.card.bulkLabel}`}>
        Bulk Pricing
      </p>
      <table className="w-full text-sm mt-1">
        <thead>
          <tr className="text-left text-slate-500 text-xs">
            <th className="px-4 py-1.5 font-medium">Quantity</th>
            <th className="px-4 py-1.5 font-medium">Price / unit</th>
          </tr>
        </thead>
        <tbody>
          {bulkPricing.map((tier, i) => (
            <tr key={i} className={`border-t border-amber-200/60 ${tier === activeTier ? 'bg-amber-100' : ''}`}>
              <td className={`px-4 py-2 ${theme.card.bulkText}`}>
                {tier.minimumQuantity} - {tier.maximumQuantity}
                {tier === activeTier && <span className="ml-2 text-xs font-semibold text-emerald-600">Applied</span>}
              </td>
              <td className={`px-4 py-2 font-semibold ${theme.card.price}`}>{formatMoney(tier.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * Storefront product detail page: full variant/color + size picker, bulk
 * pricing table, description/disclaimer, and policy badges for one product.
 * Image treatment matches ProductCard - fit-whole-image, never cropped.
 *
 * @param {Object} props
 * @param {string} props.productId - Mongo _id of the product to load.
 * @param {Function} [props.onBack] - Called when the shopper wants to return to the grid.
 * @param {Function} [props.onAddToCart] - Called with { product, variant, size } to add the selected size to the cart.
 * @param {Object} [props.cartItems] - Map of cart-item id (size id) -> quantity.
 * @param {Function} [props.onIncrementItem] - Called with a cart-item id to increase its quantity.
 * @param {Function} [props.onDecrementItem] - Called with a cart-item id to decrease (or remove) its quantity.
 * @param {Function} [props.onSetItemQuantity] - Called with a cart-item id and a typed quantity.
 * @param {Function} [props.onProductClick] - Called with a recommended product's card shape when it's opened.
 * @param {Function} [props.onRecommendedAddToCart] - Called with a recommended product's card shape on its own Add to Cart.
 * @param {Function} [props.onSignIn] - Opens the login modal (a guest wanting to write a review).
 */
const ProductDetailPage = ({
  productId,
  onBack,
  onAddToCart,
  cartItems = {},
  onIncrementItem,
  onDecrementItem,
  onSetItemQuantity,
  onProductClick,
  onRecommendedAddToCart,
  onSignIn,
}) => {
  const { formatMoney } = useCurrency();
  const { settings: reviewSettings, showReviews } = useReviewSettings();
  // Kept current by the reviews section, so the header rating updates right
  // after the customer posts or edits a review.
  // Tagged with the product it belongs to, so moving to another product never
  // shows the previous one's rating.
  const [ratingSummary, setRatingSummary] = useState(null);
  const handleSummaryChange = useCallback((summary) => setRatingSummary({ productId, summary }), [productId]);
  const liveSummary = ratingSummary?.productId === productId ? ratingSummary.summary : null;
  const { product, loading, error, statusCode, reload } = useStorefrontProductDetail(productId);
  const { products: recommendedProducts } = useRecommendedProducts(product?.recommendedProducts);
  const [selectedVariantId, setSelectedVariantId] = useState(null);
  const [selectedSizeId, setSelectedSizeId] = useState(null);
  const [activeImage, setActiveImage] = useState(null);
  const [imageBroken, setImageBroken] = useState(false);

  // Re-derive the default variant/size selection whenever a *different*
  // product finishes loading - adjusting state during render (React's
  // documented pattern for this) instead of an effect, since this only
  // needs to happen once per product, not after every render.
  const [selectionForProductId, setSelectionForProductId] = useState(null);
  if (product && product.id !== selectionForProductId) {
    const defaultVariant = pickDefaultVariant(product.variants);
    setSelectionForProductId(product.id);
    setSelectedVariantId(defaultVariant?.id || null);
    setSelectedSizeId(pickDefaultSize(defaultVariant)?.id || null);
  }

  const selectedVariant = useMemo(
    () => product?.variants.find((v) => v.id === selectedVariantId) || null,
    [product, selectedVariantId]
  );
  const selectedSize = useMemo(
    () => selectedVariant?.sizes.find((s) => s.id === selectedSizeId) || null,
    [selectedVariant, selectedSizeId]
  );

  // Images and videos together - see buildSizeGallery for the order.
  const videoGallery = product?.videoGallery;
  const gallery = useMemo(() => buildSizeGallery(selectedSize, videoGallery), [selectedSize, videoGallery]);
  const isVideoAutoplayOn = videoGallery?.autoplay !== false;

  // Same render-time adjustment for the gallery, keyed on the size actually
  // showing it rather than the gallery array (a new array every render would
  // otherwise re-trigger this on every keystroke/interaction elsewhere).
  const [activeImageForSizeId, setActiveImageForSizeId] = useState(null);
  if (selectedSizeId !== activeImageForSizeId) {
    setActiveImageForSizeId(selectedSizeId);
    setActiveImage(gallery[0]?.url || null);
    setImageBroken(false);
  }
  // The gallery item on show is tracked by its url (an image and a video never share one).
  const activeItemType = gallery.find((item) => item.url === activeImage)?.type || 'image';

  // Previous / next gallery item (wraps around) - swipe/drag and ←/→ keys.
  const showRelative = useCallback(
    (step) => {
      if (gallery.length < 2) return;
      const current = gallery.findIndex((item) => item.url === activeImage);
      const next = (current + step + gallery.length) % gallery.length;
      setActiveImage(gallery[next].url);
      setImageBroken(false);
    },
    [gallery, activeImage]
  );

  const { slideRef, stepWithSlide, swipeHandlers } = useSwipe(showRelative, gallery.length > 1);

  // Hover zoom (mouse only): a lens over the image and a magnified pane beside it.
  const { zoom, zoomHandlers } = useHoverZoom(!!activeImage && !imageBroken && activeItemType === 'image');

  const selectGalleryItem = (url) => {
    if (url === activeImage) return;
    setActiveImage(url);
    setImageBroken(false);
  };

  // Touch screens: tapping the picture (a tap, not a swipe) opens it full screen.
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const closeViewer = useCallback(() => setIsViewerOpen(false), []);
  const tapStart = useRef(null);
  const handleFrameClick = (e) => {
    const start = tapStart.current;
    tapStart.current = null;
    if (!start || e.target.closest('button') || e.target.tagName === 'VIDEO') return;
    if (Math.abs(e.clientX - start.x) > 8 || Math.abs(e.clientY - start.y) > 8) return;
    if (!window.matchMedia('(hover: none), (pointer: coarse)').matches) return;
    if (activeImage && !imageBroken && activeItemType === 'image') setIsViewerOpen(true);
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      stepWithSlide(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepWithSlide]);

  const handleSelectVariant = (variant) => {
    setSelectedVariantId(variant.id);
    setSelectedSizeId(pickDefaultSize(variant)?.id || null);
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Spinner size="lg" label="Loading product" />
      </div>
    );
  }

  if (error) {
    return <StatusErrorPage statusCode={statusCode} message={error} onRetry={reload} onGoHome={onBack} />;
  }

  if (!product) return null;

  // Price at the quantity already in the cart, so it updates live as the
  // shopper steps the quantity - same tier rule the cart charges.
  const quantityInCart = selectedSize ? cartItems[selectedSize.id] || 0 : 0;
  const bulk = resolveBulkPrice(selectedSize?.bulkPricing, quantityInCart, selectedSize?.price);

  const discountPct =
    selectedSize?.cancelledPrice && selectedSize.cancelledPrice > selectedSize.price
      ? Math.round((1 - selectedSize.price / selectedSize.cancelledPrice) * 100)
      : null;

  const policies = [
    formatPolicy('Warranty', selectedSize?.warranty),
    formatPolicy('Returns', selectedSize?.return),
    formatPolicy('Exchange', selectedSize?.exchange),
  ].filter(Boolean);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <button
        type="button"
        onClick={onBack}
        className="text-sm font-medium text-slate-500 hover:text-slate-700 cursor-pointer mb-6"
      >
        ← Back to shop
      </button>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
        <div className="relative">
          <div
            {...swipeHandlers}
            onPointerDown={(e) => {
              tapStart.current = { x: e.clientX, y: e.clientY };
              swipeHandlers.onPointerDown(e);
            }}
            onClick={handleFrameClick}
            onPointerMove={(e) => {
              swipeHandlers.onPointerMove(e);
              zoomHandlers.onPointerMove(e);
            }}
            onPointerLeave={zoomHandlers.onPointerLeave}
            className={`relative aspect-square overflow-hidden rounded-xl select-none [touch-action:pan-y_pinch-zoom] ${
              zoom ? 'cursor-crosshair' : gallery.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''
            } ${theme.card.imageBackground}`}
          >
            <div ref={slideRef} className="w-full h-full flex items-center justify-center">
              {activeImage && !imageBroken && activeItemType === 'video' ? (
                // Browsers only autoplay muted videos, so an autoplaying one starts muted.
                <video
                  key={activeImage}
                  src={activeImage}
                  controls
                  playsInline
                  autoPlay={isVideoAutoplayOn}
                  muted={isVideoAutoplayOn}
                  preload="metadata"
                  onError={() => setImageBroken(true)}
                  className="w-full h-full object-contain bg-black"
                />
              ) : activeImage && !imageBroken ? (
                <img
                  src={activeImage}
                  alt={product.name}
                  draggable={false}
                  data-zoomable
                  onError={() => setImageBroken(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <span className={`text-sm font-bold tracking-widest uppercase ${theme.card.imageText}`}>
                  {product.category}
                </span>
              )}
            </div>
            {zoom && (
              <div
                aria-hidden="true"
                className="absolute z-10 pointer-events-none border border-slate-400/70 bg-white/35"
                style={{ left: zoom.lens.left, top: zoom.lens.top, width: zoom.lens.width, height: zoom.lens.height }}
              />
            )}
          </div>
          {isViewerOpen && (
            <ImageViewer
              gallery={gallery}
              activeUrl={activeImage}
              alt={product.name}
              onSelect={selectGalleryItem}
              onStep={showRelative}
              onClose={closeViewer}
            />
          )}
          {/* The magnified view sits over the product details column, level with the image (desktop only). */}
          {zoom && (
            <div
              aria-hidden="true"
              className="hidden md:block absolute top-0 z-30 pointer-events-none rounded-xl border border-slate-200 bg-white bg-no-repeat shadow-xl"
              style={{
                left: 'calc(100% + 2.5rem)',
                width: zoom.pane.width,
                height: zoom.pane.height,
                backgroundImage: `url("${String(activeImage).replace(/"/g, '%22')}")`,
                backgroundSize: `${zoom.background.width}px ${zoom.background.height}px`,
                backgroundPosition: `${zoom.background.x}px ${zoom.background.y}px`,
              }}
            />
          )}
          {gallery.length > 1 && (
            <div className="mt-3 flex gap-2 flex-wrap">
              {gallery.map((item, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={item.type === 'video' ? 'Play video' : 'Show image'}
                  // Pointing at a thumbnail shows it straight away (mouse); a click/tap still works.
                  onMouseEnter={() => selectGalleryItem(item.url)}
                  onClick={() => selectGalleryItem(item.url)}
                  className={`relative w-16 h-16 rounded-lg overflow-hidden border-2 cursor-pointer ${
                    activeImage === item.url ? 'border-amber-500' : 'border-transparent'
                  } ${theme.card.imageBackground}`}
                >
                  {item.type === 'video' ? (
                    <>
                      <video src={item.url} preload="metadata" muted playsInline className="w-full h-full object-cover bg-black pointer-events-none" />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                        <PlayIcon />
                      </span>
                    </>
                  ) : (
                    <img src={item.url} alt="" className="w-full h-full object-contain" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <p className={`text-xs font-semibold tracking-wide uppercase ${theme.card.category}`}>
            {product.category}
          </p>
          <h1 className={`mt-1 text-2xl font-bold ${theme.card.name}`}>{product.name}</h1>
          {showReviews && (() => {
            const average = liveSummary?.averageRating ?? product.averageRating;
            const count = liveSummary?.totalReviews ?? product.totalReviews;
            return (
              <button
                type="button"
                onClick={() => document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="mt-1.5 flex items-center gap-1.5 text-sm text-slate-600 hover:text-amber-700 cursor-pointer"
              >
                {count > 0 ? (
                  <>
                    <StarRating value={average} size="sm" />
                    <span className="font-medium text-slate-800">{average.toFixed(1)}</span>
                    <span className="hover:underline">({count} {count === 1 ? 'rating' : 'ratings'})</span>
                  </>
                ) : (
                  <span className="hover:underline">Be the first to review this product</span>
                )}
              </button>
            );
          })()}
          {/* Not sent when the vendor has hidden the product code. */}
          {product.productCode && <p className="mt-1 text-xs text-slate-400">{product.productCode}</p>}

          {product.variants.length > 1 && (
            <div className="mt-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Color</p>
              <div className="flex gap-2 flex-wrap">
                {product.variants.map((variant) => (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => handleSelectVariant(variant)}
                    className={`px-3.5 py-1.5 rounded-full text-sm font-medium border cursor-pointer transition-colors duration-150 ${
                      variant.id === selectedVariantId
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'border-slate-300 text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {variant.displayName || variant.color}
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedVariant && selectedVariant.sizes.length > 0 && (
            <div className="mt-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Size</p>
              <div className="flex gap-2 flex-wrap">
                {selectedVariant.sizes.map((size) => (
                  <button
                    key={size.id}
                    type="button"
                    disabled={size.stock <= 0}
                    onClick={() => setSelectedSizeId(size.id)}
                    className={`px-3.5 py-1.5 rounded-full text-sm font-medium border transition-colors duration-150 ${
                      size.stock <= 0
                        ? 'border-slate-200 text-slate-300 cursor-not-allowed line-through'
                        : size.id === selectedSizeId
                        ? 'bg-slate-900 border-slate-900 text-white cursor-pointer'
                        : 'border-slate-300 text-slate-700 hover:border-slate-400 cursor-pointer'
                    }`}
                  >
                    {size.labelValue || size.sizeName}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-6 flex items-baseline gap-2">
            <span className={`text-2xl font-bold ${theme.card.price}`}>{typeof bulk.unitPrice === 'number' ? formatMoney(bulk.unitPrice) : '—'}</span>
            {bulk.isApplied && (
              <>
                <span className="text-base text-slate-400 line-through">{formatMoney(selectedSize.price)}</span>
                <span className="text-sm font-semibold text-emerald-600">Bulk price</span>
              </>
            )}
            {!bulk.isApplied && discountPct && (
              <>
                <span className="text-base text-slate-400 line-through">{formatMoney(selectedSize.cancelledPrice)}</span>
                <span className="text-sm font-semibold text-green-600">{discountPct}% off</span>
              </>
            )}
          </div>

          <p className={`mt-1 text-sm ${selectedSize?.stock > 0 ? 'text-green-600' : 'text-red-500'}`}>
            {selectedSize?.stock > 0 ? `In stock (${selectedSize.stock} available)` : 'Out of stock'}
          </p>

          {selectedSize?.excludeText && (
            <p className="mt-2 text-xs px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700">
              {selectedSize.excludeText}
            </p>
          )}

          <div className="mt-5 sm:w-64">
            <QuantityStepper
              size="lg"
              quantity={selectedSize ? cartItems[selectedSize.id] || 0 : 0}
              inStock={selectedSize?.stock > 0}
              maxQuantity={selectedSize?.stock}
              onAdd={() => onAddToCart?.({ product, variant: selectedVariant, size: selectedSize })}
              onIncrement={() => onIncrementItem?.(selectedSize.id)}
              onDecrement={() => onDecrementItem?.(selectedSize.id)}
              onSetQuantity={(quantity) => onSetItemQuantity?.(selectedSize.id, quantity)}
            />
          </div>

          <BulkPricingTable bulkPricing={selectedSize?.bulkPricing} activeTier={bulk.tier} />

          {policies.length > 0 && (
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-slate-500">
              {policies.map((p) => (
                <li key={p}>✓ {p}</li>
              ))}
            </ul>
          )}

          {selectedSize?.description?.length > 0 && (
            <dl className="mt-6 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
              {selectedSize.description.map((entry, i) => (
                <div key={i} className="contents">
                  <dt className="text-slate-500">{entry.key}</dt>
                  <dd className="text-slate-800">{entry.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {selectedSize?.disclaimer?.length > 0 && (
            <ul className="mt-4 text-xs text-slate-400 list-disc pl-4 space-y-0.5">
              {selectedSize.disclaimer.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <ProductReviewsSection
        productId={product.id}
        productName={product.name}
        settings={reviewSettings}
        onSignIn={onSignIn}
        onSummaryChange={handleSummaryChange}
      />

      {recommendedProducts.length > 0 && (
        <div className="mt-16">
          <h2 className={`text-lg font-bold ${theme.section.heading}`}>You May Also Like</h2>
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 sm:gap-6">
            {recommendedProducts.map((recommended) => {
              const itemId = recommended.sizeId || recommended.id;
              return (
                <ProductCard
                  key={recommended.id}
                  product={recommended}
                  quantity={cartItems[itemId] || 0}
                  onAddToCart={onRecommendedAddToCart}
                  onOpen={onProductClick}
                  onIncrement={() => onIncrementItem?.(itemId)}
                  onDecrement={() => onDecrementItem?.(itemId)}
                  onSetQuantity={(quantity) => onSetItemQuantity?.(itemId, quantity)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductDetailPage;
