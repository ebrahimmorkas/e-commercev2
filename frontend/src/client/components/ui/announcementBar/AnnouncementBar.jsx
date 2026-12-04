import { useEffect, useState } from 'react';
import theme from './theme/theme';
import { useStorefrontAnnouncements } from '../../../features/announcements/hooks/useStorefrontAnnouncements';

const ROTATE_EVERY_MS = 5000;

/**
 * Announcement strip rendered below the Navbar. Pulls the vendor's active
 * announcements from the backend - renders nothing when there are none (or the
 * feature is off/errors) rather than showing placeholder text.
 *
 * Company Settings > Rotate Announcements:
 * - off: the first announcement, standing still.
 * - on:  every active announcement in turn, a new one every 5s with a short
 *        fade. Runs on its own timer (not on an animation loop), so it still
 *        rotates for visitors who have animations turned off; pointing at the
 *        bar pauses it so a shopper can finish reading.
 */
const AnnouncementBar = () => {
  const { announcements, loading, isRotating } = useStorefrontAnnouncements();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!isRotating || paused) return undefined;
    const timer = setInterval(() => setIndex((i) => i + 1), ROTATE_EVERY_MS);
    return () => clearInterval(timer);
  }, [isRotating, paused]);

  if (loading || announcements.length === 0) return null;

  const position = isRotating ? index % announcements.length : 0;
  const announcement = announcements[position];

  return (
    <div
      className={`border-b px-4 py-2.5 ${theme.bar.background} ${theme.bar.border}`}
      onMouseEnter={isRotating ? () => setPaused(true) : undefined}
      onMouseLeave={isRotating ? () => setPaused(false) : undefined}
      aria-live={isRotating ? 'polite' : undefined}
    >
      <p
        // A new key restarts the fade-in each time the announcement changes.
        key={isRotating ? `${position}-${announcement._id ?? ''}` : 'static'}
        className={`max-w-7xl mx-auto text-center text-sm font-medium line-clamp-2 ${isRotating ? 'animate-fade-in' : ''} ${theme.bar.text}`}
        style={announcement.fontColor ? { color: announcement.fontColor } : undefined}
      >
        {announcement.heading ? `${announcement.heading}: ` : ''}
        {announcement.content}
      </p>
    </div>
  );
};

export default AnnouncementBar;
