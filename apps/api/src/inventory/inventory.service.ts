import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Unit } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ItemSnapshot, LotLike, convert, daysUntil, fifoOrder, planConsumption, remaining, round, stockOf, usageRate,
} from '../common/logic';

export const CATEGORIES = ['Produce', 'Bakery', 'Dairy', 'Meat & Fish', 'Frozen', 'Grains & Pulses', 'Spices', 'Snacks', 'Beverages', 'Household', 'Personal Care', 'Other'];

// recent usage only (rate uses a 30-day window); static shape so the type can be derived
const itemInclude = { inventory: true, usage: { orderBy: { at: 'desc' as const }, take: 200 } } satisfies Prisma.ItemInclude;
type ItemWithLots = Prisma.ItemGetPayload<{ include: typeof itemInclude }>;

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  // ── items ────────────────────────────────────────────────────────────────
  async item(hid: string, id: string) {
    const it = await this.prisma.item.findFirst({ where: { id, householdId: hid } });
    if (!it) throw new NotFoundException('Item not found');
    return it;
  }

  /** Find by name (case-insensitive) or create; used by quick-add, receipts and barcodes. */
  async upsertItem(hid: string, name: string, data: { unit?: Unit; category?: string; barcode?: string; aisle?: string } = {}) {
    const clean = name.trim().replace(/\s+/g, ' ');
    const found = await this.prisma.item.findFirst({ where: { householdId: hid, name: { equals: clean, mode: 'insensitive' } } });
    if (found) {
      if (data.barcode && !found.barcode) return this.prisma.item.update({ where: { id: found.id }, data: { barcode: data.barcode } });
      return found;
    }
    return this.prisma.item.create({
      data: {
        householdId: hid, name: clean, defaultUnit: data.unit ?? 'PIECE', barcode: data.barcode,
        category: data.category ?? 'Other', preferredAisle: data.aisle ?? data.category ?? 'Other',
      },
    });
  }

  search(hid: string, q: string) {
    return this.prisma.item.findMany({
      where: { householdId: hid, OR: [{ name: { contains: q, mode: 'insensitive' } }, { barcode: q }] },
      take: 8,
      orderBy: { name: 'asc' },
    });
  }

  // ── snapshots (stock, usage, expiry) ────────────────────────────────────
  toLots(it: ItemWithLots): LotLike[] {
    return it.inventory.map((l) => ({ ...l, unit: l.unit as LotLike['unit'] }));
  }

  snapshot(it: ItemWithLots, onList: Set<string>, expiryDays: number, now = new Date()): ItemSnapshot & { lots: LotLike[] } {
    const lots = this.toLots(it).filter((l) => remaining(l) > 0);
    const unit = it.defaultUnit as LotLike['unit'];
    const expiring = lots.filter((l) => l.expiryAt && (daysUntil(l.expiryAt, now) ?? 99) <= expiryDays);
    const nearest = fifoOrder(lots).find((l) => l.expiryAt)?.expiryAt ?? null;
    return {
      id: it.id, name: it.name, unit, minQty: it.minQty, stock: stockOf(lots, unit),
      dailyUse: usageRate(it.usage.map((u) => ({ qty: u.qty, at: u.at, kind: u.kind })), now),
      nearestExpiry: nearest, expiringQty: stockOf(expiring, unit), onList: onList.has(it.id), lots,
    };
  }

  async snapshots(hid: string) {
    const [items, h, open] = await Promise.all([
      this.prisma.item.findMany({ where: { householdId: hid }, include: itemInclude, orderBy: { name: 'asc' } }),
      this.prisma.household.findUniqueOrThrow({ where: { id: hid } }),
      this.prisma.groceryEntry.findMany({ where: { list: { householdId: hid }, checked: false, itemId: { not: null } }, select: { itemId: true } }),
    ]);
    const onList = new Set(open.map((e) => e.itemId!));
    return { items, expiryDays: h.expiryDays, snaps: items.map((it) => this.snapshot(it, onList, h.expiryDays)) };
  }

  /** Pantry view: every item with stock, status and its open lots (expiry heat). */
  async overview(hid: string) {
    const { items, snaps, expiryDays } = await this.snapshots(hid);
    const now = new Date();
    return snaps.map((s, i) => {
      const it = items[i];
      const dl = daysUntil(s.nearestExpiry, now);
      return {
        id: it.id, name: it.name, category: it.category, aisle: it.preferredAisle, barcode: it.barcode, unit: it.defaultUnit,
        minQty: it.minQty, stock: s.stock, dailyUse: s.dailyUse, daysOfStock: s.dailyUse > 0 ? round(s.stock / s.dailyUse, 1) : null,
        nearestExpiry: s.nearestExpiry, daysLeft: dl, onList: s.onList,
        status: s.stock === 0 ? 'out' : dl !== null && dl < 0 ? 'expired' : dl !== null && dl <= expiryDays ? 'expiring' : s.minQty > 0 && s.stock < s.minQty ? 'low' : 'ok',
        lots: fifoOrder(s.lots).map((l) => ({ id: l.id, remaining: remaining(l), unit: l.unit, expiryAt: l.expiryAt, boughtAt: l.boughtAt, daysLeft: daysUntil(l.expiryAt, now) })),
      };
    });
  }

  // ── stock in / out ──────────────────────────────────────────────────────
  async addLot(hid: string, userId: string, dto: { itemId?: string; name?: string; qty: number; unit?: Unit; expiryAt?: string; expiryDays?: number; price?: number; store?: string; category?: string; notes?: string; barcode?: string }) {
    if (!dto.itemId && !dto.name) throw new BadRequestException('itemId or name is required');
    const item = dto.itemId ? await this.item(hid, dto.itemId) : await this.upsertItem(hid, dto.name!, { unit: dto.unit, category: dto.category, barcode: dto.barcode });
    const unit = dto.unit ?? item.defaultUnit;
    const expiryAt = dto.expiryAt ? new Date(dto.expiryAt) : dto.expiryDays ? new Date(Date.now() + dto.expiryDays * 86_400_000) : null;
    const lot = await this.prisma.inventoryLot.create({ data: { itemId: item.id, qty: dto.qty, unit, expiryAt, notes: dto.notes ?? dto.store } });
    if (dto.price !== undefined && dto.price > 0) {
      await this.prisma.priceHistory.create({ data: { itemId: item.id, price: dto.price, qty: dto.qty, unit, store: dto.store } });
    }
    return { lot, item };
  }

  /** Consume by item (FEFO across lots, any convertible unit) or from one specific lot. */
  async consume(hid: string, userId: string, dto: { itemId?: string; lotId?: string; qty: number; unit?: Unit }, kind: 'consume' | 'cook' = 'consume') {
    if (dto.lotId) {
      const lot = await this.prisma.inventoryLot.findFirst({ where: { id: dto.lotId, item: { householdId: hid } }, include: { item: true } });
      if (!lot) throw new NotFoundException('Lot not found');
      const take = Math.min(dto.qty, remaining({ ...lot, unit: lot.unit as LotLike['unit'] }));
      await this.prisma.inventoryLot.update({ where: { id: lot.id }, data: { consumedQty: { increment: take } } });
      await this.logUsage(lot.itemId, convert(take, lot.unit as LotLike['unit'], lot.item.defaultUnit as LotLike['unit']) ?? take, kind, userId);
      return { consumed: take, shortfall: round(dto.qty - take, 3) };
    }
    if (!dto.itemId) throw new BadRequestException('itemId or lotId is required');
    const item = await this.prisma.item.findFirst({ where: { id: dto.itemId, householdId: hid }, include: { inventory: true } });
    if (!item) throw new NotFoundException('Item not found');
    const unit = (dto.unit ?? item.defaultUnit) as LotLike['unit'];
    const plan = planConsumption(item.inventory.map((l) => ({ ...l, unit: l.unit as LotLike['unit'] })), dto.qty, unit);
    await this.prisma.$transaction(plan.takes.map((t) => this.prisma.inventoryLot.update({ where: { id: t.lotId }, data: { consumedQty: { increment: t.take } } })));
    const used = round(dto.qty - plan.shortfall, 4);
    if (used > 0) await this.logUsage(item.id, convert(used, unit, item.defaultUnit as LotLike['unit']) ?? used, kind, userId);
    return { consumed: used, shortfall: plan.shortfall, lots: plan.takes };
  }

  /** Throw away (waste): whole lot by default. */
  async discard(hid: string, userId: string, lotId: string, qty?: number) {
    const lot = await this.prisma.inventoryLot.findFirst({ where: { id: lotId, item: { householdId: hid } }, include: { item: true } });
    if (!lot) throw new NotFoundException('Lot not found');
    const left = remaining({ ...lot, unit: lot.unit as LotLike['unit'] });
    const take = Math.min(qty ?? left, left);
    await this.prisma.inventoryLot.update({ where: { id: lot.id }, data: { discardedQty: { increment: take } } });
    await this.logUsage(lot.itemId, convert(take, lot.unit as LotLike['unit'], lot.item.defaultUnit as LotLike['unit']) ?? take, 'discard', userId);
    return { discarded: take };
  }

  private logUsage(itemId: string, qty: number, kind: string, userId?: string) {
    return this.prisma.usageEvent.create({ data: { itemId, qty: round(qty, 4), kind, userId } });
  }
}
