const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  viewBox: '0 0 24 24',
};

export const ChevronDownIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const DownloadIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" />
  </svg>
);

export const MenuIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

// Hamburger whose three bars morph into an X (and back) when `open` flips.
export const AnimatedMenuIcon = ({ open = false, ...props }) => {
  const bar = 'origin-center transition-all duration-300 ease-out';
  return (
    <svg {...base} {...props}>
      <path d="M4 6h16" className={bar} style={{ transformBox: 'fill-box', transform: open ? 'translateY(6px) rotate(45deg)' : 'none' }} />
      <path d="M4 12h16" className={bar} style={{ transformBox: 'fill-box', opacity: open ? 0 : 1, transform: open ? 'scaleX(0)' : 'none' }} />
      <path d="M4 18h16" className={bar} style={{ transformBox: 'fill-box', transform: open ? 'translateY(-6px) rotate(-45deg)' : 'none' }} />
    </svg>
  );
};

export const CloseIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M6 18L18 6M6 6l12 12" />
  </svg>
);

export const HomeIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M4 11l8-7 8 7M6 10v9h4v-5h4v5h4v-9" />
  </svg>
);

export const ShopIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
  </svg>
);

export const TagIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M3 12V4h8l9 9-8 8-9-9zM7.5 8.5h.01" />
  </svg>
);

export const BookIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M5 4h10a3 3 0 013 3v13H8a3 3 0 01-3-3V4zM5 17a3 3 0 013-3h10" />
  </svg>
);

export const PenIcon = (props) => (
  <svg {...base} {...props}>
    <path d="M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3" />
  </svg>
);
