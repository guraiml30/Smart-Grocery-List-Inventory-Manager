import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { HhCtx } from '../auth/guards';

const code = () => randomBytes(4).toString('hex').toUpperCase(); // e.g. "9F3A1C2B"

@Injectable()
export class HouseholdsService {
  constructor(private prisma: PrismaService) {}

  /** New household with the creator as OWNER and an empty "Main List". */
  create(userId: string, name: string) {
    return this.prisma.household.create({
      data: {
        name,
        inviteCode: code(),
        members: { create: { userId, role: 'OWNER' } },
        lists: { create: { title: 'Main List' } },
      },
    });
  }

  mine(userId: string) {
    return this.prisma.household.findMany({
      where: { members: { some: { userId } } },
      include: { _count: { select: { members: true, items: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async detail(hh: HhCtx) {
    const h = await this.prisma.household.findUniqueOrThrow({
      where: { id: hh.id },
      include: { members: { include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { joinedAt: 'asc' } } },
    });
    return { ...h, myRole: hh.role, inviteCode: h.inviteCode };
  }

  async join(userId: string, inviteCode: string) {
    const h = await this.prisma.household.findUnique({ where: { inviteCode: inviteCode.trim().toUpperCase() } });
    if (!h) throw new NotFoundException('Invite code not found');
    await this.prisma.householdMember.upsert({
      where: { userId_householdId: { userId, householdId: h.id } },
      update: {},
      create: { userId, householdId: h.id, role: 'MEMBER' },
    });
    return h;
  }

  /** Adds an existing user directly; otherwise returns the invite code to share (no e-mail service needed). */
  async invite(hh: HhCtx, email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const h = await this.prisma.household.findUniqueOrThrow({ where: { id: hh.id } });
    if (!user) return { added: false, inviteCode: h.inviteCode, message: `${email} has no account yet. Share code ${h.inviteCode}; they can enter it when signing up.` };
    await this.prisma.householdMember.upsert({
      where: { userId_householdId: { userId: user.id, householdId: hh.id } },
      update: {},
      create: { userId: user.id, householdId: hh.id },
    });
    return { added: true, message: `${user.name ?? email} now shares this household.` };
  }

  async update(hh: HhCtx, data: { name?: string; expiryDays?: number }) {
    if (hh.role !== 'OWNER') throw new ForbiddenException('Only the owner can change household settings');
    return this.prisma.household.update({ where: { id: hh.id }, data });
  }

  async regenerateCode(hh: HhCtx) {
    if (hh.role !== 'OWNER') throw new ForbiddenException('Only the owner can do that');
    return this.prisma.household.update({ where: { id: hh.id }, data: { inviteCode: code() }, select: { inviteCode: true } });
  }

  async removeMember(hh: HhCtx, me: string, userId: string) {
    if (userId !== me && hh.role !== 'OWNER') throw new ForbiddenException('Only the owner can remove members');
    const owners = await this.prisma.householdMember.count({ where: { householdId: hh.id, role: 'OWNER' } });
    const target = await this.prisma.householdMember.findUnique({ where: { userId_householdId: { userId, householdId: hh.id } } });
    if (!target) throw new NotFoundException('Not a member');
    if (target.role === 'OWNER' && owners <= 1) throw new BadRequestException('The last owner cannot leave. Transfer ownership or delete the household.');
    await this.prisma.householdMember.delete({ where: { id: target.id } });
    return { ok: true };
  }
}
