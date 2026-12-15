import { useEffect, useRef, useState } from 'react';
import theme from './theme/theme';
import { LogoutIcon } from '../header/icons';
import { ChevronDownIcon, AnimatedMenuIcon, CloseIcon, HomeIcon, ShopIcon, TagIcon, BookIcon, PenIcon } from './icons';
import { useStorefrontCategories } from '../../../features/categories/hooks/useStorefrontCategories';
import { useStorefrontBrands } from '../../../features/brands/hooks/useStorefrontBrands';
import { useStorefrontCompanySettings } from '../../../features/companySettings/hooks/useStorefrontCompanySettings';
import { InstagramIcon, FacebookIcon, WhatsappIcon, PhoneIcon } from '../footer/icons';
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

// Soft amber tile with the category's first letter (images are intentionally not shown here).
const CategoryThumb = ({ category, className }) => (
  <span
    className={`${className} flex items-center justify-center bg-amber-50 text-amber-700 font-semibold`}
    aria-hidden="true"
  >
    {displayName(category.categoryName).trim().charAt(0).toUpperCase()}
  </span>
);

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

// Mobile drawer Shop menu, drill-down style: the drawer shows one level at a
// time. Top-level categories first; tapping one that has sub-categories slides
// to its own list (with a back row), and so on down the tree. A category with
// nothing under it is a plain link. `path` is the ids walked so far.
const MobileCategoryDrill = ({ categoryTree = [], loading, path, onPathChange, onBackToMenu }) => {
  // Walk the path; stop early if an id no longer exists (tree reloaded).
  const trail = [];
  let level = categoryTree;
  for (const id of path) {
    const node = level.find((c) => c._id === id);
    if (!node) break;
    trail.push(node);
    level = node.children;
  }
  const current = trail[trail.length - 1] || null;
  const goBack = () => (current ? onPathChange(trail.slice(0, -1).map((c) => c._id)) : onBackToMenu());

  const rowClass = 'w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm text-slate-700 hover:bg-amber-50 cursor-pointer';

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <button
        type="button"
        onClick={goBack}
        className="shrink-0 flex items-center gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50 text-sm font-medium text-slate-800 cursor-pointer"
      >
        <ChevronDownIcon className="w-4 h-4 rotate-90 text-slate-500" />
        {current ? displayName(current.categoryName) : 'Shop'}
      </button>

      {current && (
        <nav aria-label="Category path" className="shrink-0 flex flex-wrap items-center gap-x-1 gap-y-0.5 px-4 py-2 border-b border-slate-100 text-xs text-slate-500">
          <button type="button" onClick={() => onPathChange([])} className="hover:text-amber-600 cursor-pointer">
            Shop
          </button>
          {trail.map((node, i) => {
            const isLast = i === trail.length - 1;
            return (
              <span key={node._id} className="flex items-center gap-1">
                <span aria-hidden="true">›</span>
                {isLast ? (
                  <span className="font-semibold text-slate-800">{displayName(node.categoryName)}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onPathChange(trail.slice(0, i + 1).map((c) => c._id))}
                    className="hover:text-amber-600 cursor-pointer"
                  >
                    {displayName(node.categoryName)}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}

      <div className="flex-1 overflow-y-auto pb-4">
        {loading ? (
          <div className="p-4"><CategoryPanelSkeleton /></div>
        ) : categoryTree.length === 0 ? (
          <p className={`p-4 text-sm ${theme.panel.item}`}>No categories available yet.</p>
        ) : (
          <>
            <ul>
              {level.map((node) => {
                const content = (
                  <>
                    <CategoryThumb category={node} className="h-9 w-9 shrink-0 rounded-lg text-sm" />
                    <span className="flex-1 min-w-0 truncate">{displayName(node.categoryName)}</span>
                  </>
                );
                return (
                  <li key={node._id} className="border-b border-slate-100">
                    {node.children.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => onPathChange([...trail.map((c) => c._id), node._id])}
                        className={rowClass}
                      >
                        {content}
                        <ChevronDownIcon className="w-4 h-4 shrink-0 -rotate-90 text-slate-400" />
                      </button>
                    ) : (
                      <a href={`/category/${node._id}`} target="_blank" rel="noopener noreferrer" className={rowClass}>
                        {content}
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
            {current && (
              <div className="mt-5 flex justify-center px-4">
                <a
                  href={`/category/${current._id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 px-5 py-2 text-sm font-semibold text-amber-700 transition-colors duration-150 hover:bg-amber-50"
                >
                  View all {displayName(current.categoryName)} →
                </a>
              </div>
            )}
          </>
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
const BrandsPanel = ({ brands = [], loading, compact = false }) => {
  if (loading) return <BrandsPanelSkeleton />;

  if (brands.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No brands available yet.</p>;
  }

  // Mobile drawer: compact rows (letter tile + name) instead of big cards.
  if (compact) {
    return (
      <ul className="space-y-1">
        {brands.map((brand) => (
          <li key={brand._id}>
            <a
              href={`/brand/${brand._id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-amber-50"
            >
              <span
                className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-amber-50 text-sm font-semibold text-amber-700"
                aria-hidden="true"
              >
                {brand.brandName.trim().charAt(0).toUpperCase()}
              </span>
              <span className="flex-1 min-w-0 truncate text-sm font-medium text-slate-700">{brand.brandName}</span>
            </a>
          </li>
        ))}
      </ul>
    );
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
const CataloguePanel = ({ catalogues = [], onDownload, downloadingId, compact = false }) => {
  if (catalogues.length === 0) {
    return <p className={`text-sm ${theme.panel.item}`}>No catalogues available yet.</p>;
  }

  if (compact) {
    return (
      <ul className="space-y-1">
        {catalogues.map((catalogue) => {
          const isDownloading = downloadingId === catalogue._id;
          return (
            <li key={catalogue._id}>
              <a
                href={catalogueDownloadUrl(catalogue._id)}
                onClick={(event) => onDownload(event, catalogue)}
                aria-busy={isDownloading}
                className={`flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-amber-50 ${
                  isDownloading ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <span
                  className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-amber-50 text-[11px] font-bold text-amber-700"
                  aria-hidden="true"
                >
                  PDF
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-slate-700 break-words">{catalogue.name}</span>
                  <span className="block text-xs text-slate-400">{isDownloading ? 'Downloading…' : 'Tap to download'}</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    );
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

// Main mobile drawer rows: an icon tile, the label, then an arrow where it opens something.
const DRAWER_ROW =
  'flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-slate-800 transition-colors duration-150 hover:bg-amber-50 active:bg-amber-100';
const DRAWER_SOCIAL = {
  whatsapp: { label: 'Chat on WhatsApp', Icon: WhatsappIcon, color: 'bg-[#25D366]' },
  instagram: { label: 'Open Instagram', Icon: InstagramIcon, color: 'bg-gradient-to-tr from-[#f58529] via-[#dd2a7b] to-[#8134af]' },
  facebook: { label: 'Open Facebook', Icon: FacebookIcon, color: 'bg-[#1877F2]' },
};
const DRAWER_ICONS = { category: ShopIcon, brands: TagIcon, catalogue: BookIcon };
const DrawerIcon = ({ icon: Icon, active = false }) => (
  <span
    className={`h-9 w-9 shrink-0 flex items-center justify-center rounded-lg transition-colors duration-150 ${
      active ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'
    }`}
    aria-hidden="true"
  >
    <Icon className="w-[18px] h-[18px]" />
  </span>
);

const CATALOGUE_NAV_ITEM = { key: 'catalogue', label: 'Catalogue' };

const CLOSE_DELAY_MS = 150;

/**
 * Secondary navigation bar rendered below the Header.
 *
 * Desktop (sm+): ASUS-style hover mega-menus for everything except "Home".
 * Mobile: a hamburger trigger opens an off-canvas drawer with the same
 * items as a tap-to-expand accordion.
 */
const getInitials = (label) => {
  if (!label) return 'U';
  const parts = label.trim().split(/\s+/);
  return (parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : parts[0].slice(0, 2)).toUpperCase();
};

const Navbar = ({
  suspended = false,
  onOpenBlog,
  isAuthenticated = false,
  user = null,
  onLogout,
}) => {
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
  const socialLinks = (companySettings?.floatingSocial || []).filter((i) => DRAWER_SOCIAL[i.type] && i.url);
  const phone = companySettings?.contactPhoneNumber;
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
  const stagger = isMobileOpen ? 'drawer-item' : 'opacity-0';
  const [mobileExpandedKey, setMobileExpandedKey] = useState(null);
  // null = the main drawer list; an array = the Shop drill-down (ids walked so far).
  const [mobileShopPath, setMobileShopPath] = useState(null);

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

  const closePanel = () => {
    cancelClose();
    setOpenKey(null);
  };

  // Clicking the tab of an open panel closes it; clicking it again reopens it.
  // Whether it was open is read at press time: on touch screens the tap also
  // fires mouseenter (which opens the panel) before the click arrives.
  const wasOpenOnPress = useRef(null);
  const handleTabClick = (event, key) => {
    if (!PANELS[key]) {
      closePanel();
      return;
    }
    event.preventDefault();
    const wasOpen = wasOpenOnPress.current ?? openKey === key; // null = keyboard
    wasOpenOnPress.current = null;
    if (wasOpen) closePanel();
    else openNow(key);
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
    // Lets page-level floating buttons (FloatingSocial) hide while the drawer is open.
    document.body.dataset.menuOpen = 'true';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      delete document.body.dataset.menuOpen;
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
    setMobileShopPath(null);
  };

  // Closes the drawer, then runs an account action.
  const runAndClose = (action) => () => {
    closeMobile();
    action?.();
  };
  const displayName = user?.name || user?.username || user?.email || 'Account';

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
            className={`inline-flex items-center justify-center p-1.5 -mr-1.5 rounded-full text-sm font-medium cursor-pointer transition-all duration-200 active:scale-90 ${isMobileOpen ? 'bg-amber-100 rotate-90' : ''} ${theme.bar.text} ${theme.bar.hover}`}
            aria-label="Open menu"
            aria-haspopup="true"
            aria-expanded={isMobileOpen}
          >
            <AnimatedMenuIcon open={isMobileOpen} className="w-5 h-5" />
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
                  onPointerDown={() => { wasOpenOnPress.current = openKey === item.key; }}
                  onClick={(e) => handleTabClick(e, item.key)}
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
                onClick={(e) => { closePanel(); handleBlogClick(e); }}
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
          <div className={`min-h-14 py-2 flex items-center justify-between gap-3 px-4 border-b shrink-0 ${theme.drawer.border}`}>
            {isAuthenticated && !mobileShopPath ? (
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-10 w-10 shrink-0 flex items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
                  {getInitials(displayName)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{displayName}</p>
                  {user?.email && <p className="truncate text-xs text-slate-500">{user.email}</p>}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                {companySettings?.companyLogo?.url ? (
                  <img src={companySettings.companyLogo.url} alt={companySettings.companyName || 'Store'} className="h-9 w-auto max-w-40 object-contain" />
                ) : (
                  <span className={`text-sm font-bold tracking-wide uppercase ${theme.drawer.title}`}>{companySettings?.companyName || 'Menu'}</span>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={closeMobile}
              className={`inline-flex items-center justify-center p-2 rounded-md cursor-pointer ${theme.drawer.close}`}
              aria-label="Close menu"
            >
              <CloseIcon className="w-5 h-5" />
            </button>
          </div>
          <div className="h-0.5 shrink-0 bg-gradient-to-r from-amber-500 via-amber-300 to-transparent" aria-hidden="true" />

          {mobileShopPath ? (
            <MobileCategoryDrill
              {...categoryPanelProps}
              path={mobileShopPath}
              onPathChange={setMobileShopPath}
              onBackToMenu={() => setMobileShopPath(null)}
            />
          ) : (
          <>
          {/* Logged-in users see their info in the top bar; logged-out ones get a Login button. */}
          <div className="p-3 space-y-1">
            <a href="/" onClick={closeMobile} className={`${DRAWER_ROW} ${stagger}`} style={{ '--i': 0 }}>
              <DrawerIcon icon={HomeIcon} />
              <span className="flex-1">Home</span>
            </a>

            {navItems.filter((item) => PANELS[item.key]).map((item, itemIndex) => {
              const Icon = DRAWER_ICONS[item.key] || ShopIcon;
              if (item.key === 'category') {
                return (
                  <button key={item.key} type="button" onClick={() => setMobileShopPath([])} className={`${DRAWER_ROW} ${stagger} w-full text-left cursor-pointer`} style={{ '--i': itemIndex + 1 }}>
                    <DrawerIcon icon={Icon} />
                    <span className="flex-1">{item.label}</span>
                    <ChevronDownIcon className="w-4 h-4 shrink-0 -rotate-90 text-slate-400" />
                  </button>
                );
              }
              const isExpanded = mobileExpandedKey === item.key;
              const Content = PANELS[item.key];
              return (
                <div key={item.key} className={stagger} style={{ '--i': itemIndex + 1 }}>
                  <button
                    type="button"
                    onClick={() => setMobileExpandedKey(isExpanded ? null : item.key)}
                    className={`${DRAWER_ROW} w-full text-left cursor-pointer ${isExpanded ? 'bg-amber-50' : ''}`}
                    aria-expanded={isExpanded}
                  >
                    <DrawerIcon icon={Icon} active={isExpanded} />
                    <span className="flex-1">{item.label}</span>
                    <ChevronDownIcon
                      className={`w-4 h-4 shrink-0 text-slate-400 transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {isExpanded && (
                    <div className="px-2 pt-1 pb-3">
                      <Content {...getPanelProps(item.key)} compact />
                    </div>
                  )}
                </div>
              );
            })}

            {hasBlog && (
              <a
                href="/blog"
                onClick={(event) => { closeMobile(); handleBlogClick(event); }}
                className={`${DRAWER_ROW} ${stagger}`}
                style={{ '--i': navItems.length + 1 }}
              >
                <DrawerIcon icon={PenIcon} />
                <span className="flex-1">{blogLabel}</span>
              </a>
            )}
          </div>

          {(socialLinks.length > 0 || phone) && (
            <div className={`mt-auto px-4 pt-4 pb-3 border-t border-slate-100 ${stagger}`} style={{ '--i': navItems.length + 2 }}>
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Get in touch</p>
              <div className="flex items-center gap-2.5">
                {phone && (
                  <a href={`tel:${phone}`} aria-label="Call us" className="h-10 w-10 flex items-center justify-center rounded-full bg-slate-900 text-white shadow-sm active:scale-95 transition-transform">
                    <PhoneIcon className="w-[18px] h-[18px]" />
                  </a>
                )}
                {socialLinks.map(({ type, url }) => {
                  const { label, Icon, color } = DRAWER_SOCIAL[type];
                  return (
                    <a key={type} href={url} target="_blank" rel="noopener noreferrer" aria-label={label} className={`h-10 w-10 flex items-center justify-center rounded-full text-white shadow-sm active:scale-95 transition-transform ${color}`}>
                      <Icon className="w-5 h-5" strokeWidth={1.9} />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {isAuthenticated && (
            <div className={`${socialLinks.length > 0 || phone ? '' : 'mt-auto'} p-3 space-y-1 border-t border-slate-100`}>
              <button
                type="button"
                onClick={runAndClose(onLogout)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-medium text-red-600 transition-colors duration-150 hover:bg-red-50 cursor-pointer"
              >
                <span className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-red-50" aria-hidden="true">
                  <LogoutIcon className="w-[18px] h-[18px]" />
                </span>
                <span className="flex-1">Logout</span>
              </button>
            </div>
          )}
          </>
          )}
        </aside>
      </div>
    </nav>
  );
};

export default Navbar;
