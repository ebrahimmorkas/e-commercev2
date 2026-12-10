const test = require('node:test');
const assert = require('node:assert/strict');

// Pure helpers only - no DB connection is opened.
const { gstComponentRates, redistributeComponents, applyManualTax, summarizeTaxes } = require('../services/taxCalculationService');

const INTRA = { supplyType: 'INTRA', isUtgst: false };
const INTRA_UT = { supplyType: 'INTRA', isUtgst: true };
const INTER = { supplyType: 'INTER', isUtgst: false };
const sumAmounts = (components) => Math.round(components.reduce((sum, c) => sum + c.amount, 0) * 100) / 100;

test('component rates: CGST + SGST halves, UTGST in a UT, IGST across states, none without a split', () => {
    assert.deepEqual(gstComponentRates(18, INTRA), [{ label: 'CGST', rate: 9 }, { label: 'SGST', rate: 9 }]);
    assert.deepEqual(gstComponentRates(5, INTRA_UT), [{ label: 'CGST', rate: 2.5 }, { label: 'UTGST', rate: 2.5 }]);
    assert.deepEqual(gstComponentRates(18, INTER), [{ label: 'IGST', rate: 18 }]);
    assert.deepEqual(gstComponentRates(18, null), []);
    assert.deepEqual(gstComponentRates(0, INTRA), []);
});

test('redistributing always adds up exactly, odd paise included', () => {
    for (const amount of [0.01, 0.03, 1.81, 35.65, 999.99]) {
        const components = redistributeComponents(gstComponentRates(18, INTRA), amount);
        assert.equal(sumAmounts(components), amount, `amount ${amount}`);
        components.forEach((c) => assert.ok(c.amount >= 0));
    }
    // Three decimals (e.g. KWD)
    const round3 = (v) => Math.round(v * 1000) / 1000;
    assert.equal(Math.round(redistributeComponents(gstComponentRates(18, INTRA), 1.235, round3).reduce((s, c) => s + c.amount, 0) * 1000) / 1000, 1.235);
});

test('manual tax is split per line and each line still adds up', () => {
    const lines = [{ amount: 100 }, { amount: 233 }];
    applyManualTax(lines, 50.01, INTRA);
    lines.forEach((line) => {
        const tax = line.taxBreakdown[0];
        assert.deepEqual(tax.components.map((c) => c.label), ['CGST', 'SGST']);
        assert.equal(sumAmounts(tax.components), tax.taxAmount);
    });
    const inter = [{ amount: 100 }];
    applyManualTax(inter, 18, INTER);
    assert.deepEqual(inter[0].taxBreakdown[0].components, [{ label: 'IGST', rate: 18, amount: 18 }]);
    const unsplit = [{ amount: 100 }];
    applyManualTax(unsplit, 18);
    assert.deepEqual(unsplit[0].taxBreakdown[0].components, []);
});

test('summarizeTaxes totals the split per tax and overall', () => {
    const taxId = '64b000000000000000000001';
    const lines = [
        { taxBreakdown: [{ taxId, taxName: 'GST 18%', taxRate: 18, taxAmount: 18, components: [{ label: 'CGST', rate: 9, amount: 9 }, { label: 'SGST', rate: 9, amount: 9 }] }] },
        { taxBreakdown: [{ taxId, taxName: 'GST 18%', taxRate: 18, taxAmount: 1.8, components: [{ label: 'CGST', rate: 9, amount: 0.9 }, { label: 'SGST', rate: 9, amount: 0.9 }] }] }
    ];
    const { taxes, totalTaxAmount, gstComponents } = summarizeTaxes(lines);
    assert.equal(totalTaxAmount, 19.8);
    assert.deepEqual(taxes[0].components, [{ label: 'CGST', rate: 9, amount: 9.9 }, { label: 'SGST', rate: 9, amount: 9.9 }]);
    assert.deepEqual(gstComponents, [{ label: 'CGST', amount: 9.9 }, { label: 'SGST', amount: 9.9 }]);
});
