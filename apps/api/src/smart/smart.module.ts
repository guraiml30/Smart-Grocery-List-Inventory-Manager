import { Body, Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Param, Post, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsString } from 'class-validator';
import { Queue, Worker } from 'bullmq';
import { Hh, HhCtx, HouseholdGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';
import { ListModule, ListService } from '../list/list.module';
import { buildSuggestions, convert, LotLike, round } from '../common/logic';

class ApplyDto {
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) keys: string[];
}

/** Low-stock, predicted run-out and expiry suggestions + the dashboard + the daily digest. */
@Injectable()
export class SmartService {
  constructor(private prisma: PrismaService, private inv: InventoryService, private list: ListService) {}

  async suggestions(hid: string) {
    const { snaps, expiryDays } = await this.inv.snapshots(hid);
    return buildSuggestions(snaps, new Date(), expiryDays);
  }

  /** Add the chosen restock suggestions to the main list (expiry ones are informational). */
  async apply(hid: string, keys: string[]) {
    const all = await this.suggestions(hid);
    let added = 0;
    for (const s of all.filter((x) => keys.includes(x.key) && x.qty)) {
      await this.list.add(hid, undefined, { itemId: s.itemId, qty: s.qty, unit: s.unit, source: s.reason });
      added++;
    }
    return { added };
  }

  async dashboard(hid: string) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [overview, suggestions, listView, spend, wasteEvents, usageEvents] = await Promise.all([
      this.inv.overview(hid),
      this.suggestions(hid),
      this.list.view(hid),
      this.prisma.priceHistory.aggregate({ where: { item: { householdId: hid }, recordedAt: { gte: monthStart } }, _sum: { price: true } }),
      this.prisma.usageEvent.findMany({ where: { item: { householdId: hid }, kind: 'discard', at: { gte: monthStart } }, include: { item: { include: { prices: { orderBy: { recordedAt: 'desc' }, take: 1 } } } } }),
      this.prisma.usageEvent.count({ where: { item: { householdId: hid }, kind: { in: ['consume', 'cook'] }, at: { gte: monthStart } } }),
    ]);
    // waste value ≈ discarded qty × last known unit price
    const wasteValue = wasteEvents.reduce((s, e) => {
      const p = e.item.prices[0];
      if (!p) return s;
      const q = p.unit ? convert(e.qty, e.item.defaultUnit as LotLike['unit'], p.unit as LotLike['unit']) : e.qty;
      return s + (q !== null ? (p.price / (p.qty || 1)) * q : 0);
    }, 0);
    const count = (st: string) => overview.filter((o) => o.status === st).length;
    return {
      items: overview.length,
      inStock: overview.filter((o) => o.stock > 0).length,
      expiring: count('expiring'),
      expired: count('expired'),
      low: count('low') + count('out'),
      listOpen: listView.open,
      listEstimate: listView.estimate,
      spendThisMonth: round(spend._sum.price ?? 0, 0),
      wasteThisMonth: round(wasteValue, 0),
      wasteEvents: wasteEvents.length,
      usageEvents,
      suggestions: suggestions.slice(0, 8),
      expiringSoon: overview
        .flatMap((o) => o.lots.filter((l) => l.daysLeft !== null && l.daysLeft <= 7).map((l) => ({ itemId: o.id, name: o.name, ...l })))
        .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
        .slice(0, 8),
    };
  }

  /** Daily digest → notifications (deduped per item per day so re-runs are harmless). */
  async digest(hid: string) {
    const day = new Date().toISOString().slice(0, 10);
    const s = await this.suggestions(hid);
    let created = 0;
    for (const x of s) {
      const title = { lowstock: `Running low: ${x.name}`, predicted: `${x.name} will run out soon`, expiry: `Use soon: ${x.name}`, expired: `Expired: ${x.name}` }[x.reason];
      try {
        await this.prisma.notification.create({ data: { householdId: hid, kind: x.reason, title, body: x.message, dedupeKey: `${x.key}:${day}` } });
        created++;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    return { suggestions: s.length, created };
  }
}

/**
 * BullMQ on Redis: one repeatable "daily-digest" job at 07:00 (DIGEST_TZ, default Asia/Kolkata)
 * that fans out over every household. Falls back to an in-process timer if Redis is down.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Jobs');
  private queue?: Queue;
  private worker?: Worker;
  private timer?: NodeJS.Timeout;
  constructor(private prisma: PrismaService, private smart: SmartService) {}

  async runAll() {
    const hhs = await this.prisma.household.findMany({ select: { id: true } });
    let created = 0;
    for (const h of hhs) created += (await this.smart.digest(h.id)).created;
    this.log.log(`daily digest: ${hhs.length} households, ${created} notifications`);
    return { households: hhs.length, created };
  }

  async onModuleInit() {
    setTimeout(() => this.runAll().catch((e) => this.log.warn(`digest failed: ${e.message}`)), 10_000); // catch up at boot
    const connection = { host: process.env.REDIS_HOST ?? 'localhost', port: Number(process.env.REDIS_PORT ?? 6379), maxRetriesPerRequest: null };
    try {
      this.queue = new Queue('pantry-jobs', { connection });
      await this.queue.add('daily-digest', {}, { repeat: { pattern: '0 7 * * *', tz: process.env.DIGEST_TZ ?? 'Asia/Kolkata' }, jobId: 'daily-digest', removeOnComplete: 20, removeOnFail: 50 });
      this.worker = new Worker('pantry-jobs', () => this.runAll(), { connection });
      this.worker.on('failed', (_j, err) => this.log.warn(`job failed: ${err.message}`));
      this.log.log('daily digest scheduled at 07:00 on BullMQ');
    } catch (e) {
      this.log.warn(`Redis unavailable (${(e as Error).message}); using an in-process 24h timer`);
      this.timer = setInterval(() => this.runAll().catch(() => undefined), 24 * 3600_000);
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.worker?.close();
    await this.queue?.close();
  }
}

@Controller()
@UseGuards(HouseholdGuard)
export class SmartController {
  constructor(private smart: SmartService, private jobs: JobsService, private prisma: PrismaService) {}

  @Get('suggestions')
  suggestions(@Hh() hh: HhCtx) {
    return this.smart.suggestions(hh.id);
  }

  @Post('suggestions/apply')
  apply(@Hh() hh: HhCtx, @Body() dto: ApplyDto) {
    return this.smart.apply(hh.id, dto.keys);
  }

  @Get('dashboard')
  dashboard(@Hh() hh: HhCtx) {
    return this.smart.dashboard(hh.id);
  }

  @Get('notifications')
  async notifications(@Hh() hh: HhCtx) {
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({ where: { householdId: hh.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.prisma.notification.count({ where: { householdId: hh.id, read: false } }),
    ]);
    return { items, unread };
  }

  @Post('notifications/read-all')
  async readAll(@Hh() hh: HhCtx) {
    return { updated: (await this.prisma.notification.updateMany({ where: { householdId: hh.id, read: false }, data: { read: true } })).count };
  }

  /** Run the digest now for this household (handy for demos). */
  @Post('jobs/digest')
  digest(@Hh() hh: HhCtx) {
    return this.smart.digest(hh.id);
  }
}

@Module({ imports: [InventoryModule, ListModule], controllers: [SmartController], providers: [SmartService, JobsService], exports: [SmartService] })
export class SmartModule {}
