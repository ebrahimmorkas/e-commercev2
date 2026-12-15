import { useEffect, useState } from 'react';

const TYPE_MS = 80;
const DELETE_MS = 40;
const HOLD_MS = 1400;
const GAP_MS = 350;

/**
 * Typewriter placeholder: types each phrase one letter at a time, holds it,
 * deletes it one letter at a time, then moves on to the next. With no phrases
 * (or when `paused`) it returns the static fallback.
 */
export const useTypewriterPlaceholder = (phrases, fallback, paused = false) => {
  const [text, setText] = useState('');
  const key = phrases.join('|');
  const full = phrases.map((p) => `Search for ${p}`);
  const active = phrases.length > 0 && !paused;

  useEffect(() => {
    if (!active) return undefined;
    let index = 0;
    let length = 0;
    let deleting = false;
    let timer;

    const tick = () => {
      const phrase = full[index];
      let delay;
      if (!deleting) {
        length += 1;
        delay = length === phrase.length ? HOLD_MS : TYPE_MS;
        if (length === phrase.length) deleting = true;
      } else {
        length -= 1;
        delay = DELETE_MS;
        if (length === 0) {
          deleting = false;
          index = (index + 1) % full.length;
          delay = GAP_MS;
        }
      }
      setText(phrase.slice(0, length));
      timer = setTimeout(tick, delay);
    };

    timer = setTimeout(tick, GAP_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active]);

  return active ? text : fallback;
};

export default useTypewriterPlaceholder;
