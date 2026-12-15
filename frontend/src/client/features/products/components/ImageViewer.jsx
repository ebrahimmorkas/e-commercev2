import { useEffect, useRef } from 'react';
import { useSwipe } from '../hooks/useSwipe';

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

const PlayBadge = () => (
  <span className="absolute inset-0 flex items-center justify-center bg-black/25">
    <svg viewBox="0 0 24 24" className="w-6 h-6 text-white" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
  </span>
);

/**
 * Full-screen product image viewer (opened by tapping the image on a touch
 * screen): the picture as large as the screen allows, swipe for the next or
 * previous one, and a scrollable thumbnail strip underneath. The item on show
 * is the product page's own, so closing leaves the page on the same picture.
 *
 * @param {Object} props
 * @param {Array<{ url: string, type: 'image'|'video' }>} props.gallery
 * @param {string} props.activeUrl - The item on show.
 * @param {string} props.alt
 * @param {(url: string) => void} props.onSelect
 * @param {(step: 1|-1) => void} props.onStep - Next / previous (wraps around).
 * @param {Function} props.onClose
 */
const ImageViewer = ({ gallery, activeUrl, alt, onSelect, onStep, onClose }) => {
  const { slideRef, swipeHandlers } = useSwipe(onStep, gallery.length > 1);
  const stripRef = useRef(null);
  const closeRef = useRef(null);
  const active = gallery.find((item) => item.url === activeUrl) || gallery[0];

  // The page behind must not scroll; Escape closes; focus starts on Close.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    // (←/→ are already handled by the product page, which owns the picture on show.)
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Keep the selected thumbnail in view as the picture changes.
  useEffect(() => {
    stripRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [activeUrl]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Product images" className="fixed inset-0 z-50 flex flex-col bg-white">
      <div className="flex justify-end p-3 shrink-0">
        <button
          ref={closeRef}
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="w-10 h-10 flex items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <CloseIcon />
        </button>
      </div>

      <div {...swipeHandlers} className="relative flex-1 min-h-0 overflow-hidden select-none [touch-action:pan-y_pinch-zoom]">
        <div ref={slideRef} className="w-full h-full flex items-center justify-center">
          {active?.type === 'video' ? (
            <video key={active.url} src={active.url} controls playsInline preload="metadata" className="max-w-full max-h-full object-contain bg-black" />
          ) : active ? (
            <img src={active.url} alt={alt} draggable={false} className="max-w-full max-h-full object-contain" />
          ) : null}
        </div>
      </div>

      {gallery.length > 1 && (
        <div className="shrink-0 px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <p className="text-center text-xs text-slate-500 mb-2">
            {gallery.findIndex((item) => item.url === active?.url) + 1} / {gallery.length}
          </p>
          {/* Centred when the thumbnails fit, scrolls sideways when they don't. */}
          <div ref={stripRef} className="overflow-x-auto pb-1 [scrollbar-width:none]">
            <div className="flex gap-3 w-max mx-auto">
            {gallery.map((item, i) => (
              <button
                key={i}
                type="button"
                aria-label={item.type === 'video' ? 'Play video' : `Show image ${i + 1}`}
                aria-current={item.url === active?.url ? 'true' : undefined}
                onClick={() => onSelect(item.url)}
                className={`relative shrink-0 w-20 h-20 rounded-lg overflow-hidden border-2 cursor-pointer bg-slate-50 ${
                  item.url === active?.url ? 'border-amber-500' : 'border-transparent'
                }`}
              >
                {item.type === 'video' ? (
                  <>
                    <video src={item.url} preload="metadata" muted playsInline className="w-full h-full object-cover bg-black pointer-events-none" />
                    <PlayBadge />
                  </>
                ) : (
                  <img src={item.url} alt="" className="w-full h-full object-contain" />
                )}
              </button>
            ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ImageViewer;
