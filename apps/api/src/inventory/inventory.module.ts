import { Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Unit } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser, Hh, HhCtx, HouseholdGuard, JwtUser } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { CATEGORIES, InventoryService } from './inventory.service';

class ItemDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsEnum(Unit) defaultUnit?: Unit;
  @IsOptional() @IsString() @MaxLength(32) barcode?: string;
  @IsOptional() @IsIn(CATEGORIES) category?: string;
  @IsOptional() @IsString() @MaxLength(40) preferredAisle?: string;
  @IsOptional() @IsString() @MaxLength(60) preferredStore?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minQty?: number;
}
class UpdateItemDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsEnum(Unit) defaultUnit?: Unit;
  @IsOptional() @IsString() @MaxLength(32) barcode?: string;
  @IsOptional() @IsIn(CATEGORIES) category?: string;
  @IsOptional() @IsString() @MaxLength(40) preferredAisle?: string;
  @IsOptional() @IsString() @MaxLength(60) preferredStore?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minQty?: number;
}
class LotDto {
  @IsOptional() @IsString() itemId?: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @Type(() => Number) @IsNumber() @IsPositive() qty: number;
  @IsOptional() @IsEnum(Unit) unit?: Unit;
  @IsOptional() @IsDateString() expiryAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) expiryDays?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsString() @MaxLength(60) store?: string;
  @IsOptional() @IsIn(CATEGORIES) category?: string;
  @IsOptional() @IsString() @MaxLength(200) notes?: string;
  @IsOptional() @IsString() @MaxLength(32) barcode?: string; // remembered on new items
}
class ConsumeDto {
  @IsOptional() @IsString() itemId?: string;
  @IsOptional() @IsString() lotId?: string;
  @Type(() => Number) @IsNumber() @IsPositive() qty: number;
  @IsOptional() @IsEnum(Unit) unit?: Unit;
}
class DiscardDto {
  @IsString() lotId: string;
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() qty?: number;
}

@Controller('inventory')
@UseGuards(HouseholdGuard)
export class InventoryController {
  constructor(private inv: InventoryService, private prisma: PrismaService) {}

  @Get('overview')
  overview(@Hh() hh: HhCtx) {
    return this.inv.overview(hh.id);
  }

  @Get('categories')
  categories() {
    return CATEGORIES;
  }

  @Get('items/search')
  search(@Hh() hh: HhCtx, @Query('q') q = '') {
    return this.inv.search(hh.id, q.trim());
  }

  @Post('items')
  createItem(@Hh() hh: HhCtx, @Body() dto: ItemDto) {
    return this.prisma.item.create({ data: { ...dto, preferredAisle: dto.preferredAisle ?? dto.category ?? 'Other', householdId: hh.id } });
  }

  @Patch('items/:id')
  async updateItem(@Hh() hh: HhCtx, @Param('id') id: string, @Body() dto: UpdateItemDto) {
    await this.inv.item(hh.id, id);
    return this.prisma.item.update({ where: { id }, data: dto });
  }

  @Delete('items/:id')
  async deleteItem(@Hh() hh: HhCtx, @Param('id') id: string) {
    await this.inv.item(hh.id, id);
    await this.prisma.item.delete({ where: { id } });
    return { ok: true };
  }

  @Post('lots')
  addLot(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Body() dto: LotDto) {
    return this.inv.addLot(hh.id, u.sub, dto);
  }

  @Delete('lots/:id')
  async deleteLot(@Hh() hh: HhCtx, @Param('id') id: string) {
    const { count } = await this.prisma.inventoryLot.deleteMany({ where: { id, item: { householdId: hh.id } } });
    if (!count) throw new NotFoundException('Lot not found');
    return { ok: true };
  }

  @Post('consume')
  consume(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Body() dto: ConsumeDto) {
    return this.inv.consume(hh.id, u.sub, dto);
  }

  @Post('discard')
  discard(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Body() dto: DiscardDto) {
    return this.inv.discard(hh.id, u.sub, dto.lotId, dto.qty);
  }
}

@Module({ controllers: [InventoryController], providers: [InventoryService], exports: [InventoryService] })
export class InventoryModule {}
