import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuggestions, convert, daysUntil, fmtQty, planConsumption, priceTrend, recipeGaps, roundBuy, stockOf, usageRate, type LotLike,
} from '../src/common/logic';

const D = (s: string) => new Date(`${s}T00:00:00Z`);
const lot = (id: string, qty: number, unit: LotLike['unit'], expiry: string | null, bought = '2026-11-01', consumed = 0): LotLike =>
  ({ id, qty, unit, consumedQty: consumed, discardedQty: 0, expiryAt: expiry ? D(expiry) : null, boughtAt: D(bought) });

describe('units', () => {
  it('converts within a dimension only', () => {
    assert.equal(convert(1.5, 'KG', 'G'), 1500);
    assert.equal(convert(250, 'ML', 'L'), 0.25);
    assert.equal(convert(2, 'TBSP', 'ML'), 30);
    assert.equal(convert(1, 'DOZEN', 'PIECE'), 12);
    assert.equal(convert(1, 'KG', 'PIECE'), null);
    assert.equal(convert(1, 'PACK', 'G'), null);
  });
  it('formats friendly quantities', () => {
    assert.equal(fmtQty(1500, 'G'), '1.5 kg');
    assert.equal(fmtQty(0.5, 'L'), '500 ml');
    assert.equal(fmtQty(2, 'PACK'), '2 packs');
  });
});

describe('stock & FIFO consumption', () => {
  const lots = [lot('a', 1, 'L', '2026-12-10'), lot('b', 500, 'ML', '2026-12-05'), lot('c', 1, 'L', null, '2026-10-01', 0.25)];
  it('sums remaining stock across units', () => {
    assert.equal(stockOf(lots, 'L'), 2.25);
    assert.equal(stockOf(lots, 'ML'), 2250);
  });
  it('takes from the earliest-expiring lot first, converting units', () => {
    const p = planConsumption(lots, 0.8, 'L');
    assert.deepEqual(p.takes, [{ lotId: 'b', take: 500, unit: 'ML' }, { lotId: 'a', take: 0.3, unit: 'L' }]);
    assert.equal(p.shortfall, 0);
  });
  it('reports a shortfall when there is not enough', () => {
    assert.equal(planConsumption(lots, 3, 'L').shortfall, 0.75);
  });
});

describe('usage & suggestions', () => {
  const now = D('2026-12-04');
  it('computes a daily usage rate (needs ≥2 events, min 7-day span)', () => {
    const ev = [0, 2, 4, 6, 8, 10, 12, 14].map((d) => ({ qty: 0.5, kind: 'consume', at: new Date(now.getTime() - d * 86_400_000) }));
    assert.equal(usageRate(ev, now), 0.2857);
    assert.equal(usageRate(ev.slice(0, 1), now), 0);
  });
  it('suggests restock, predicted run-out and expiry', () => {
    const s = buildSuggestions([
      { id: 'milk', name: 'Milk', unit: 'L', minQty: 2, stock: 0.5, dailyUse: 0.5, nearestExpiry: D('2026-12-05'), expiringQty: 0.5, onList: false },
      { id: 'rice', name: 'Rice', unit: 'KG', minQty: 1, stock: 3, dailyUse: 1.2, nearestExpiry: null, expiringQty: 0, onList: false },
      { id: 'bread', name: 'Bread', unit: 'PACK', minQty: 0, stock: 1, dailyUse: 0, nearestExpiry: D('2026-12-02'), expiringQty: 1, onList: false },
      { id: 'eggs', name: 'Eggs', unit: 'PIECE', minQty: 6, stock: 2, dailyUse: 0, nearestExpiry: null, expiringQty: 0, onList: true },
    ], now);
    const keys = s.map((x) => x.key);
    assert.ok(keys.includes('lowstock:milk'));
    assert.ok(keys.includes('expiry:milk'));
    assert.ok(keys.includes('predicted:rice'));
    assert.ok(keys.includes('expired:bread'));
    assert.ok(!keys.some((k) => k.endsWith(':eggs'))); // already on the list
    assert.equal(s.find((x) => x.key === 'lowstock:milk')!.qty, 3.5); // restock to max(2*2, 0.5*7)=4 → 3.5
  });
  it('rounds purchase quantities sensibly', () => {
    assert.equal(roundBuy(320, 'G'), 500);
    assert.equal(roundBuy(1.2, 'KG'), 1.5);
    assert.equal(roundBuy(2.1, 'PIECE'), 3);
  });
  it('counts days until expiry by calendar day', () => {
    assert.equal(daysUntil(D('2026-12-07'), new Date('2026-12-04T22:00:00Z')), 3);
    assert.equal(daysUntil(null), null);
  });
});

describe('recipes & prices', () => {
  it('scales a recipe and computes missing amounts with unit conversion', () => {
    const stock = new Map([['onion', { stock: 1, unit: 'KG' as const }], ['ghee', { stock: 10, unit: 'ML' as const }]]);
    const g = recipeGaps([
      { name: 'Onion', itemId: 'onion', qty: 300, unit: 'G' },
      { name: 'Ghee', itemId: 'ghee', qty: 2, unit: 'TBSP' },
      { name: 'Paneer', itemId: null, qty: 200, unit: 'G' },
      { name: 'Coriander', itemId: null, qty: 1, unit: 'PIECE', optional: true },
    ], 2, 4, stock);
    assert.deepEqual(g.map((x) => [x.name, x.need, x.missing]), [['Onion', 600, 0], ['Ghee', 4, 3.333], ['Paneer', 400, 400]]);
  });
  it('detects unit-price trends', () => {
    const t = priceTrend([{ price: 70, qty: 1, unit: 'L' }, { price: 30, qty: 500, unit: 'ML' }, { price: 62, qty: 1, unit: 'L' }], 'L');
    assert.equal(t.direction, 'up');
    assert.equal(t.latest, 70);
    assert.equal(t.avg, 61);
  });
});
