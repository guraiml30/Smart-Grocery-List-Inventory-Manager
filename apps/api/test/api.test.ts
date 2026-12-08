// HTTP checks with Supertest that need no database: auth guard, household guard, validation.
import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';

process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/none';
process.env.REDIS_HOST ??= '127.0.0.1';

describe('API guards & validation (no DB)', () => {
  let app: INestApplication;
  before(async () => {
    const { AuthModule } = await import('../src/auth/auth.module');
    const { InventoryModule } = await import('../src/inventory/inventory.module');
    const { PrismaModule } = await import('../src/prisma/prisma.module');
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const { JwtModule } = await import('@nestjs/jwt');
    const { ThrottlerModule } = await import('@nestjs/throttler');
    const mod = await Test.createTestingModule({
      imports: [JwtModule.register({ global: true, secret: 'test' }), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]), PrismaModule, AuthModule, InventoryModule],
    })
      .overrideProvider(PrismaService)
      .useValue({ householdMember: { findFirst: async () => null }, $connect: async () => undefined, onModuleInit: async () => undefined })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });
  after(async () => app?.close());

  it('rejects requests without a session', async () => {
    assert.equal((await request(app.getHttpServer()).get('/inventory/overview')).status, 401);
  });

  it('rejects users who are not in the requested household', async () => {
    const { JwtService } = await import('@nestjs/jwt');
    const token = new JwtService({ secret: 'test' }).sign({ sub: 'u1', email: 'a@b.c' });
    const r = await request(app.getHttpServer()).get('/inventory/overview').set('Authorization', `Bearer ${token}`).set('X-Household-Id', 'someone-else');
    assert.equal(r.status, 403);
  });

  it('validates registration input', async () => {
    const r = await request(app.getHttpServer()).post('/auth/register').send({ email: 'nope', password: '1' });
    assert.equal(r.status, 400);
  });
});
