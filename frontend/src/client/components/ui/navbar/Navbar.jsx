import { useEffect, useRef, useState } from 'react';
import theme from './theme/theme';
import { ChevronDownIcon, MenuIcon, CloseIcon } from './icons';
import { useStorefrontCategories } from '../../../features/categories/hooks/useStorefrontCategories';
import { useStorefrontBrands } from '../../../features/brands/hooks/useStorefrontBrands';
import { useStorefrontCompanySettings } from '../../../features/companySettings/hooks/useStorefrontCompanySettings';
import { catalogueDownloadUrl, downloadCatalogue } from '../../../features/companySettings/api/companySettingsApi';
import { useToast } from '../../../../components/common/Toast';

const NAV_ITEMS = [
  { key: 'home', label: 'Home' },
  { key: 'category', label: 'Shop' },
  { key: 'brands', label: 'Brands' },
];

// One category row. If it has its own children, it gets a single toggle
// arrow rather than dumping them inline - clicking it reveals that node's
// children (each of which follows the same rule), so deep taxonomies stay
// collapsed by default instead of piling into one long indented column.
const CategoryItem = ({ node }) => {
  const [expanded, setExpanded] = useState(false);
  const hasChildren = node.children.length > 0;

  return (
    <li>
      <div className="flex items-center gap-1">
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className={`inline-flex items-center justify-center p-0.5 rounded cursor-pointer ${theme.panel.item}`}
            aria-label={expanded ? `Hide ${node.categoryName} sub-categories` : `Show ${node.categoryName} sub-categories`}
            aria-expanded={expanded}
          >
            <ChevronDownIcon
              className={`w-3 h-3 transition-transform duration-150 ${expanded ? 'rotate-180' : '-rotate-90'}`}
            />
          </button>
        ) : (
          <span className="w-3 h-3 shrink-0" aria-hidden="true" />
        )}
        <a
          href={`/category/${node._id}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`text-sm transition-colors duration-150 ${theme.panel.item}`}
        >
          {node.categoryName}
        </a>
      </div>
      {hasChildren && expanded && (
        <ul className="mt-2 space-y-2 pl-3 border-l border-slate-100">
          {node.children.map((child) => (
            <CategoryItem key={child._id} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
};

const CategorySubtree = ({ nodes }) => (
  <ul className="mt-3 space-y-2">
    {nodes.map((node) => (
      <CategoryItem key={node._id} node={node} />
    ))}
  </ul>
);

const CategoryPanelSkeleton = () => (
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 animate-pulse" aria-hidden="true">
    {Array.from({ length: 4 }).map((_, i) => (
      <div key={i} className="space-y-3">
        <div className="h-3 w-2/3 rounded bg-slate-200" />
        <div className="h-2.5 w-full rounded bg-slate-100" />
        <div className="h-2.5 w-5/6 rounded bg-slate-100" />
        <div className="h-2.5 w-1/2 rounded bg-slate-100" />
      </div>
    ))}
  </div>
);

// Top-level categories become the panel's columns, with each one's
// sub-categories nested underneath - built from the live Category tree
// (see features/categories) rather than any hardcoded taxonomy.
const CategoryPanel = ({ categoryTree = [], loading }) => {
  if (loading) return <CategoryPanelSkeleton />;

  if (categoryTree.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No categories available yet.</p>;
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-8">
      {categoryTree.map((category) => (
        <div key={category._id}>
          <a
            href={`/category/${category._id}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`text-xs font-bold tracking-wide uppercase transition-colors duration-150 hover:text-amber-600 ${theme.panel.heading}`}
          >
            {category.categoryName}
          </a>
          {category.children.length > 0 && <CategorySubtree nodes={category.children} />}
        </div>
      ))}
    </div>
  );
};

// Names typed in ALL CAPS read as shouting in the menu; show them as Title
// Case instead. Names with any deliberate mixed casing are left untouched.
const SMALL_WORDS = new Set(['and', 'or', 'of', 'the', 'in', 'for', 'with']);
const displayName = (name = '') => {
  if (!/[A-Z]/.test(name) || name !== name.toUpperCase()) return name;
  return name
    .toLowerCase()
    .replace(/[a-z][a-z']*/g, (word, offset) =>
      offset > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)
    );
};

// Category image, or a soft amber tile with the first letter when none is uploaded.
const CategoryThumb = ({ category, className }) => {
  const url = category.image?.url;
  const name = displayName(category.categoryName);
  return url ? (
    <img src={url} alt="" loading="lazy" className={`${className} object-cover bg-slate-50`} />
  ) : (
    <span
      className={`${className} flex items-center justify-center bg-amber-50 text-amber-700 font-semibold`}
      aria-hidden="true"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
};

const CategoryMegaPanelSkeleton = () => (
  <div className="flex h-[26rem] animate-pulse" aria-hidden="true">
    <div className="w-64 shrink-0 space-y-3 border-r border-slate-100 pr-6">
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="h-4 rounded bg-slate-100" />
      ))}
    </div>
    <div className="flex-1 grid grid-cols-3 gap-4 pl-8 content-start">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-lg bg-slate-100" />
          <div className="h-3 flex-1 rounded bg-slate-100" />
        </div>
      ))}
    </div>
  </div>
);

// Desktop Shop menu: top-level categories in a left rail; pointing at one
// shows its sub-categories (with their images) on the right. A category with
// no sub-categories gets a single "shop this category" card instead of a gap.
const CategoryMegaPanel = ({ categoryTree = [], loading }) => {
  const [activeId, setActiveId] = useState(null);

  if (loading) return <CategoryMegaPanelSkeleton />;

  if (categoryTree.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No categories available yet.</p>;
  }

  const active = categoryTree.find((category) => category._id === activeId) || categoryTree[0];
  const activeName = displayName(active.categoryName);

  return (
    <div className="flex h-[26rem]">
      <div className="w-64 shrink-0 border-r border-slate-100 pr-4 flex flex-col">
        <p className="px-3 pb-3 text-[11px] font-semibold tracking-widest uppercase text-slate-400">Shop by category</p>
        <ul className="flex-1 overflow-y-auto space-y-0.5">
          {categoryTree.map((category) => {
            const isActive = category._id === active._id;
            return (
              <li key={category._id}>
                <a
                  href={`/category/${category._id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseEnter={() => setActiveId(category._id)}
                  onFocus={() => setActiveId(category._id)}
                  className={`flex items-center justify-between gap-2 rounded-lg border-l-4 px-3 py-2 text-sm transition-colors duration-150 ${
                    isActive
                      ? 'border-amber-500 bg-amber-50 font-semibold text-slate-900'
                      : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="truncate">{displayName(category.categoryName)}</span>
                  <ChevronDownIcon
                    className={`w-3.5 h-3.5 shrink-0 -rotate-90 ${isActive ? 'text-amber-600' : 'text-slate-300'}`}
                  />
                </a>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex-1 min-w-0 pl-8 flex flex-col">
        <div className="flex items-baseline justify-between gap-4 pb-4 mb-4 border-b border-slate-100">
          <h3 className={`text-lg font-semibold ${theme.panel.heading}`}>{activeName}</h3>
          <a
            href={`/category/${active._id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-sm font-semibold text-amber-600 hover:text-amber-700"
          >
            View all →
          </a>
        </div>

        {active.children.length > 0 ? (
          <ul className="flex-1 overflow-y-auto grid grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 content-start pr-2">
            {active.children.map((child) => (
              <li key={child._id}>
                <a
                  href={`/category/${child._id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center gap-3 rounded-lg p-2 transition-colors duration-150 hover:bg-amber-50"
                >
                  <CategoryThumb category={child} className="h-12 w-12 shrink-0 rounded-lg text-base" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-700 group-hover:text-amber-700">
                      {displayName(child.categoryName)}
                    </span>
                    {child.children.length > 0 && (
                      <span className="block truncate text-xs text-slate-400">
                        {child.children.map((grandchild) => displayName(grandchild.categoryName)).join(' · ')}
                      </span>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex items-center gap-8">
            <CategoryThumb category={active} className="h-44 w-60 shrink-0 rounded-xl text-5xl" />
            <div>
              <p className={`text-xl font-semibold ${theme.panel.heading}`}>{activeName}</p>
              <p className="mt-1 text-sm text-slate-500">Browse every product in this category.</p>
              <a
                href={`/category/${active._id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-amber-600"
              >
                Shop {activeName} →
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const BrandsPanelSkeleton = () => (
  <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 animate-pulse" aria-hidden="true">
    {Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="h-16 rounded-lg bg-slate-100" />
    ))}
  </div>
);

// Columns are built from the live Brand Master list (see features/brands)
// rather than a hardcoded partner roster.
const BrandsPanel = ({ brands = [], loading }) => {
  if (loading) return <BrandsPanelSkeleton />;

  if (brands.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No brands available yet.</p>;
  }

  return (
    <div className="flex flex-wrap justify-center gap-4">
      {brands.map((brand) => (
        <a
          key={brand._id}
          href={`/brand/${brand._id}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`w-[calc(50%-0.5rem)] sm:w-44 rounded-lg border px-4 py-4 text-center transition-shadow hover:shadow-md ${theme.brandCard.background} ${theme.brandCard.border}`}
        >
          <p className={`text-sm font-bold ${theme.brandCard.name}`}>{brand.brandName}</p>
        </a>
      ))}
    </div>
  );
};

// One card per catalogue (named by the vendor in Company Settings); picking
// one downloads its PDF. Real links too, so they work in a new tab.
const CataloguePanel = ({ catalogues = [], onDownload, downloadingId }) => {
  if (catalogues.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No catalogues available yet.</p>;
  }

  return (
    <div className="flex flex-wrap justify-center gap-4">
      {catalogues.map((catalogue) => {
        const isDownloading = downloadingId === catalogue._id;
        return (
          <a
            key={catalogue._id}
            href={catalogueDownloadUrl(catalogue._id)}
            onClick={(event) => onDownload(event, catalogue)}
            aria-busy={isDownloading}
            title={`Download ${catalogue.name}`}
            className={`w-[calc(50%-0.5rem)] sm:w-44 rounded-lg border px-4 py-4 text-center transition-shadow hover:shadow-md ${theme.brandCard.background} ${theme.brandCard.border} ${
              isDownloading ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <p className={`text-sm font-bold break-words ${theme.brandCard.name}`}>{catalogue.name}</p>
            <p className={`mt-1 text-xs ${theme.panel.item}`}>{isDownloading ? 'Downloading…' : 'Download PDF'}</p>
          </a>
        );
      })}
    </div>
  );
};

const PANELS = {
  category: CategoryPanel,
  brands: BrandsPanel,
  catalogue: CataloguePanel,
};

// The desktop hover panel swaps the stacked category columns (still used by the
// mobile drawer) for a left-rail + detail layout.
const DESKTOP_PANELS = { ...PANELS, category: CategoryMegaPanel };

const CATALOGUE_NAV_ITEM = { key: 'catalogue', label: 'Catalogue' };

const CLOSE_DELAY_MS = 150;

/**
 * Secondary navigation bar rendered below the Header.
 *
 * Desktop (sm+): ASUS-style hover mega-menus for everything except "Home".
 * Mobile: a hamburger trigger opens an off-canvas drawer with the same
 * items as a tap-to-expand accordion.
 */
const Navbar = ({ suspended = false, onOpenBlog }) => {
  const { categoryTree, loading: categoriesLoading } = useStorefrontCategories();
  const categoryPanelProps = { categoryTree, loading: categoriesLoading };

  const { brands, loading: brandsLoading } = useStorefrontBrands();
  const brandPanelProps = { brands, loading: brandsLoading };

  // The server only lists catalogues while the feature is on for the vendor,
  // the vendor shows them, and at least one PDF is uploaded.
  const { companySettings } = useStorefrontCompanySettings();
  const catalogues = Array.isArray(companySettings?.catalogues) ? companySettings.catalogues : [];
  const navItems = catalogues.length > 0 ? [...NAV_ITEMS, CATALOGUE_NAV_ITEM] : NAV_ITEMS;
  // The server only sets this when the blog is on at every level AND a post is published.
  const hasBlog = companySettings?.blogAvailable === true;
  const blogLabel = companySettings?.blogNavLabel || 'Blog';
  // A real link (works in a new tab); a plain click opens it in-app.
  const handleBlogClick = (event) => {
    if (!onOpenBlog || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpenBlog();
  };
  const toast = useToast();

  const [downloadingId, setDownloadingId] = useState(null);
  // A plain click downloads in place; modified clicks keep the link's default (new tab).
  const handleCatalogueDownload = async (event, catalogue) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (downloadingId) return;
    setDownloadingId(catalogue._id);
    try {
      if (!(await downloadCatalogue(catalogue._id, catalogue.name))) {
        toast.error('This catalogue is not available right now. Please try again later.');
      }
    } catch {
      toast.error('Could not download the catalogue. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };
  const cataloguePanelProps = { catalogues, onDownload: handleCatalogueDownload, downloadingId };

  const [openKey, setOpenKey] = useState(null);
  const closeTimer = useRef(null);

  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [mobileExpandedKey, setMobileExpandedKey] = useState(null);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpenKey(null), CLOSE_DELAY_MS);
  };

  const openNow = (key) => {
    cancelClose();
    if (suspended) return;
    setOpenKey(key);
  };

  // The header's search suggestions are open: shut any mega-menu (openNow
  // keeps them shut). Adjusting state during render, not in an effect.
  if (suspended && openKey) setOpenKey(null);

  useEffect(() => () => cancelClose(), []);

  // Close the mobile drawer on Escape and lock page scroll while it's open.
  useEffect(() => {
    if (!isMobileOpen) return undefined;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsMobileOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobileOpen]);

  // Collapsing back to desktop width while the drawer is open would otherwise
  // leave the scroll lock stuck on and the drawer mounted-but-hidden.
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 640px)');
    const handleChange = (e) => {
      if (e.matches) setIsMobileOpen(false);
    };
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  const closeMobile = () => {
    setIsMobileOpen(false);
    setMobileExpandedKey(null);
  };

  const Panel = openKey ? DESKTOP_PANELS[openKey] : null;

  const getPanelProps = (key) => {
    if (key === 'category') return categoryPanelProps;
    if (key === 'brands') return brandPanelProps;
    if (key === 'catalogue') return cataloguePanelProps;
    return {};
  };

  return (
    <nav className={`relative border-b ${theme.bar.background} ${theme.bar.border}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        {/* Mobile trigger */}
        <div className="flex sm:hidden items-center justify-between h-11">
          <span className={`text-sm font-semibold tracking-wide uppercase ${theme.bar.active}`}>Menu</span>
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            className={`inline-flex items-center gap-1.5 text-sm font-medium cursor-pointer ${theme.bar.text} ${theme.bar.hover}`}
            aria-label="Open menu"
            aria-haspopup="true"
            aria-expanded={isMobileOpen}
          >
            <MenuIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Desktop bar */}
        <ul className="hidden sm:flex items-center gap-1">
          {navItems.map((item) => {
            const isActive = openKey === item.key;
            const hasPanel = Boolean(PANELS[item.key]);
            return (
              <li key={item.key} onMouseEnter={() => (hasPanel ? openNow(item.key) : scheduleClose())}>
                <a
                  href="/"
                  onClick={(e) => !hasPanel || e.preventDefault()}
                  className={`flex items-center gap-1 h-11 px-4 text-sm font-medium transition-colors duration-150 cursor-pointer ${theme.bar.text} ${theme.bar.hover} ${
                    isActive ? theme.bar.active : ''
                  }`}
                  aria-haspopup={hasPanel ? 'true' : undefined}
                  aria-expanded={hasPanel ? isActive : undefined}
                >
                  {item.label}
                  {hasPanel && (
                    <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-150 ${isActive ? 'rotate-180' : ''}`} />
                  )}
                </a>
              </li>
            );
          })}
          {hasBlog && (
            <li onMouseEnter={scheduleClose}>
              <a
                href="/blog"
                onClick={handleBlogClick}
                className={`flex items-center gap-1.5 h-11 px-4 text-sm font-medium transition-colors duration-150 cursor-pointer ${theme.bar.text} ${theme.bar.hover}`}
              >
                {blogLabel}
              </a>
            </li>
          )}
        </ul>
      </div>

      {/* Desktop hover mega-panel */}
      {Panel && (
        <div
          className={`hidden sm:block absolute left-0 right-0 top-full z-40 border-t ${theme.panel.background} ${theme.panel.border} ${theme.panel.shadow}`}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
            <Panel {...getPanelProps(openKey)} />
          </div>
        </div>
      )}

      {/* Mobile drawer */}
      <div
        className={`sm:hidden fixed inset-0 z-50 transition-opacity duration-200 ${
          isMobileOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Site menu"
      >
        <div className={`absolute inset-0 ${theme.drawer.overlay}`} onClick={closeMobile} aria-hidden="true" />
        <aside
          className={`absolute inset-y-0 left-0 flex flex-col w-80 max-w-[85%] h-full overflow-y-auto transform transition-transform duration-200 ${theme.drawer.background} ${theme.drawer.shadow} ${
            isMobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className={`h-14 flex items-center justify-between px-4 border-b shrink-0 ${theme.drawer.border}`}>
            <span className={`text-sm font-bold tracking-wide uppercase ${theme.drawer.title}`}>Menu</span>
            <button
              type="button"
              onClick={closeMobile}
              className={`inline-flex items-center justify-center p-2 rounded-md cursor-pointer ${theme.drawer.close}`}
              aria-label="Close menu"
            >
              <CloseIcon className="w-5 h-5" />
            </button>
          </div>

          <div className="p-3">
            <a
              href="/"
              onClick={closeMobile}
              className={`block px-3 py-3 rounded-lg text-sm font-medium transition-colors duration-150 ${theme.drawer.link}`}
            >
              Home
            </a>

            {navItems.filter((item) => PANELS[item.key]).map((item) => {
              const isExpanded = mobileExpandedKey === item.key;
              const Content = PANELS[item.key];
              return (
                <div key={item.key} className={`border-t ${theme.drawer.divider}`}>
                  <button
                    type="button"
                    onClick={() => setMobileExpandedKey(isExpanded ? null : item.key)}
                    className={`w-full flex items-center justify-between px-3 py-3 rounded-lg text-sm font-medium transition-colors duration-150 cursor-pointer ${theme.drawer.accordionHeader}`}
                    aria-expanded={isExpanded}
                  >
                    {item.label}
                    <ChevronDownIcon
                      className={`w-4 h-4 shrink-0 transition-transform duration-150 ${theme.drawer.chevron} ${isExpanded ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {isExpanded && (
                    <div className="px-3 pb-4">
                      <Content {...getPanelProps(item.key)} />
                    </div>
                  )}
                </div>
              );
            })}

            {hasBlog && (
              <a
                href="/blog"
                onClick={(event) => { closeMobile(); handleBlogClick(event); }}
                className={`flex items-center gap-2 px-3 py-3 mt-1 border-t rounded-lg text-sm font-medium transition-colors duration-150 ${theme.drawer.divider} ${theme.drawer.link}`}
              >
                {blogLabel}
              </a>
            )}
          </div>
        </aside>
      </div>
    </nav>
  );
};

export default Navbar;
