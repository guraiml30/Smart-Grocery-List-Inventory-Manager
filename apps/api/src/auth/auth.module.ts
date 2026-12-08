import { Body, ConflictException, Controller, Get, HttpCode, Injectable, Module, Post, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser, JwtGuard, JwtUser } from './guards';
import { HouseholdsService } from '../households/households.service';
import { HouseholdsModule } from '../households/households.module';

class RegisterDto {
  @IsEmail() email: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  /** join an existing household instead of creating a new one */
  @IsOptional() @IsString() @MaxLength(20) inviteCode?: string;
}
class LoginDto {
  @IsEmail() email: string;
  @IsString() password: string;
}

const COOKIE = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.COOKIE_SECURE === 'true', maxAge: 7 * 24 * 3600 * 1000, path: '/' };

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private households: HouseholdsService) {}

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Email already registered');
    const user = await this.prisma.user.create({ data: { email, name: dto.name, password: await bcrypt.hash(dto.password, 10) } });
    if (dto.inviteCode) await this.households.join(user.id, dto.inviteCode);
    else await this.households.create(user.id, `${dto.name?.split(' ')[0] ?? 'My'}'s Home`);
    return this.issue(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
    if (!user || !(await bcrypt.compare(dto.password, user.password))) throw new UnauthorizedException('Invalid email or password');
    return this.issue(user);
  }

  private async issue(user: { id: string; email: string; name: string | null }) {
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email });
    return { token, user: { id: user.id, email: user.email, name: user.name } };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private prisma: PrismaService) {}

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.auth.register(dto);
    res.cookie('token', out.token, COOKIE);
    return out;
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.auth.login(dto);
    res.cookie('token', out.token, COOKIE);
    return out;
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('token', { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(JwtGuard)
  async me(@CurrentUser() u: JwtUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: u.sub },
      select: { id: true, email: true, name: true, households: { select: { role: true, household: { select: { id: true, name: true } } }, orderBy: { joinedAt: 'asc' } } },
    });
    if (!user) throw new UnauthorizedException();
    return { ...user, households: user.households.map((m) => ({ ...m.household, role: m.role })) };
  }
}

@Module({ imports: [HouseholdsModule], controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
