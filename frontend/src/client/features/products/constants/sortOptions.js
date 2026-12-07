// The sorts the backend product list endpoints accept (productService PRODUCT_LIST_SORTS).
// `chip` is the short label for the phone's chip row; `label` is for the desktop dropdown.
export const SORT_OPTIONS = [
  { value: 'featured', label: 'Featured', chip: 'Featured' },
  { value: 'newest', label: 'Newest first', chip: 'Newest' },
  { value: 'price_asc', label: 'Price: low to high', chip: 'Price: Low' },
  { value: 'price_desc', label: 'Price: high to low', chip: 'Price: High' },
  { value: 'name_asc', label: 'Name: A to Z', chip: 'A to Z' },
];

export const DEFAULT_SORT = 'featured';

export const isValidSort = (value) => SORT_OPTIONS.some((option) => option.value === value);
