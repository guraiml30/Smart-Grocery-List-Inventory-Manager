import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';
import { AuthModule } from './auth/auth.module';
import { HouseholdsModule } from './households/households.module';
import { InventoryModule } from './inventory/inventory.module';
import { ListModule } from './list/list.module';
import { SmartModule } from './smart/smart.module';
import { RecipesModule } from './recipes/recipes.module';
import { PricesModule } from './prices/prices.module';
import { ImportModule } from './import/import.module';

@SkipThrottle()
@Controller('health')
class HealthController {
  constructor(private prisma: PrismaService) {}
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { ok: true, service: 'api', time: new Date().toISOString() };
  }
}

@Module({
  imports: [
    JwtModule.register({ global: true, secret: process.env.JWT_SECRET ?? 'pantrypal-dev-secret-change-me', signOptions: { expiresIn: '7d' } }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    PrismaModule,
    AuthModule,
    HouseholdsModule,
    InventoryModule,
    ListModule,
    SmartModule,
    RecipesModule,
    PricesModule,
    ImportModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
