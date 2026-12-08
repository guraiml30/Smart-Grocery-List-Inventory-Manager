import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Unit } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser, Hh, HhCtx, HouseholdGuard, JwtUser } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';
import { aisleRank, convert, LotLike, round } from '../common/logic';

class EntryDto {
  @IsOptional() @IsString() itemId?: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string; // quick add: creates/matches an item
  @IsOptional() @IsString() @MaxLength(120) customText?: string; // free text, not tracked in pantry
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() qty?: number;
  @IsOptional() @IsEnum(Unit) unit?: Unit;
  @IsOptional() @IsString() @MaxLength(20) source?: string;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
  @IsOptional() @IsDateString() neededBy?: string;
}
class PatchEntryDto {
  @IsOptional() @IsBoolean() checked?: boolean;
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() qty?: number;
  @IsOptional() @IsEnum(Unit) unit?: Unit;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}
class PurchaseDto {
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsString() @MaxLength(60) store?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) expiryDays?: number;
}
class CheckoutDto {
  @IsOptional() @IsString() @MaxLength(60) store?: string;
}

@Injectable()
export class ListService {
  constructor(private prisma: PrismaService, private inv: InventoryService) {}

  async list(hid: string, listId?: string) {
    const l = listId
      ? await this.prisma.groceryList.findFirst({ where: { id: listId, householdId: hid } })
      : (await this.prisma.groceryList.findFirst({ where: { householdId: hid }, orderBy: { createdAt: 'asc' } })) ??
        (await this.prisma.groceryList.create({ data: { householdId: hid, title: 'Main List' } }));
    if (!l) throw new NotFoundException('List not found');
    return l;
  }

  /** Entries grouped by aisle in store-walk order; `version` lets clients poll cheaply for shared changes. */
  async view(hid: string, listId?: string) {
    const l = await this.list(hid, listId);
    const entries = await this.prisma.groceryEntry.findMany({
      where: { listId: l.id },
      include: { item: { select: { id: true, name: true, category: true, preferredAisle: true, preferredStore: true, defaultUnit: true, prices: { orderBy: { recordedAt: 'desc' }, take: 1 } } } },
      orderBy: [{ checked: 'asc' }, { createdAt: 'asc' }],
    });
    const latest = entries.reduce((m, e) => Math.max(m, e.updatedAt.getTime()), l.updatedAt.getTime());
    const groups = new Map<string, typeof entries>();
    for (const e of entries) {
      const aisle = e.item?.preferredAisle ?? e.item?.category ?? 'Other';
      groups.set(aisle, [...(groups.get(aisle) ?? []), e]);
    }
    const estimate = entries
      .filter((e) => !e.checked && e.item?.prices[0])
      .reduce((s, e) => {
        const p = e.item!.prices[0];
        const q = e.qty && e.unit && p.unit ? convert(e.qty, e.unit as LotLike['unit'], p.unit as LotLike['unit']) : e.qty ?? p.qty;
        return s + (q ? (p.price / (p.qty || 1)) * q : p.price);
      }, 0);
    return {
      id: l.id,
      title: l.title,
      version: `${entries.length}:${latest}`,
      open: entries.filter((e) => !e.checked).length,
      estimate: round(estimate, 0),
      aisles: [...groups.entries()].sort((a, b) => aisleRank(a[0]) - aisleRank(b[0])).map(([aisle, items]) => ({ aisle, entries: items })),
    };
  }

  private touch(listId: string) {
    return this.prisma.groceryList.update({ where: { id: listId }, data: { updatedAt: new Date() } });
  }

  /** Adds an entry; if the same item is already open on the list, merges the quantity instead of duplicating. */
  async add(hid: string, listId: string | undefined, dto: EntryDto) {
    const l = await this.list(hid, listId);
    let itemId = dto.itemId;
    if (itemId) await this.inv.item(hid, itemId);
    else if (dto.name) itemId = (await this.inv.upsertItem(hid, dto.name, { unit: dto.unit })).id;
    else if (!dto.customText) throw new BadRequestException('Give an itemId, a name or customText');

    if (itemId) {
      const open = await this.prisma.groceryEntry.findFirst({ where: { listId: l.id, itemId, checked: false } });
      if (open) {
        const add = dto.qty && dto.unit && open.unit ? convert(dto.qty, dto.unit as LotLike['unit'], open.unit as LotLike['unit']) : dto.qty ?? null;
        if (add !== null && open.qty) {
          await this.touch(l.id);
          return this.prisma.groceryEntry.update({ where: { id: open.id }, data: { qty: round(open.qty + add, 3) } });
        }
        return open;
      }
    }
    await this.touch(l.id);
    return this.prisma.groceryEntry.create({
      data: {
        listId: l.id, itemId, customText: itemId ? null : dto.customText, qty: dto.qty, unit: dto.unit,
        source: dto.source ?? 'manual', note: dto.note, neededBy: dto.neededBy ? new Date(dto.neededBy) : null,
      },
    });
  }

  private async entry(hid: string, id: string) {
    const e = await this.prisma.groceryEntry.findFirst({ where: { id, list: { householdId: hid } }, include: { item: true } });
    if (!e) throw new NotFoundException('Entry not found');
    return e;
  }

  async patch(hid: string, userId: string, id: string, dto: PatchEntryDto) {
    const e = await this.entry(hid, id);
    await this.touch(e.listId);
    return this.prisma.groceryEntry.update({
      where: { id },
      data: { ...dto, ...(dto.checked !== undefined ? { checkedBy: dto.checked ? userId : null } : {}) },
    });
  }

  async remove(hid: string, id: string) {
    const e = await this.entry(hid, id);
    await this.prisma.groceryEntry.delete({ where: { id } });
    await this.touch(e.listId);
    return { ok: true };
  }

  /** Bought it: check off + put it in the pantry (+ record the price). */
  async purchase(hid: string, userId: string, id: string, dto: PurchaseDto) {
    const e = await this.entry(hid, id);
    if (!e.itemId || !e.item) {
      await this.patch(hid, userId, id, { checked: true });
      return { checked: true, stocked: false };
    }
    await this.inv.addLot(hid, userId, {
      itemId: e.itemId, qty: e.qty ?? 1, unit: e.unit ?? e.item.defaultUnit, price: dto.price, store: dto.store ?? e.item.preferredStore ?? undefined, expiryDays: dto.expiryDays,
    });
    await this.patch(hid, userId, id, { checked: true });
    return { checked: true, stocked: true };
  }

  /** After shopping: everything ticked goes into the pantry and leaves the list. */
  async checkout(hid: string, userId: string, listId: string | undefined, store?: string) {
    const l = await this.list(hid, listId);
    const done = await this.prisma.groceryEntry.findMany({ where: { listId: l.id, checked: true }, include: { item: true } });
    let stocked = 0;
    for (const e of done) {
      if (e.itemId && e.item) {
        await this.inv.addLot(hid, userId, { itemId: e.itemId, qty: e.qty ?? 1, unit: e.unit ?? e.item.defaultUnit, store });
        stocked++;
      }
    }
    await this.prisma.groceryEntry.deleteMany({ where: { listId: l.id, checked: true } });
    await this.touch(l.id);
    return { removed: done.length, stocked };
  }
}

@Controller('list')
@UseGuards(HouseholdGuard)
export class ListController {
  constructor(private svc: ListService, private prisma: PrismaService) {}

  @Get()
  lists(@Hh() hh: HhCtx) {
    return this.prisma.groceryList.findMany({ where: { householdId: hh.id }, include: { _count: { select: { entries: true } } }, orderBy: { createdAt: 'asc' } });
  }

  /** The household's main list (created on demand). */
  @Get('current')
  current(@Hh() hh: HhCtx) {
    return this.svc.view(hh.id);
  }

  /** Cheap change check for shared-list sync: returns only the version unless it changed. */
  @Get('current/version')
  async version(@Hh() hh: HhCtx, @Query('v') v?: string) {
    const view = await this.svc.view(hh.id);
    return view.version === v ? { changed: false, version: v } : { changed: true, ...view };
  }

  @Post('current/entries')
  add(@Hh() hh: HhCtx, @Body() dto: EntryDto) {
    return this.svc.add(hh.id, undefined, dto);
  }

  @Patch('entries/:id')
  patch(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Param('id') id: string, @Body() dto: PatchEntryDto) {
    return this.svc.patch(hh.id, u.sub, id, dto);
  }

  /** Spec-compatible alias: PATCH /list/entry/:id/check { checked } */
  @Patch('entry/:id/check')
  check(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Param('id') id: string, @Body() dto: PatchEntryDto) {
    return this.svc.patch(hh.id, u.sub, id, { checked: dto.checked });
  }

  @Post('entries/:id/purchase')
  purchase(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Param('id') id: string, @Body() dto: PurchaseDto) {
    return this.svc.purchase(hh.id, u.sub, id, dto);
  }

  @Delete('entries/:id')
  remove(@Hh() hh: HhCtx, @Param('id') id: string) {
    return this.svc.remove(hh.id, id);
  }

  @Post('current/checkout')
  checkout(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Body() dto: CheckoutDto) {
    return this.svc.checkout(hh.id, u.sub, undefined, dto.store);
  }

  @Post('current/clear-checked')
  async clear(@Hh() hh: HhCtx) {
    const l = await this.svc.list(hh.id);
    return { removed: (await this.prisma.groceryEntry.deleteMany({ where: { listId: l.id, checked: true } })).count };
  }
}

@Module({ imports: [InventoryModule], controllers: [ListController], providers: [ListService], exports: [ListService] })
export class ListModule {}
