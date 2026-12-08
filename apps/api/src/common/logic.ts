/**
 * Pure domain logic (no DB, no framework) so it can be unit-tested in isolation:
 * units, FIFO consumption, usage-rate prediction, restock suggestions, recipe gaps, price trends.
 */
export type Unit = 'PIECE' | 'G' | 'KG' | 'ML' | 'L' | 'TBSP' | 'TSP' | 'PACK' | 'DOZEN';
export const UNITS: Unit[] = ['PIECE', 'G', 'KG', 'ML', 'L', 'TBSP', 'TSP', 'PACK', 'DOZEN'];

// each unit expressed in a base dimension: mass→g, volume→ml, count→piece. PACK only converts to itself.
const DIM: Record<Unit, { dim: 'mass' | 'vol' | 'count' | 'pack'; f: number }> = {
  G: { dim: 'mass', f: 1 },
  KG: { dim: 'mass', f: 1000 },
  ML: { dim: 'vol', f: 1 },
  L: { dim: 'vol', f: 1000 },
  TSP: { dim: 'vol', f: 5 },
  TBSP: { dim: 'vol', f: 15 },
  PIECE: { dim: 'count', f: 1 },
  DOZEN: { dim: 'count', f: 12 },
  PACK: { dim: 'pack', f: 1 },
};

export const convertible = (a: Unit, b: Unit) => DIM[a].dim === DIM[b].dim;

/** Convert qty from one unit to another; returns null when the dimensions differ (e.g. KG → PIECE). */
export function convert(qty: number, from: Unit, to: Unit): number | null {
  if (from === to) return qty;
  if (!convertible(from, to)) return null;
  return round((qty * DIM[from].f) / DIM[to].f, 4);
}

export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Human-friendly quantity: 1500 G → "1.5 kg", 0.25 L → "250 ml". */
export function fmtQty(qty: number, unit: Unit): string {
  const lower: Record<Unit, string> = { PIECE: 'pc', G: 'g', KG: 'kg', ML: 'ml', L: 'L', TBSP: 'tbsp', TSP: 'tsp', PACK: 'pack', DOZEN: 'dozen' };
  if (unit === 'G' && qty >= 1000) return `${round(qty / 1000)} kg`;
  if (unit === 'ML' && qty >= 1000) return `${round(qty / 1000)} L`;
  if (unit === 'KG' && qty < 1) return `${round(qty * 1000)} g`;
  if (unit === 'L' && qty < 1) return `${round(qty * 1000)} ml`;
  return `${round(qty)} ${lower[unit]}${unit === 'PACK' && qty !== 1 ? 's' : ''}`;
}

export interface LotLike {
  id: string;
  qty: number;
  unit: Unit;
  consumedQty: number;
  discardedQty: number;
  expiryAt: Date | null;
  boughtAt: Date;
}

export const remaining = (l: LotLike) => Math.max(0, round(l.qty - l.consumedQty - l.discardedQty, 4));

/** Total stock of an item in `unit` (lots in non-convertible units are ignored). */
export function stockOf(lots: LotLike[], unit: Unit): number {
  return round(lots.reduce((s, l) => s + (convert(remaining(l), l.unit, unit) ?? 0), 0), 3);
}

/** Earliest-expiring first (no-expiry lots last), then oldest purchase: classic FEFO/FIFO. */
export function fifoOrder<T extends LotLike>(lots: T[]): T[] {
  return [...lots].sort((a, b) => {
    const ea = a.expiryAt ? a.expiryAt.getTime() : Infinity;
    const eb = b.expiryAt ? b.expiryAt.getTime() : Infinity;
    return ea - eb || a.boughtAt.getTime() - b.boughtAt.getTime();
  });
}

/**
 * Plan how to take `qty` (in `unit`) out of the pantry: uses lots that expire first.
 * Returns per-lot amounts in each lot's own unit, plus any shortfall.
 */
export function planConsumption(lots: LotLike[], qty: number, unit: Unit) {
  let need = qty;
  const takes: { lotId: string; take: number; unit: Unit }[] = [];
  for (const l of fifoOrder(lots)) {
    if (need <= 1e-9) break;
    const left = remaining(l);
    const leftInUnit = convert(left, l.unit, unit);
    if (!left || leftInUnit === null) continue;
    const useInUnit = Math.min(need, leftInUnit);
    takes.push({ lotId: l.id, take: round(convert(useInUnit, unit, l.unit)!, 4), unit: l.unit });
    need = round(need - useInUnit, 6);
  }
  return { takes, shortfall: round(Math.max(0, need), 4) };
}

export function daysUntil(d: Date | null, now = new Date()): number | null {
  if (!d) return null;
  const a = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((b - a) / 86_400_000);
}

/** Average daily usage over the window (consume + cook events, in default unit). */
export function usageRate(events: { qty: number; at: Date; kind: string }[], now = new Date(), windowDays = 30): number {
  const since = now.getTime() - windowDays * 86_400_000;
  const used = events.filter((e) => e.kind !== 'discard' && e.at.getTime() >= since);
  if (used.length < 2) return 0; // not enough signal
  const first = Math.min(...used.map((e) => e.at.getTime()));
  const span = Math.max(7, (now.getTime() - first) / 86_400_000); // avoid huge rates from 1-day bursts
  return round(used.reduce((s, e) => s + e.qty, 0) / span, 4);
}

export interface ItemSnapshot {
  id: string;
  name: string;
  unit: Unit;
  minQty: number;
  stock: number;
  dailyUse: number;
  nearestExpiry: Date | null;
  expiringQty: number; // qty in lots expiring within the window
  onList: boolean;
}

export interface Suggestion {
  key: string;
  itemId: string;
  name: string;
  reason: 'lowstock' | 'predicted' | 'expiry' | 'expired';
  message: string;
  qty?: number;
  unit?: Unit;
  priority: number; // higher = more urgent
}

/** Turns item snapshots into actionable suggestions (restock / use soon). */
export function buildSuggestions(items: ItemSnapshot[], now = new Date(), expiryDays = 3, leadDays = 3): Suggestion[] {
  const out: Suggestion[] = [];
  for (const it of items) {
    const restockTo = Math.max(it.minQty * 2, it.dailyUse * 7, it.minQty + 1);
    const daysLeft = it.dailyUse > 0 ? it.stock / it.dailyUse : Infinity;
    if (!it.onList && it.minQty > 0 && it.stock < it.minQty) {
      out.push({
        key: `lowstock:${it.id}`, itemId: it.id, name: it.name, reason: 'lowstock', priority: it.stock === 0 ? 90 : 70,
        message: it.stock === 0 ? `Out of ${it.name}` : `Only ${fmtQty(it.stock, it.unit)} left (min ${fmtQty(it.minQty, it.unit)})`,
        qty: roundBuy(restockTo - it.stock, it.unit), unit: it.unit,
      });
    } else if (!it.onList && daysLeft <= leadDays) {
      out.push({
        key: `predicted:${it.id}`, itemId: it.id, name: it.name, reason: 'predicted', priority: 60,
        message: `At ~${fmtQty(it.dailyUse, it.unit)}/day you'll run out in ${Math.max(0, Math.round(daysLeft))} day${Math.round(daysLeft) === 1 ? '' : 's'}`,
        qty: roundBuy(restockTo - it.stock, it.unit), unit: it.unit,
      });
    }
    const dl = daysUntil(it.nearestExpiry, now);
    if (dl !== null && it.expiringQty > 0) {
      if (dl < 0) out.push({ key: `expired:${it.id}`, itemId: it.id, name: it.name, reason: 'expired', priority: 80, message: `${fmtQty(it.expiringQty, it.unit)} expired ${-dl} day${dl === -1 ? '' : 's'} ago: check and discard` });
      else if (dl <= expiryDays) out.push({ key: `expiry:${it.id}`, itemId: it.id, name: it.name, reason: 'expiry', priority: 75 - dl, message: `${fmtQty(it.expiringQty, it.unit)} expires ${dl === 0 ? 'today' : dl === 1 ? 'tomorrow' : `in ${dl} days`}: use it first` });
    }
  }
  return out.sort((a, b) => b.priority - a.priority);
}

/** Round purchase suggestions to sensible shop quantities. */
export function roundBuy(q: number, unit: Unit): number {
  if (q <= 0) return 0;
  if (unit === 'G' || unit === 'ML') return Math.ceil(q / 250) * 250;
  if (unit === 'KG' || unit === 'L') return Math.ceil(q * 2) / 2;
  return Math.ceil(q);
}

export interface IngredientNeed { name: string; itemId: string | null; qty: number; unit: Unit; optional?: boolean }

/** What's missing to cook a recipe (scaled to `servings`), given current stock per item. */
export function recipeGaps(ings: IngredientNeed[], recipeServings: number, servings: number, stockByItem: Map<string, { stock: number; unit: Unit }>) {
  const scale = servings / Math.max(1, recipeServings);
  return ings
    .filter((i) => !i.optional)
    .map((i) => {
      const need = round(i.qty * scale, 3);
      const s = i.itemId ? stockByItem.get(i.itemId) : undefined;
      const have = s ? convert(s.stock, s.unit, i.unit) ?? 0 : 0;
      return { ...i, need, have: round(have, 3), missing: round(Math.max(0, need - have), 3) };
    });
}

/** Unit price trend from newest-first price records. */
export function priceTrend(rows: { price: number; qty: number; unit: Unit | null }[], unit: Unit) {
  const per = rows
    .map((r) => {
      const q = r.unit ? convert(r.qty, r.unit, unit) : r.qty;
      return q ? r.price / q : null;
    })
    .filter((x): x is number => x !== null);
  if (per.length < 2) return { latest: per[0] ?? null, avg: per[0] ?? null, direction: 'flat' as const, changePct: 0 };
  const latest = per[0];
  const prev = per.slice(1);
  const avg = prev.reduce((s, x) => s + x, 0) / prev.length;
  const changePct = round(((latest - avg) / avg) * 100, 1);
  return { latest: round(latest, 2), avg: round(avg, 2), direction: changePct > 3 ? ('up' as const) : changePct < -3 ? ('down' as const) : ('flat' as const), changePct };
}

/** Aisle sort order for the shopping list (store walk order). */
export const AISLE_ORDER = ['Produce', 'Bakery', 'Dairy', 'Meat & Fish', 'Frozen', 'Grains & Pulses', 'Spices', 'Snacks', 'Beverages', 'Household', 'Personal Care', 'Other'];
export const aisleRank = (a?: string | null) => {
  const i = AISLE_ORDER.indexOf(a ?? 'Other');
  return i === -1 ? AISLE_ORDER.length : i;
};
