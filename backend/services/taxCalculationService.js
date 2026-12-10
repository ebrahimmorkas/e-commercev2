const TaxMaster = require('../models/TaxMaster');
const CountryMaster = require('../models/CountryMaster');
const StateMaster = require('../models/StateMaster');

const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;

// Name every manually-entered tax line carries (it has no TaxMaster behind it).
const MANUAL_TAX_NAME = 'Manual tax';

/*
|--------------------------------------------------------------------------
| INDIAN GST SPLIT (CGST + SGST/UTGST, or IGST)
|--------------------------------------------------------------------------
| Only for a delivery in India. The tax amount is the same either way; what
| changes is how it is split on the order and the invoice:
|   - INTRA: the place of supply (delivery state) is the seller's own state
|            -> CGST half + SGST half (UTGST instead of SGST in a UT without
|            a legislature, StateMaster.is_utgst).
|   - INTER: another state -> all of it is IGST.
| Taxing at the store's own location (walk-in, no address) is INTRA by
| definition. When either state is unknown (e.g. a visitor whose state isn't
| known yet) there is no split - the tax shows as plain "GST 18%".
| Each taxBreakdown entry then carries components [{ label, rate, amount }]
| whose amounts always add up to its taxAmount exactly.
*/
const GST_COUNTRY_CODE = 'IN';
const GST_SUPPLY_TYPE = Object.freeze({ INTRA: 'INTRA', INTER: 'INTER' });

const resolveGstSupply = async (locationContext) => {
    try {
        if (!locationContext || !locationContext.countryId) return null;
        const country = await CountryMaster.findById(locationContext.countryId).select('short_country_name').lean();
        if (!country || String(country.short_country_name).toUpperCase() !== GST_COUNTRY_CODE) return null;

        const sellerStateId = locationContext.sellerStateId ? locationContext.sellerStateId.toString() : null;
        const placeStateId = locationContext.stateId ? locationContext.stateId.toString() : null;
        let supplyType = null;
        if (locationContext.isStoreLocation) {
            supplyType = GST_SUPPLY_TYPE.INTRA;
        } else if (sellerStateId && placeStateId) {
            supplyType = sellerStateId === placeStateId ? GST_SUPPLY_TYPE.INTRA : GST_SUPPLY_TYPE.INTER;
        }
        if (!supplyType) return null;

        let isUtgst = false;
        const intraStateId = placeStateId || sellerStateId;
        if (supplyType === GST_SUPPLY_TYPE.INTRA && intraStateId) {
            const state = await StateMaster.findById(intraStateId).select('is_utgst').lean();
            isUtgst = state?.is_utgst === true;
        }
        return { supplyType, isUtgst };
    } catch (err) {
        throw err;
    }
};

// The component rates for a GST rate (no amounts yet). Empty for a 0% rate.
const gstComponentRates = (rate, gstSupply) => {
    try {
        if (!gstSupply || !(rate > 0)) return [];
        if (gstSupply.supplyType === GST_SUPPLY_TYPE.INTER) {
            return [{ label: 'IGST', rate }];
        }
        const half = round4(rate / 2);
        return [{ label: 'CGST', rate: half }, { label: gstSupply.isUtgst ? 'UTGST' : 'SGST', rate: half }];
    } catch (err) {
        throw err;
    }
};

// Shares taxAmount across components in proportion to their rates; the last
// one takes the rounding remainder, so they always add up to taxAmount. Used
// whenever an amount is derived from an existing one (currency conversion,
// quantity edits, a manually typed tax).
const redistributeComponents = (components, taxAmount, roundMoney = round2) => {
    try {
        if (!Array.isArray(components) || components.length === 0) return [];
        const totalRate = components.reduce((sum, component) => sum + (component.rate || 0), 0);
        let remaining = roundMoney(taxAmount || 0);
        return components.map((component, index) => {
            const isLast = index === components.length - 1;
            const share = totalRate > 0 ? (taxAmount || 0) * (component.rate / totalRate) : (taxAmount || 0) / components.length;
            const amount = isLast ? roundMoney(remaining) : Math.min(roundMoney(share), remaining);
            remaining = roundMoney(remaining - amount);
            return { label: component.label, rate: component.rate, amount: Math.max(amount, 0) };
        });
    } catch (err) {
        throw err;
    }
};

/*
|--------------------------------------------------------------------------
| TAX LOCATION
|--------------------------------------------------------------------------
| Taxes only apply when the delivery country is known. When it isn't (a guest
| with no location, a walk-in sale, an admin order with a typed-in address),
| the store's own location from CompanySettings (storeCountryId/StateId/CityId)
| is used instead. If that isn't set either the result has no countryId and
| applyTaxesToLines charges no tax - it never falls back to "every tax".
*/
const storeLocationContext = (companySettingsData) => {
    try {
        return {
            countryId: companySettingsData?.storeCountryId || null,
            stateId: companySettingsData?.storeStateId || null,
            cityId: companySettingsData?.storeCityId || null,
            zipCode: null
        };
    } catch (err) {
        throw err;
    }
};

// sellerStateId is the store's own state - what decides an Indian GST split
// (resolveGstSupply) between CGST + SGST and IGST.
const resolveTaxLocationContext = (locationContext, companySettingsData) => {
    try {
        const sellerStateId = companySettingsData?.storeStateId || null;
        if (locationContext && locationContext.countryId) {
            return { ...locationContext, isStoreLocation: false, sellerStateId };
        }
        return { ...storeLocationContext(companySettingsData), isStoreLocation: true, sellerStateId };
    } catch (err) {
        throw err;
    }
};

/*
|--------------------------------------------------------------------------
| AUTO TAX
|--------------------------------------------------------------------------
| lines: [{ taxIds, amount, ... }] - each line gets its own taxBreakdown
| (replaced, not appended). A tax applies when its country is the location's
| country and, for a state-specific tax, the state is known and matches too.
*/
const applyTaxesToLines = async (lines, locationContext) => {
    try {
        for (const line of lines) {
            line.taxBreakdown = [];
        }
        if (!locationContext || !locationContext.countryId) {
            return lines;
        }

        const allTaxIds = [...new Set(lines.flatMap((line) => (line.taxIds || []).map((id) => id.toString())))];
        const taxDocs = allTaxIds.length > 0
            ? await TaxMaster.find({ _id: { $in: allTaxIds }, status: 'A' })
            : [];
        const taxDocMap = new Map(taxDocs.map((tax) => [tax._id.toString(), tax]));
        const gstSupply = taxDocs.length > 0 ? await resolveGstSupply(locationContext) : null;

        for (const line of lines) {
            for (const taxId of (line.taxIds || [])) {
                const taxDoc = taxDocMap.get(taxId.toString());
                if (!taxDoc) continue;
                if (taxDoc.countryId.toString() !== locationContext.countryId.toString()) continue;
                // A state-specific tax needs the state known AND matching - with
                // only the country known (e.g. an IP-detected visitor) every
                // state's tax would otherwise stack.
                if (taxDoc.stateId && (!locationContext.stateId || taxDoc.stateId.toString() !== locationContext.stateId.toString())) continue;

                const isPercentage = taxDoc.taxType === 'percentage';
                const rawTaxAmount = isPercentage
                    ? line.amount * (taxDoc.totalRate / 100)
                    : taxDoc.totalRate;

                // A GST percentage: each component is worked out on the line
                // amount and rounded on its own (as GST requires), and the
                // tax is their sum. A flat amount is just shared out.
                const componentRates = gstComponentRates(taxDoc.totalRate, gstSupply);
                let components = [];
                let taxAmount = round2(rawTaxAmount);
                if (componentRates.length > 0) {
                    if (isPercentage) {
                        components = componentRates.map((component) => ({
                            ...component,
                            amount: round2(line.amount * (component.rate / 100))
                        }));
                        taxAmount = round2(components.reduce((sum, component) => sum + component.amount, 0));
                    } else {
                        components = redistributeComponents(componentRates, taxAmount);
                    }
                }

                line.taxBreakdown.push({
                    taxId: taxDoc._id,
                    taxName: taxDoc.name,
                    taxRate: taxDoc.totalRate,
                    taxAmount,
                    components
                });
            }
        }
        return lines;
    } catch (err) {
        throw err;
    }
};

/*
|--------------------------------------------------------------------------
| MANUAL TAX
|--------------------------------------------------------------------------
| The admin types one tax total for the order. It is split across the lines
| in proportion to each line's amount (the last line takes the rounding
| remainder), so per-line tax still adds up for invoices and returns.
| gstSupply (from resolveGstSupply) splits each share into CGST + SGST or
| IGST for an Indian delivery; null = no split.
*/
const applyManualTax = (lines, totalTaxAmount, gstSupply = null) => {
    try {
        for (const line of lines) {
            line.taxBreakdown = [];
        }
        const total = round2(totalTaxAmount || 0);
        if (total <= 0 || lines.length === 0) {
            return lines;
        }

        const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
        let remaining = total;
        lines.forEach((line, index) => {
            const isLast = index === lines.length - 1;
            const share = isLast
                ? round2(remaining)
                : round2(subtotal > 0 ? total * (line.amount / subtotal) : (index === 0 ? total : 0));
            remaining = round2(remaining - share);
            if (share <= 0) return;
            const taxRate = line.amount > 0 ? round4((share / line.amount) * 100) : 0;
            line.taxBreakdown.push({
                taxId: null,
                taxName: MANUAL_TAX_NAME,
                taxRate,
                taxAmount: share,
                components: redistributeComponents(gstComponentRates(taxRate, gstSupply), share)
            });
        });
        return lines;
    } catch (err) {
        throw err;
    }
};

// Adds `components` into `into` (both [{ label, rate, amount }]), by label.
const mergeComponents = (into, components) => {
    try {
        for (const component of (components || [])) {
            const existing = into.find((item) => item.label === component.label);
            if (existing) {
                existing.amount = round2(existing.amount + component.amount);
            } else {
                into.push({ label: component.label, rate: component.rate, amount: component.amount });
            }
        }
        return into;
    } catch (err) {
        throw err;
    }
};

// Totals the lines' taxBreakdown, grouped per tax (manual tax is one group).
// Each group's components are totalled by label (CGST/SGST/UTGST/IGST).
// gstComponents is the same across every tax - what a "CGST x / SGST y"
// summary shows - and is empty when nothing was split.
const summarizeTaxes = (lines) => {
    try {
        const totals = new Map();
        const gstComponents = [];
        for (const line of lines) {
            for (const tax of (line.taxBreakdown || [])) {
                const key = tax.taxId ? tax.taxId.toString() : tax.taxName;
                const existing = totals.get(key);
                if (existing) {
                    existing.taxAmount = round2(existing.taxAmount + tax.taxAmount);
                    mergeComponents(existing.components, tax.components);
                } else {
                    totals.set(key, {
                        taxId: tax.taxId,
                        taxName: tax.taxName,
                        taxRate: tax.taxRate,
                        taxAmount: tax.taxAmount,
                        components: mergeComponents([], tax.components)
                    });
                }
                for (const component of (tax.components || [])) {
                    const existingComponent = gstComponents.find((item) => item.label === component.label);
                    if (existingComponent) existingComponent.amount = round2(existingComponent.amount + component.amount);
                    else gstComponents.push({ label: component.label, amount: component.amount });
                }
            }
        }
        const taxes = Array.from(totals.values());
        const totalTaxAmount = round2(taxes.reduce((sum, tax) => sum + tax.taxAmount, 0));
        return { taxes, totalTaxAmount, gstComponents };
    } catch (err) {
        throw err;
    }
};

const lineTaxAmount = (line) => {
    try {
        return round2((line.taxBreakdown || []).reduce((sum, tax) => sum + tax.taxAmount, 0));
    } catch (err) {
        throw err;
    }
};

module.exports = {
    MANUAL_TAX_NAME,
    GST_SUPPLY_TYPE,
    resolveGstSupply,
    gstComponentRates,
    redistributeComponents,
    storeLocationContext,
    resolveTaxLocationContext,
    applyTaxesToLines,
    applyManualTax,
    summarizeTaxes,
    lineTaxAmount
};
