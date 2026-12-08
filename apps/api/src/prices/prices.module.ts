import { Body, Controller, Get, Module, Param, Post, UseGuards } from '@nestjs/common';
import { Unit } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { Hh, HhCtx, HouseholdGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';
import { LotLike, convert, priceTrend, round } from '../common/logic';

class PriceDto {
  @IsString() itemId: string;
  @Type(() => Number) @IsNumber() @IsPositive() price: number;
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() qty?: number;
  @IsOptional() @IsEnum(Unit) unit?: Unit;
  @IsOptional() @IsString() @MaxLength(60) store?: string;
}

@Controller('prices')
@UseGuards(HouseholdGuard)
export class PricesController {
  constructor(private prisma: PrismaService, private inv: InventoryService) {}

  /** Every item with a price: latest unit price, trend arrow vs earlier purchases, cheapest store. */
  @Get()
  async overview(@Hh() hh: HhCtx) {
    const items = await this.prisma.item.findMany({
      where: { householdId: hh.id, prices: { some: {} } },
      include: { prices: { orderBy: { recordedAt: 'desc' }, take: 10 } },
      orderBy: { name: 'asc' },
    });
    return items.map((it) => {
      const unit = it.defaultUnit as LotLike['unit'];
      const t = priceTrend(it.prices.map((p) => ({ price: p.price, qty: p.qty, unit: p.unit as LotLike['unit'] | null })), unit);
      const byStore = new Map<string, number>();
      for (const p of it.prices) {
        const q = p.unit ? convert(p.qty, p.unit as LotLike['unit'], unit) : p.qty;
        if (!q || !p.store) continue;
        const per = p.price / q;
        byStore.set(p.store, Math.min(byStore.get(p.store) ?? Infinity, per));
      }
      const cheapest = [...byStore.entries()].sort((a, b) => a[1] - b[1])[0];
      return {
        itemId: it.id, name: it.name, unit, category: it.category, ...t, records: it.prices.length,
        lastStore: it.prices[0]?.store ?? null, lastDate: it.prices[0]?.recordedAt,
        cheapestStore: cheapest ? { store: cheapest[0], unitPrice: round(cheapest[1], 2) } : null,
      };
    });
  }

  /** Last 5 prices (spec) plus the trend. */
  @Get('item/:itemId/history')
  async history(@Hh() hh: HhCtx, @Param('itemId') itemId: string) {
    const it = await this.inv.item(hh.id, itemId);
    const rows = await this.prisma.priceHistory.findMany({ where: { itemId }, orderBy: { recordedAt: 'desc' }, take: 5 });
    return { item: { id: it.id, name: it.name, unit: it.defaultUnit }, rows, trend: priceTrend(rows.map((r) => ({ price: r.price, qty: r.qty, unit: r.unit as LotLike['unit'] | null })), it.defaultUnit as LotLike['unit']) };
  }

  @Post()
  async add(@Hh() hh: HhCtx, @Body() dto: PriceDto) {
    const it = await this.inv.item(hh.id, dto.itemId);
    return this.prisma.priceHistory.create({ data: { itemId: it.id, price: dto.price, qty: dto.qty ?? 1, unit: dto.unit ?? it.defaultUnit, store: dto.store } });
  }
}

@Module({ imports: [InventoryModule], controllers: [PricesController] })
export class PricesModule {}
