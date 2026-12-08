import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

export interface JwtUser { sub: string; email: string }
export interface HhCtx { id: string; role: 'OWNER' | 'MEMBER' }

type Req = Request & { user?: JwtUser; hh?: HhCtx };

function token(req: Request) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : (req.cookies?.token as string | undefined);
}

/** Authenticates the user (httpOnly cookie or Bearer token). */
@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private jwt: JwtService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Req>();
    const t = token(req);
    if (!t) throw new UnauthorizedException('Not signed in');
    try {
      req.user = await this.jwt.verifyAsync<JwtUser>(t);
    } catch {
      throw new UnauthorizedException('Session expired');
    }
    return true;
  }
}

/**
 * Authenticates AND resolves the active household from the `X-Household-Id` header
 * (falls back to the user's first household). Every data query is then scoped to req.hh.id,
 * so members of one household can never read or change another's data.
 */
@Injectable()
export class HouseholdGuard implements CanActivate {
  constructor(private jwt: JwtService, private prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Req>();
    const t = token(req);
    if (!t) throw new UnauthorizedException('Not signed in');
    try {
      req.user = await this.jwt.verifyAsync<JwtUser>(t);
    } catch {
      throw new UnauthorizedException('Session expired');
    }
    const wanted = (req.headers['x-household-id'] as string | undefined) || undefined;
    const m = await this.prisma.householdMember.findFirst({
      where: { userId: req.user!.sub, ...(wanted ? { householdId: wanted } : {}) },
      orderBy: { joinedAt: 'asc' },
    });
    if (!m) throw new ForbiddenException(wanted ? 'You are not a member of that household' : 'No household yet');
    req.hh = { id: m.householdId, role: m.role };
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().user!);
export const Hh = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().hh!);
