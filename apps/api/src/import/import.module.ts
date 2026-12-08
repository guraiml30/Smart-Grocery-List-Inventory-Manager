import { BadRequestException, Body, Controller, Get, Injectable, Logger, Module, Param, Post, ServiceUnavailableException, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Unit } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser, Hh, HhCtx, HouseholdGuard, JwtUser } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';

class ReceiptLineDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsString() itemId?: string;
  @Type(() => Number) @IsNumber() @IsPositive() qty: number;
  @IsEnum(Unit) unit: Unit;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsString() @MaxLength(40) category?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) expiryDays?: number;
}
class CommitDto {
  @IsOptional() @IsString() @MaxLength(60) store?: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) items: ReceiptLineDto[];
}
class TextDto {
  @IsString() @MaxLength(20_000) text: string;
}

interface ParsedLine { name: string; qty: number; unit: Unit; price: number | null; category: string; expiryDays: number | null; raw: string }

/** Talks to the FastAPI ingest service (receipt OCR/NER + barcode catalogue). */
@Injectable()
export class IngestClient {
  private log = new Logger('Ingest');
  private base = process.env.INGEST_URL ?? 'http://localhost:8000';

  async call<T>(path: string, init?: RequestInit): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${this.base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      this.log.warn(`ingest unreachable: ${(e as Error).message}`);
      throw new ServiceUnavailableException('The scan service is starting up or offline. Try again in a moment.');
    }
    if (r.status === 404) return null as T;
    if (!r.ok) throw new BadRequestException((await r.json().catch(() => ({}))).detail ?? `ingest error ${r.status}`);
    return r.json() as Promise<T>;
  }
}

@Injectable()
export class ImportService {
  constructor(private prisma: PrismaService, private inv: InventoryService, private ingest: IngestClient) {}

  /** Attach existing pantry items to parsed lines so the preview shows "matches Milk" vs "new item". */
  async match(hid: string, lines: ParsedLine[]) {
    const items = await this.prisma.item.findMany({ where: { householdId: hid }, select: { id: true, name: true, defaultUnit: true } });
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    return lines.map((l) => {
      const n = norm(l.name);
      const hit = items.find((i) => norm(i.name) === n) ?? items.find((i) => n.includes(norm(i.name)) || norm(i.name).includes(n));
      return { ...l, itemId: hit?.id ?? null, matchedName: hit?.name ?? null };
    });
  }

  async commit(hid: string, userId: string, dto: CommitDto) {
    let stocked = 0;
    for (const l of dto.items) {
      await this.inv.addLot(hid, userId, {
        itemId: l.itemId, name: l.itemId ? undefined : l.name, qty: l.qty, unit: l.unit, price: l.price,
        store: dto.store, category: l.category, expiryDays: l.expiryDays,
      });
      stocked++;
    }
    return { stocked, store: dto.store ?? null };
  }

  /** Household catalogue first (you scanned it before), then the shared barcode catalogue. */
  async barcode(hid: string, code: string) {
    const clean = code.replace(/\D/g, '');
    if (clean.length < 8 || clean.length > 14) throw new BadRequestException('Barcodes are 8–14 digits (EAN-8, UPC-A, EAN-13)');
    const own = await this.prisma.item.findFirst({ where: { householdId: hid, barcode: clean } });
    if (own) return { source: 'household', barcode: clean, item: own, name: own.name, unit: own.defaultUnit, category: own.category };
    const hit = await this.ingest.call<{ name: string; unit: Unit; category: string; brand?: string; size?: string; valid: boolean } | null>(`/barcode/${clean}`);
    return hit ? { source: 'catalogue', barcode: clean, item: null, ...hit } : { source: 'unknown', barcode: clean, item: null, name: null };
  }
}

@Controller('import')
@UseGuards(HouseholdGuard)
export class ImportController {
  constructor(private svc: ImportService, private ingest: IngestClient) {}

  @Get('barcode/:code')
  barcode(@Hh() hh: HhCtx, @Param('code') code: string) {
    return this.svc.barcode(hh.id, code);
  }

  /** Step 1: OCR + parse a receipt photo → preview lines matched against your pantry (nothing saved yet). */
  @Post('receipt')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (_req, f, cb) => cb(null, /^image\/(jpeg|png|webp|heic)|application\/pdf/.test(f.mimetype)),
  }))
  async receipt(@Hh() hh: HhCtx, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Upload a JPG/PNG/WEBP/PDF receipt (max 8 MB)');
    const form = new FormData();
    form.append('file', new Blob([file.buffer as unknown as BlobPart], { type: file.mimetype }), file.originalname);
    const r = await this.ingest.call<{ engine: string; store: string | null; lines: string[]; items: ParsedLine[]; total: number | null }>('/ocr/receipt', { method: 'POST', body: form });
    return { ...r, items: await this.svc.match(hh.id, r.items) };
  }

  /** Same parser for pasted text (e.g. from a real OCR app). */
  @Post('receipt/text')
  async receiptText(@Hh() hh: HhCtx, @Body() dto: TextDto) {
    const r = await this.ingest.call<{ store: string | null; lines: string[]; items: ParsedLine[]; total: number | null }>('/parse/receipt', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: dto.text }),
    });
    return { engine: 'text', ...r, items: await this.svc.match(hh.id, r.items) };
  }

  /** Step 2: confirm → creates/matches items, adds lots and price history. */
  @Post('receipt/commit')
  commit(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Body() dto: CommitDto) {
    return this.svc.commit(hh.id, u.sub, dto);
  }
}

@Module({ imports: [InventoryModule], controllers: [ImportController], providers: [ImportService, IngestClient] })
export class ImportModule {}
