import { useEffect, useState } from 'react';
import theme from '../../Home/theme/theme';
import ProductGrid from './ProductGrid';
import ProductListItem from './ProductListItem';
import { ProductGridSkeleton, ProductListSkeleton } from './ProductSkeletons';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';

const formatCount = (value) => value.toLocaleString('en-IN');

/**
 * A product grid that loads the next page as the user scrolls: skeleton cards
 * show where the next products will appear, a failed page offers a retry, and
 * a floating "Footer" button keeps the page footer reachable however long the
 * list gets (see useInfiniteScroll), with a centred "back to top" arrow that appears only while scrolling up.
 *
 * Takes the result of usePagedProducts, plus the usual cart props. `view` is
 * 'grid' (cards, the default) or 'list' (one row per product, as on category pages).
 */
const InfiniteProductGrid = ({
  products,
  total,
  hasMore,
  loadingMore,
  loadMoreError,
  loadMore,
  cartItems,
  onAddToCart,
  onProductClick,
  onIncrementItem,
  onDecrementItem,
  onSetItemQuantity,
  view = 'grid',
}) => {
  // A failed page stops auto-loading (else it would retry in a tight loop) until the user taps Try again.
  const { sentinelRef, footerInView, jumpToFooter } = useInfiniteScroll({
    onLoadMore: loadMore,
    itemCount: products.length,
    enabled: hasMore && !loadMoreError,
  });

  // Both floating buttons are transient: "Top" appears only while the shopper is scrolling UP
  // (and is already a bit down the page), "Footer" only while scrolling DOWN. Each hides again
  // as soon as the direction flips or scrolling pauses for a moment.
  const [scrollDir, setScrollDir] = useState(null); // 'up' | 'down' | null
  useEffect(() => {
    let lastY = window.scrollY;
    let hideTimer;
    const show = (dir) => {
      setScrollDir(dir);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setScrollDir(null), 2500);
    };
    const onScroll = () => {
      const y = window.scrollY;
      if (y < lastY - 4 && y > 300) show('up');
      else if (y > lastY + 4) show('down');
      else if (y <= 300) setScrollDir(null);
      if (Math.abs(y - lastY) > 4) lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      clearTimeout(hideTimer);
    };
  }, []);
  const scrollingUp = scrollDir === 'up';
  const scrollingDown = scrollDir === 'down';

  return (
    <>
      {view === 'list' ? (
        <div className="flex flex-col gap-3 sm:gap-4">
          {products.map((product) => {
            const itemId = product.sizeId || product.id;
            return (
              <ProductListItem
                key={product.id}
                product={product}
                quantity={cartItems[itemId] || 0}
                onAddToCart={onAddToCart}
                onOpen={onProductClick}
                onIncrement={() => onIncrementItem?.(itemId)}
                onDecrement={() => onDecrementItem?.(itemId)}
                onSetQuantity={(quantity) => onSetItemQuantity?.(itemId, quantity)}
              />
            );
          })}
        </div>
      ) : (
        <ProductGrid
          products={products}
          cartItems={cartItems}
          onAddToCart={onAddToCart}
          onProductClick={onProductClick}
          onIncrementItem={onIncrementItem}
          onDecrementItem={onDecrementItem}
          onSetItemQuantity={onSetItemQuantity}
        />
      )}

      {loadingMore && (
        <div className="mt-4 sm:mt-6">
          {view === 'list' ? (
            <ProductListSkeleton count={3} label="Loading more products" />
          ) : (
            <ProductGridSkeleton count={6} label="Loading more products" />
          )}
        </div>
      )}

      <div ref={sentinelRef} className="mt-8 flex flex-col items-center gap-3 text-center" aria-live="polite">
        {loadMoreError && <p className="text-sm text-red-600">{loadMoreError}</p>}
        {hasMore && !loadingMore && (loadMoreError || footerInView) && (
          // Manual fallback: shown after a failed page, or while loading is paused because the footer is on screen.
          <button
            type="button"
            onClick={loadMore}
            className={`${theme.hero.ctaSecondaryLayout} ${theme.card.button} px-8 py-2.5`}
          >
            {loadMoreError ? 'Try again' : `Load more (${formatCount(products.length)} of ${formatCount(total)})`}
          </button>
        )}
        {!hasMore && products.length > 0 && (
          <p className="text-xs text-slate-400">You've seen all {formatCount(total)} products.</p>
        )}
      </div>

      <div
        className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-30 print:hidden transition-all duration-300 ${
          scrollingUp ? 'opacity-95' : 'pointer-events-none translate-y-2 opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-lg text-slate-900 shadow-md cursor-pointer hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-900"
          aria-label="Back to top"
          title="Back to top"
        >
          &uarr;
        </button>
      </div>

      {hasMore && !footerInView && scrollingDown && (
        <div className="fixed bottom-5 right-3 sm:right-5 z-30 print:hidden">
          <button
            type="button"
            onClick={jumpToFooter}
            className="rounded-full bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg cursor-pointer hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-900"
            aria-label="Jump to the page footer"
          >
            Footer &darr;
          </button>
        </div>
      )}
    </>
  );
};

export default InfiniteProductGrid;
