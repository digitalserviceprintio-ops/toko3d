import assert from 'node:assert/strict';
import {
  calcMovingAverageCost,
  validateBalancedJournal,
} from '../src/lib/accounting';
import {
  calcMargin,
  calcOpnameDiff,
  calcPurchaseTotals,
  calcRestockQty,
  generateBarcodeValue,
  getStockStatus,
  validateProductInput,
} from '../src/lib/inventoryUtils';

// 1. Moving average HPP
assert.equal(calcMovingAverageCost(10, 20000, 10, 30000), 25000, 'Moving avg 10@20k + 10@30k = 25k');
assert.equal(calcMovingAverageCost(0, 0, 5, 18000), 18000, 'Moving avg from 0 stock');

// 2. Balanced journal check
assert.equal(
  validateBalancedJournal([
    { coaCode: '1106', coaName: 'Persediaan', debit: 100000, credit: 0 },
    { coaCode: '1102', coaName: 'Bank', debit: 0, credit: 100000 },
  ]).valid,
  true,
  'Balanced journal passes',
);
assert.equal(
  validateBalancedJournal([
    { coaCode: '1106', coaName: 'Persediaan', debit: 100000, credit: 0 },
    { coaCode: '1102', coaName: 'Bank', debit: 0, credit: 90000 },
  ]).valid,
  false,
  'Unbalanced journal fails',
);

// 3. Purchase totals
const poTotals = calcPurchaseTotals({
  items: [
    { qty: 10, unitCost: 15000 },
    { qty: 5, unitCost: 20000 },
  ],
  discount: 10000,
  taxAmount: 0,
  additionalCost: 15000,
});
assert.equal(poTotals.subtotal, 250000);
assert.equal(poTotals.total, 255000);

// 4. Stock opname variance = physical - system
assert.deepEqual(calcOpnameDiff(10, 8, 25000), { diffQty: -2, diffValue: -50000 });
assert.deepEqual(calcOpnameDiff(10, 13, 25000), { diffQty: 3, diffValue: 75000 });

// 5. Stock status & restock recommendation
assert.equal(getStockStatus({ stockQty: 0, minStock: 5, isPhysical: true }), 'out');
assert.equal(getStockStatus({ stockQty: 5, minStock: 5, isPhysical: true }), 'low');
assert.equal(getStockStatus({ stockQty: 6, minStock: 5, isPhysical: true }), 'safe');
assert.equal(getStockStatus({ stockQty: 0, minStock: 5, isPhysical: false }), 'safe');
assert.ok(calcRestockQty(2, 5) > 0);

// 6. Margin
assert.deepEqual(calcMargin(50000, 35000), { amount: 15000, percent: 30 });

// 7. Barcode EAN-13 generator
const ean = generateBarcodeValue('KBL-01');
assert.match(ean, /^\d{13}$/);

// 8. Unique SKU & barcode validation
const dupCheck = validateProductInput(
  { sku: 'KBL-01', barcode: '8991234567890', name: 'Test', categoryId: 'c1', unit: 'pcs', sellPrice: 20000, avgCost: 10000, minStock: 3 },
  [{ id: 'p1', sku: 'kbl-01', barcode: '', name: 'Existing', categoryId: 'c1', categoryName: 'Cat', unit: 'pcs', avgCost: 10000, sellPrice: 20000, stockQty: 5, minStock: 2, active: true }],
);
assert.equal(dupCheck.valid, false, 'Duplicate SKU must be rejected');

console.log('All inventory & accounting unit tests passed.');
