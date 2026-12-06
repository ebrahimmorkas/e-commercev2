import { SORT_OPTIONS } from '../constants/sortOptions';

// The "Sort by" dropdown. With `chips`, phones get a row of tappable chips instead (scrolls
// sideways if it doesn't fit) - no dropdown to squeeze in beside a long heading; from sm it is
// still the dropdown. Without it (Home, All Products) it's the dropdown everywhere.
const SortSelect = ({ value, onChange, disabled = false, chips = false }) => (
  <>
    {chips && (
    <div
      role="radiogroup"
      aria-label="Sort by"
      className="flex gap-2 overflow-x-auto sm:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {SORT_OPTIONS.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
              selected
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {option.chip}
          </button>
        );
      })}
    </div>
    )}

    <label className={`${chips ? 'hidden sm:inline-flex' : 'inline-flex'} items-center gap-2 text-sm text-slate-600`}>
      <span>Sort by</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  </>
);

export default SortSelect;
