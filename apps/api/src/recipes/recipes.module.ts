import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Unit } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser, Hh, HhCtx, HouseholdGuard, JwtUser } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';
import { ListModule, ListService } from '../list/list.module';
import { LotLike, recipeGaps, stockOf } from '../common/logic';

class IngredientDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsString() itemId?: string;
  @Type(() => Number) @IsNumber() @IsPositive() qty: number;
  @IsEnum(Unit) unit: Unit;
  @IsOptional() @IsBoolean() optional?: boolean;
}
class RecipeDto {
  @IsString() @MaxLength(120) title: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) servings?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1440) minutes?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
  @IsString() @MaxLength(20_000) stepsMd: string;
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => IngredientDto) ingredients: IngredientDto[];
}
class ServingsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) servings?: number;
}

@Injectable()
export class RecipesService {
  constructor(private prisma: PrismaService, private inv: InventoryService, private list: ListService) {}

  async stockMap(hid: string) {
    const items = await this.prisma.item.findMany({ where: { householdId: hid }, include: { inventory: true } });
    return new Map(items.map((it) => [it.id, { stock: stockOf(it.inventory.map((l) => ({ ...l, unit: l.unit as LotLike['unit'] })), it.defaultUnit as LotLike['unit']), unit: it.defaultUnit as LotLike['unit'] }]));
  }

  async get(hid: string, id: string) {
    const r = await this.prisma.recipe.findFirst({ where: { id, householdId: hid }, include: { ingredients: true } });
    if (!r) throw new NotFoundException('Recipe not found');
    return r;
  }

  gaps(r: Awaited<ReturnType<RecipesService['get']>>, servings: number, stock: Awaited<ReturnType<RecipesService['stockMap']>>) {
    return recipeGaps(r.ingredients.map((i) => ({ ...i, unit: i.unit as LotLike['unit'] })), r.servings, servings, stock);
  }

  /** All recipes with "can I cook this now?" status. */
  async all(hid: string) {
    const [recipes, stock] = await Promise.all([this.prisma.recipe.findMany({ where: { householdId: hid }, include: { ingredients: true }, orderBy: { title: 'asc' } }), this.stockMap(hid)]);
    return recipes
      .map((r) => {
        const g = this.gaps(r, r.servings, stock);
        const missing = g.filter((x) => x.missing > 0);
        return { id: r.id, title: r.title, servings: r.servings, minutes: r.minutes, tags: r.tags, ingredients: r.ingredients.length, missing: missing.length, missingNames: missing.map((m) => m.name), cookable: missing.length === 0 };
      })
      .sort((a, b) => a.missing - b.missing);
  }

  async detail(hid: string, id: string, servings?: number) {
    const r = await this.get(hid, id);
    const s = servings ?? r.servings;
    return { ...r, servingsShown: s, ingredients: this.gaps(r, s, await this.stockMap(hid)) };
  }

  /** Map ingredient names to pantry items (creating catalog items) so stock can be tracked. */
  private async resolve(hid: string, ings: IngredientDto[]) {
    return Promise.all(ings.map(async (i) => ({ ...i, itemId: i.itemId ?? (await this.inv.upsertItem(hid, i.name, { unit: i.unit })).id })));
  }

  async create(hid: string, dto: RecipeDto) {
    const ings = await this.resolve(hid, dto.ingredients);
    return this.prisma.recipe.create({ data: { householdId: hid, title: dto.title, servings: dto.servings ?? 2, minutes: dto.minutes, tags: dto.tags ?? [], stepsMd: dto.stepsMd, ingredients: { create: ings } } });
  }

  async update(hid: string, id: string, dto: RecipeDto) {
    await this.get(hid, id);
    const ings = await this.resolve(hid, dto.ingredients);
    return this.prisma.$transaction([
      this.prisma.recipeIngredient.deleteMany({ where: { recipeId: id } }),
      this.prisma.recipe.update({ where: { id }, data: { title: dto.title, servings: dto.servings, minutes: dto.minutes, tags: dto.tags, stepsMd: dto.stepsMd, ingredients: { create: ings } } }),
    ]);
  }

  /** "Plan this meal": only the missing amounts go on the list (merged with what's already there). */
  async addMissing(hid: string, id: string, servings?: number) {
    const d = await this.detail(hid, id, servings);
    const missing = d.ingredients.filter((i) => i.missing > 0);
    for (const m of missing) await this.list.add(hid, undefined, { itemId: m.itemId ?? undefined, name: m.itemId ? undefined : m.name, qty: m.missing, unit: m.unit as Unit, source: 'recipe', note: `for ${d.title}` });
    return { added: missing.length, recipe: d.title };
  }

  /** "Cooked it": deduct ingredients from the pantry (FEFO); reports anything that was short. */
  async cook(hid: string, userId: string, id: string, servings?: number) {
    const d = await this.detail(hid, id, servings);
    const short: string[] = [];
    for (const i of d.ingredients) {
      if (!i.itemId || i.need <= 0) continue;
      const r = await this.inv.consume(hid, userId, { itemId: i.itemId, qty: i.need, unit: i.unit as Unit }, 'cook').catch(() => ({ shortfall: i.need }));
      if (r.shortfall > 0) short.push(i.name);
    }
    return { cooked: d.title, short };
  }
}

@Controller('recipes')
@UseGuards(HouseholdGuard)
export class RecipesController {
  constructor(private svc: RecipesService, private prisma: PrismaService) {}

  @Get() all(@Hh() hh: HhCtx) { return this.svc.all(hh.id); }
  @Get(':id') detail(@Hh() hh: HhCtx, @Param('id') id: string, @Query() q: ServingsDto) { return this.svc.detail(hh.id, id, q.servings); }
  @Post() create(@Hh() hh: HhCtx, @Body() dto: RecipeDto) { return this.svc.create(hh.id, dto); }
  @Patch(':id') update(@Hh() hh: HhCtx, @Param('id') id: string, @Body() dto: RecipeDto) { return this.svc.update(hh.id, id, dto); }
  @Delete(':id')
  async remove(@Hh() hh: HhCtx, @Param('id') id: string) {
    const { count } = await this.prisma.recipe.deleteMany({ where: { id, householdId: hh.id } });
    if (!count) throw new BadRequestException('Recipe not found');
    return { ok: true };
  }
  @Post(':id/add-missing') addMissing(@Hh() hh: HhCtx, @Param('id') id: string, @Body() dto: ServingsDto) { return this.svc.addMissing(hh.id, id, dto.servings); }
  @Post(':id/cook') cook(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Param('id') id: string, @Body() dto: ServingsDto) { return this.svc.cook(hh.id, u.sub, id, dto.servings); }
}

@Module({ imports: [InventoryModule, ListModule], controllers: [RecipesController], providers: [RecipesService] })
export class RecipesModule {}
