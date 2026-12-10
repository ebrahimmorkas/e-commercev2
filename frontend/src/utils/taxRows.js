// Tax entries ({ taxName, taxAmount, components? }) -> the rows a summary prints.
//
// An Indian GST tax carries components (CGST + SGST/UTGST for a delivery in the
// store's own state, IGST for another state - see the backend's
// taxCalculationService.resolveGstSupply); those print as "CGST @ 9%",
// "SGST @ 9%" ... rows instead of one "GST 18%" row. Rows with the same label
// are added together, so several lines (or taxes) at one rate make one row.
// Taxes without components (VAT, orders from before the split) stay one row per tax name.

const round = (value) => Math.round(value * 10000) / 10000;

/**
 * @param {Array<{ taxName: string, taxAmount: number, components?: Array<{ label: string, rate: number, amount: number }> }>} taxes
 * @returns {Array<{ key: string, label: string, amount: number }>}
 */
export const buildTaxRows = (taxes = []) => {
  const rows = new Map();
  const add = (key, label, amount) => {
    const existing = rows.get(key);
    if (existing) existing.amount = round(existing.amount + amount);
    else rows.set(key, { key, label, amount: round(amount) });
  };

  (taxes || []).forEach((tax) => {
    if (!tax) return;
    const components = tax.components || [];
    if (components.length > 0) {
      components.forEach((component) => {
        add(`gst:${component.label}:${component.rate}`, `${component.label} @ ${component.rate}%`, component.amount || 0);
      });
    } else {
      add(`tax:${tax.taxName}`, tax.taxName || 'Tax', tax.taxAmount || 0);
    }
  });
  return [...rows.values()];
};

/** Every tax entry on an order's items, for buildTaxRows. */
export const orderTaxEntries = (order) => (order?.items || []).flatMap((item) => item.taxBreakdown || []);

/** True when any of these entries is split into CGST/SGST/IGST. */
export const hasGstSplit = (taxes = []) => (taxes || []).some((tax) => (tax?.components || []).length > 0);
