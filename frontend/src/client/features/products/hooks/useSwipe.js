import { useCallback, useRef } from 'react';

const START_DISTANCE = 8; // px of sideways movement before it counts as a drag
const CHANGE_DISTANCE = 50; // px needed to move to the next/previous item
const VIDEO_CONTROLS_HEIGHT = 70; // leave the video's own seek bar alone

/**
 * Swipe (touch) and drag (mouse) for a one-item-at-a-time gallery.
 * Attach `swipeHandlers` to the frame and `slideRef` to the element that moves.
 *
 * @param {Function} onStep - Called with 1 (next) or -1 (previous).
 * @param {boolean} enabled - False when there is nothing to slide to.
 */
export const useSwipe = (onStep, enabled) => {
  const slideRef = useRef(null);
  const drag = useRef(null);

  const move = (x) => {
    if (slideRef.current) slideRef.current.style.transform = x ? `translateX(${x}px)` : '';
  };

  // Changes item and brings the new one in from the side it was pulled from.
  const stepWithSlide = useCallback(
    (step) => {
      if (!enabled) return;
      onStep(step);
      slideRef.current?.animate(
        [{ transform: `translateX(${step * 100}%)` }, { transform: 'translateX(0)' }],
        { duration: 250, easing: 'ease-out' }
      );
    },
    [onStep, enabled]
  );

  const finish = (e, cancelled) => {
    const start = drag.current;
    if (!start || e.pointerId !== start.id) return;
    drag.current = null;
    if (!start.dragging) return;
    move(0);
    const dx = e.clientX - start.x;
    if (!cancelled && Math.abs(dx) >= CHANGE_DISTANCE) {
      stepWithSlide(dx < 0 ? 1 : -1);
    } else {
      slideRef.current?.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }],
        { duration: 180, easing: 'ease-out' }
      );
    }
  };

  const swipeHandlers = {
    onPointerDown: (e) => {
      if (!enabled || !e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
      if (e.target.tagName === 'VIDEO' && e.clientY > e.target.getBoundingClientRect().bottom - VIDEO_CONTROLS_HEIGHT) return;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false };
    },
    onPointerMove: (e) => {
      const start = drag.current;
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      if (!start.dragging) {
        if (e.buttons === 0) {
          drag.current = null; // released outside the frame
          return;
        }
        if (Math.abs(dx) < START_DISTANCE || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
        start.dragging = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      move(dx);
    },
    onPointerUp: (e) => finish(e, false),
    onPointerCancel: (e) => finish(e, true),
  };

  return { slideRef, stepWithSlide, swipeHandlers };
};
