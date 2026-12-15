import { useCallback, useEffect, useState } from 'react';

// How much the zoom pane magnifies the part of the image under the lens.
export const ZOOM_FACTOR = 2.5;

const HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const canHover = () => typeof window !== 'undefined' && window.matchMedia(HOVER_QUERY).matches;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/**
 * Hover-to-zoom for the product image: a lens follows the mouse over the image
 * and a pane beside it shows that part magnified. Mouse only - on touch screens
 * the gallery keeps its swipe, and a drag (button held) hides the zoom.
 *
 * The image is drawn with object-contain, so the lens is limited to the area the
 * picture actually covers, not the empty bands around it. Attach `zoomHandlers`
 * to the image frame and mark the <img> with `data-zoomable`.
 *
 * @param {boolean} enabled - False for a video, a broken image or no image.
 * @returns {{ zoom: Object|null, zoomHandlers: Object }} zoom is null while nothing is zoomed:
 *   lens {left, top, width, height} inside the frame; pane {width, height};
 *   background {width, height, x, y} for the pane's background-size/position.
 */
export const useHoverZoom = (enabled) => {
  const [zoom, setZoom] = useState(null);
  const [isHoverDevice, setIsHoverDevice] = useState(canHover);

  useEffect(() => {
    const media = window.matchMedia(HOVER_QUERY);
    const update = () => setIsHoverDevice(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const isActive = enabled && isHoverDevice;

  const onPointerMove = useCallback(
    (e) => {
      const img = isActive ? e.currentTarget.querySelector('img[data-zoomable]') : null;
      if (!img || !img.naturalWidth || e.pointerType !== 'mouse' || e.buttons !== 0 || e.target.closest('button')) {
        setZoom(null);
        return;
      }

      const frame = e.currentTarget.getBoundingClientRect();
      const scale = Math.min(frame.width / img.naturalWidth, frame.height / img.naturalHeight);
      const drawnWidth = img.naturalWidth * scale;
      const drawnHeight = img.naturalHeight * scale;
      const offsetX = (frame.width - drawnWidth) / 2;
      const offsetY = (frame.height - drawnHeight) / 2;
      const x = e.clientX - frame.left - offsetX;
      const y = e.clientY - frame.top - offsetY;
      if (x < 0 || y < 0 || x > drawnWidth || y > drawnHeight) {
        setZoom(null);
        return;
      }

      const lensWidth = Math.min(frame.width / ZOOM_FACTOR, drawnWidth);
      const lensHeight = Math.min(frame.height / ZOOM_FACTOR, drawnHeight);
      const lensX = clamp(x - lensWidth / 2, 0, drawnWidth - lensWidth);
      const lensY = clamp(y - lensHeight / 2, 0, drawnHeight - lensHeight);

      setZoom({
        lens: { left: offsetX + lensX, top: offsetY + lensY, width: lensWidth, height: lensHeight },
        pane: { width: lensWidth * ZOOM_FACTOR, height: lensHeight * ZOOM_FACTOR },
        background: {
          width: drawnWidth * ZOOM_FACTOR,
          height: drawnHeight * ZOOM_FACTOR,
          x: -lensX * ZOOM_FACTOR,
          y: -lensY * ZOOM_FACTOR,
        },
      });
    },
    [isActive]
  );

  const onPointerLeave = useCallback(() => setZoom(null), []);

  return { zoom: isActive ? zoom : null, zoomHandlers: { onPointerMove, onPointerLeave } };
};
