import { buildTaxRows } from '../../../../utils/taxRows';

/**
 * The Tax line(s) of the cart/checkout Order Summary, from a
 * /cart/tax-estimate result (see hooks/useTaxEstimate.js): one row per tax
 * when several apply - for Indian GST one row per CGST/SGST/IGST part - and a
 * single "Tax" row otherwise.
 *
 * @param {Object|null} props.estimate
 * @param {(amount: number) => string} props.formatMoney
 */
const TaxEstimateRows = ({ estimate, formatMoney }) => {
  if (!estimate) return null;
  const rows = buildTaxRows(estimate.taxes);

  return (
    <>
      {rows.length > 1 ? (
        rows.map((row) => (
          <div key={row.key} className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
            <span>{row.label}</span>
            <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(row.amount)}</span>
          </div>
        ))
      ) : (
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
          <span>{rows[0]?.label || 'Tax'}</span>
          <span className="ml-auto min-w-0 wrap-anywhere">{formatMoney(estimate.totalTaxAmount)}</span>
        </div>
      )}
      {estimate.estimatedCountryName ? (
        <p className="mt-1 text-xs text-slate-400">Tax is estimated for {estimate.estimatedCountryName}, based on your location. It may change if your delivery address is in another country.</p>
      ) : estimate.isStoreLocation && (
        <p className="mt-1 text-xs text-slate-400">Tax estimated for the store&apos;s location until a delivery address is chosen.</p>
      )}
    </>
  );
};

export default TaxEstimateRows;
