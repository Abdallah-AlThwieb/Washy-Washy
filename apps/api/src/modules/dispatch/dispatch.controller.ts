import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { CleanerService } from './cleaner.service';
import { DispatchService } from './dispatch.service';
import {
  CompleteWashDto,
  DeclineOfferDto,
  GeoActionDto,
  PingDto,
  StartShiftDto,
  UnreachableDto,
} from './dto/dispatch.dto';
import { AuthenticatedUser, CurrentUser, Idempotent, RateLimit, Roles } from '../../common/decorators';
import { RATE_LIMITS } from '../../common/business-rules';

@ApiTags('dispatch')
@ApiBearerAuth('access-token')
@Roles(UserRole.CLEANER)
@Controller({ path: 'cleaner', version: '1' })
export class DispatchController {
  constructor(
    private readonly cleaner: CleanerService,
    private readonly dispatch: DispatchService,
  ) {}

  // ── Shift ──

  @Post('shift/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Go on shift and claim a van' })
  startShift(@CurrentUser('id') userId: string, @Body() dto: StartShiftDto) {
    return this.cleaner.startShift(userId, dto.vanId, dto.lat, dto.lng);
  }

  @Post('shift/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'End the shift (blocked while jobs are open)' })
  endShift(@CurrentUser('id') userId: string) {
    return this.cleaner.endShift(userId);
  }

  @Post('ping')
  @HttpCode(200)
  @RateLimit({ ...RATE_LIMITS.locationPingPerCleaner, by: 'user' })
  @ApiOperation({
    summary: 'Report position',
    description: 'Buffered in Redis; persisted at most every 30s. Drives live customer tracking.',
  })
  ping(@CurrentUser('id') userId: string, @Body() dto: PingDto) {
    return this.cleaner.ping(userId, dto.lat, dto.lng, dto.heading, dto.speedKph);
  }

  // ── Work queue ──

  @Get('jobs')
  @ApiOperation({ summary: 'Active jobs, live offers and tonight\'s route' })
  myJobs(@CurrentUser('id') userId: string) {
    return this.cleaner.myJobs(userId);
  }

  @Get('jobs/:id')
  @ApiOperation({ summary: 'Full job detail including parking and access instructions' })
  jobDetail(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.cleaner.jobDetail(userId, id);
  }

  // ── Offers ──

  @Post('offers/:bookingId/accept')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({ summary: 'Accept a job offer (first-come wins)' })
  async accept(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    const profile = await this.cleaner.profileFor(user.id);
    return this.dispatch.acceptOffer(bookingId, profile.id, user.id);
  }

  @Post('offers/:bookingId/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline a job offer' })
  async decline(
    @CurrentUser('id') userId: string,
    @Param('bookingId') bookingId: string,
    @Body() dto: DeclineOfferDto,
  ) {
    const profile = await this.cleaner.profileFor(userId);
    return this.dispatch.declineOffer(bookingId, profile.id, dto.reason);
  }

  // ── Job lifecycle ──

  @Post('jobs/:id/en-route')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start driving to the customer' })
  enRoute(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() dto: GeoActionDto) {
    return this.cleaner.startDriving(userId, id, dto.lat, dto.lng);
  }

  @Post('jobs/:id/arrived')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm arrival at the parking spot' })
  arrived(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() dto: GeoActionDto) {
    return this.cleaner.markArrived(userId, id, dto.lat, dto.lng);
  }

  @Post('jobs/:id/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start the wash (requires the BEFORE photo)' })
  start(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() dto: GeoActionDto) {
    return this.cleaner.startWash(userId, id, dto.lat, dto.lng);
  }

  @Post('jobs/:id/complete')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({
    summary: 'Complete the wash',
    description: 'Requires BEFORE + AFTER photos and confirmation the spot was left dry.',
  })
  complete(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() dto: CompleteWashDto) {
    return this.cleaner.completeWash(userId, id, dto);
  }

  @Post('jobs/:id/unreachable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Car not found / blocked / no access' })
  unreachable(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UnreachableDto,
  ) {
    return this.cleaner.markUnreachable(userId, id, dto.reason, dto.lat, dto.lng);
  }
}
