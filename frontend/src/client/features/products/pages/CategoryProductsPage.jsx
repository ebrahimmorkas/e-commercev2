import { useState } from 'react';
import theme from '../../Home/theme/theme';
import { useStorefrontProductsByCategory } from '../hooks/useStorefrontProductsByCategory';
import InfiniteProductGrid from '../components/InfiniteProductGrid';
import { ProductListSkeleton } from '../components/ProductSkeletons';
import SortSelect from '../components/SortSelect';
import EmptyState from '../../../../components/common/EmptyState/EmptyState';
import StatusErrorPage from '../../../components/errors/StatusErrorPage';

/**
 * Storefront product listing for one category (and its active
 * sub-categories - see backend/services/productService.js
 * fetchProductsByCategoryForClient). Reached via the Navbar's Shop mega-menu,
 * which opens this in a new tab at /category/:id rather than navigating the
 * current tab. Loads a page at a time as you scroll (with Top / Footer arrows), so a big
 * category never blocks the page or the footer.
 */
const CategoryProductsPage = ({
  categoryId,
  onProductClick,
  cartItems = {},
  onAddToCart,
  onIncrementItem,
  onDecrementItem,
  onSetItemQuantity,
  onGoHome,
}) => {
  const [sort, setSort] = useState('featured');
  const { products, total, hasMore, categoryName, loading, loadingMore, error, statusCode, loadMoreError, loadMore, reload } =
    useStorefrontProductsByCategory(categoryId, sort);

  if (!loading && error) {
    return <StatusErrorPage statusCode={statusCode} message={error} onRetry={reload} onGoHome={onGoHome} />;
  }

  return (
    <div className={theme.page.background}>
      <section className={theme.section.wrapper}>
        <div className={theme.section.toolbar}>
          <div className={theme.section.toolbarHeadingStacked}>
            <h1 className={`${theme.section.headingLayout} ${theme.section.heading}`}>
              {categoryName || (loading ? 'Loading...' : 'Category')}
            </h1>
            <p className={`${theme.section.subheadingLayout} ${theme.section.subheading}`} aria-live="polite">
              {loading ? 'Loading products...' : `${total.toLocaleString('en-IN')} product${total === 1 ? '' : 's'}`}
            </p>
          </div>
          <div className={theme.section.toolbarSortChips}>
            <SortSelect chips value={sort} onChange={setSort} disabled={loading} />
          </div>
        </div>

        {loading && <ProductListSkeleton count={6} />}

        {!loading && !error && products.length === 0 && (
          <EmptyState title="No products in this category" description="Check back soon - new stock is added regularly." />
        )}

        {!loading && !error && products.length > 0 && (
          <InfiniteProductGrid
            view="list"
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

export default CategoryProductsPage;
