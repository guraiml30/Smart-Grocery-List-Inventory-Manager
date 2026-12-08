import { Body, Controller, Delete, Get, Module, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { IsEmail, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser, Hh, HhCtx, HouseholdGuard, JwtGuard, JwtUser } from '../auth/guards';
import { HouseholdsService } from './households.service';

class NameDto { @IsString() @MaxLength(60) name: string }
class CodeDto { @IsString() @MaxLength(20) code: string }
class InviteDto { @IsEmail() email: string }
class SettingsDto {
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  @IsOptional() @IsInt() @Min(1) @Max(14) expiryDays?: number;
}

@Controller('households')
export class HouseholdsController {
  constructor(private svc: HouseholdsService) {}

  @Get()
  @UseGuards(JwtGuard)
  mine(@CurrentUser() u: JwtUser) {
    return this.svc.mine(u.sub);
  }

  @Post()
  @UseGuards(JwtGuard)
  create(@CurrentUser() u: JwtUser, @Body() dto: NameDto) {
    return this.svc.create(u.sub, dto.name);
  }

  @Post('join')
  @UseGuards(JwtGuard)
  join(@CurrentUser() u: JwtUser, @Body() dto: CodeDto) {
    return this.svc.join(u.sub, dto.code);
  }

  /** The active household (from X-Household-Id). */
  @Get('current')
  @UseGuards(HouseholdGuard)
  current(@Hh() hh: HhCtx) {
    return this.svc.detail(hh);
  }

  @Patch('current')
  @UseGuards(HouseholdGuard)
  update(@Hh() hh: HhCtx, @Body() dto: SettingsDto) {
    return this.svc.update(hh, dto);
  }

  @Post('current/invite')
  @UseGuards(HouseholdGuard)
  invite(@Hh() hh: HhCtx, @Body() dto: InviteDto) {
    return this.svc.invite(hh, dto.email);
  }

  @Post('current/code')
  @UseGuards(HouseholdGuard)
  regenerate(@Hh() hh: HhCtx) {
    return this.svc.regenerateCode(hh);
  }

  @Delete('current/members/:userId')
  @UseGuards(HouseholdGuard)
  remove(@Hh() hh: HhCtx, @CurrentUser() u: JwtUser, @Param('userId') userId: string) {
    return this.svc.removeMember(hh, u.sub, userId);
  }
}

@Module({ controllers: [HouseholdsController], providers: [HouseholdsService], exports: [HouseholdsService] })
export class HouseholdsModule {}
