import theme from '../theme/theme';
import { GemIcon } from '../icons';
import { useCallback, useEffect, useState } from 'react';
import { getStorefrontProducts } from '../../products/api/productApi';
import { usePagedProducts } from '../../products/hooks/usePagedProducts';
import { DEFAULT_SORT } from '../../products/constants/sortOptions';
import SortSelect from '../../products/components/SortSelect';
import InfiniteProductGrid from '../../products/components/InfiniteProductGrid';
import { useStorefrontBanner } from '../../banners/hooks/useStorefrontBanner';
import { ProductGridSkeleton } from '../../products/components/ProductSkeletons';
import EmptyState from '../../../../components/common/EmptyState/EmptyState';
import CertificateSection from '../components/CertificateSection';
import { useStorefrontCompanySettings } from '../../companySettings/hooks/useStorefrontCompanySettings';

/**
 * Decorative, non-interactive gem shapes floating in 3D behind the hero copy.
 * Purely visual - aria-hidden, and inert under prefers-reduced-motion via CSS.
 */
const FloatingGems = () => (
  <div className={theme.floatingGems.wrapper} aria-hidden="true">
    {theme.floatingGems.items.map((className, index) => (
      <GemIcon key={index} className={className} />
    ))}
  </div>
);

const SLIDE_MS = 1000;

// One banner's picture or clip (`still`: the outgoing layer - a video there must not restart). The first slide sizes the section (full width, natural height
// on phones); from sm it fills the section instead.
const BannerMedia = ({ banner, className, isRotating, onEnded, still = false }) =>
  banner.video ? (
    <video
      key={banner._id || banner.video}
      className={className}
      src={banner.video}
      autoPlay={!still}
      muted
      loop={!still && !isRotating}
      onEnded={isRotating && !still ? onEnded : undefined}
      playsInline
      preload={still ? 'metadata' : undefined}
    />
  ) : (
    <img key={banner._id || banner.image} className={className} src={banner.image} alt={banner.name || 'Banner'} />
  );

/**
 * The hero banner. When the slide changes (rotation or a dot click) the new one fades in with a
 * soft zoom while the previous fades out underneath it, instead of cutting instantly. With
 * several banners, dots under the hero show the position and jump to a slide.
 */
const BannerStage = ({ banner, isRotating, next, goTo, count, activeIndex }) => {
  const [shown, setShown] = useState(banner);
  const [leaving, setLeaving] = useState(null);
  const [animate, setAnimate] = useState(false);

  // Adjusting state during render (not in an effect): the slide on screen moved on, so keep the
  // old one around as the outgoing layer for the length of the transition.
  const bannerKey = banner._id || banner.image || banner.video;
  const shownKey = shown._id || shown.image || shown.video;
  if (bannerKey !== shownKey) {
    setLeaving(shown);
    setShown(banner);
    setAnimate(true);
  }

  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => setLeaving(null), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const mediaClass = 'block w-full h-auto sm:h-full sm:object-cover';
  return (
    <section className="relative w-full sm:h-screen overflow-hidden sm:bg-slate-900">
      {leaving && (
        <div className="absolute inset-0 z-0 animate-banner-out" aria-hidden="true">
          <BannerMedia banner={leaving} className="h-full w-full object-cover" isRotating={isRotating} still />
        </div>
      )}
      {/* Keyed by the slide so the fade-in restarts on EVERY change, not just the first. On sm+ it
          fills the section (the section has a fixed height); on phones it is in flow and sets the
          section's height from the picture. */}
      <div key={shownKey} className={`relative z-10 sm:absolute sm:inset-0 ${animate ? 'animate-banner-in' : ''}`}>
        <BannerMedia banner={shown} className={mediaClass} isRotating={isRotating} onEnded={next} />
      </div>

      {isRotating && count > 1 && (
        <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-2 sm:bottom-6" role="tablist" aria-label="Banners">
          {Array.from({ length: count }, (_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === activeIndex}
              aria-label={`Show banner ${i + 1}`}
              onClick={() => goTo(i)}
              className={`h-2 rounded-full cursor-pointer transition-all duration-300 ${
                i === activeIndex ? 'w-6 bg-white' : 'w-2 bg-white/50 hover:bg-white/80'
              }`}
            />
          ))}
        </div>
      )}
    </section>
  );
};

/**
 * Client-facing storefront landing page: hero banner + every product in one infinite-scroll grid.
 *
 * @param {Object} props
 * @param {Function} [props.onAddToCart] - Called with the selected product when "Add to Cart" is clicked.
 * @param {Function} [props.onProductClick] - Called with the selected product when its card is opened.
 * @param {Object} [props.cartItems] - Map of cart-item id -> quantity, keyed by each product's default size id.
 * @param {Function} [props.onIncrementItem] - Called with a cart-item id to increase its quantity.
 * @param {Function} [props.onDecrementItem] - Called with a cart-item id to decrease (or remove) its quantity.
 * @param {Function} [props.onSetItemQuantity] - Called with a cart-item id and a typed quantity.
 *  */
const HomePage = ({ onAddToCart, onProductClick, cartItems = {}, onIncrementItem, onDecrementItem, onSetItemQuantity }) => {
  const [sort, setSort] = useState(DEFAULT_SORT);
  const fetchPage = useCallback((page) => getStorefrontProducts({ page, sort }), [sort]);
  // One page at a time as the user scrolls (see InfiniteProductGrid) - never the whole catalogue at once.
  const { products, total, hasMore, loading, loadingMore, error, loadMoreError, loadMore, reload } = usePagedProducts({
    fetchPage,
    resetKey: `home|${sort}`,
  });

  const scrollToProducts = () => document.getElementById('all-products')?.scrollIntoView({ behavior: 'smooth' });
  const { banner, loading: bannerLoading, isRotating, next: nextBanner, goTo: goToBanner, count: bannerCount, activeIndex: activeBanner } = useStorefrontBanner();
  const { companySettings } = useStorefrontCompanySettings();
  const companyName = (companySettings?.companyName || '').trim();

  return (
    <div className={theme.page.background}>
      {bannerLoading ? (
        // Hold a blank placeholder the same size as the eventual hero until
        // we know what to show - otherwise the static fallback hero (or the
        // wrong banner) paints for a frame first and gets swapped out once
        // the fetch resolves, flashing on every load.
        <section className="relative w-full aspect-video sm:aspect-auto sm:h-screen overflow-hidden bg-slate-900" />
      ) : banner?.video || banner?.image ? (
        <BannerStage banner={banner} isRotating={isRotating} next={nextBanner} goTo={goToBanner} count={bannerCount} activeIndex={activeBanner} />
      ) : (
        // No banner (none uploaded, or the banner/settings request failed): a navy hero with the
        // company name. Every failure path lands here, so shoppers never see an empty or
        // broken banner - and the heading has a hardcoded fallback if the name itself is missing.
        <section className={`${theme.hero.section} ${theme.hero.background} sm:py-32`}>
          <FloatingGems />
          <div className={theme.hero.container}>
            <h1
              className="text-4xl sm:text-6xl font-bold tracking-tight text-white"
            >
              {companyName || 'Welcome to our store'}
            </h1>
            <button type="button" onClick={scrollToProducts} className={`${theme.hero.ctaLayout} ${theme.hero.cta}`}>
              <span className={theme.hero.ctaShine} />
              <span className={theme.hero.ctaLabel}>Shop Now</span>
            </button>
          </div>
        </section>
      )}

      <CertificateSection />

      <section id="all-products" className={`${theme.section.wrapper} scroll-mt-20`}>
        <div className={theme.section.toolbar}>
          <div className={theme.section.toolbarHeading}>
            <h2 className={`${theme.section.headingLayout} ${theme.section.heading}`}>All Products</h2>
            {!loading && !error && total > 0 && (
              <p className={`${theme.section.subheadingLayout} ${theme.section.subheading}`}>
                {total.toLocaleString('en-IN')} product{total === 1 ? '' : 's'}
              </p>
            )}
          </div>
          <div className={theme.section.toolbarSort}>
            <SortSelect value={sort} onChange={setSort} disabled={loading} />
          </div>
        </div>
        {loading && <ProductGridSkeleton count={9} />}

        {!loading && error && (
          <EmptyState
            title="Couldn't load products"
            description={error}
            action={
              <button
                type="button"
                onClick={reload}
                className={`${theme.hero.ctaSecondaryLayout} ${theme.hero.cta}`}
              >
                Try Again
              </button>
            }
          />
        )}

        {!loading && !error && products.length === 0 && (
          <EmptyState title="No products yet" description="Check back soon - new stock is added regularly." />
        )}

        {!loading && !error && products.length > 0 && (
          <InfiniteProductGrid
            products={products}
            total={total}
            hasMore={hasMore}
            loadingMore={loadingMore}
            loadMoreError={loadMoreError}
            loadMore={loadMore}
            cartItems={cartItems}
            onAddToCart={onAddToCart}
            onProductClick={onProductClick}
            onIncrementItem={onIncrementItem}
            onDecrementItem={onDecrementItem}
            onSetItemQuantity={onSetItemQuantity}
          />
        )}
      </section>
    </div>
  );
};

export default HomePage;
