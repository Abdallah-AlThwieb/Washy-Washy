import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { RefillVanDto, SetZoneCapacityDto } from './dto/admin.dto';

import { AdminService } from './admin.service';
import { BookingsService } from '../bookings/bookings.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { NightDispatcherService } from '../dispatch/night-dispatcher.service';
import { WalletService } from '../wallet/wallet.service';
import { AuthenticatedUser, CurrentUser, Roles } from '../../common/decorators';

@ApiTags('admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.DISPATCHER)
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly bookings: BookingsService,
    private readonly dispatch: DispatchService,
    private readonly night: NightDispatcherService,
    private readonly wallet: WalletService,
  ) {}

  @Get('board')
  @ApiOperation({ summary: 'Live dispatcher board — active jobs, fleet, on-shift cleaners' })
  board() {
    return this.admin.liveBoard();
  }

  @Get('overview')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Business overview: revenue, completion rate, night share, MRR' })
  overview(@Query('days') days?: number) {
    return this.admin.overview(Math.min(Number(days) || 30, 365));
  }

  @Get('proof-compliance')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Per-cleaner before/after photo compliance' })
  proofCompliance(@Query('days') days?: number) {
    return this.admin.proofCompliance(Math.min(Number(days) || 7, 90));
  }

  @Post('bookings/:id/assign')
  @ApiOperation({ summary: 'Manually assign a job to a cleaner' })
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') bookingId: string,
    @Body('cleanerId') cleanerId: string,
  ) {
    return this.dispatch.assignManually(bookingId, cleanerId, user.id, user.role);
  }

  @Post('bookings/:id/redispatch')
  @ApiOperation({ summary: 'Push a stuck job back through the auto-dispatcher' })
  redispatch(@Param('id') bookingId: string) {
    return this.dispatch.runRound(bookingId, 1);
  }

  @Post('bookings/:id/cancel')
  @ApiOperation({ summary: 'Cancel with a full refund (always audited)' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') bookingId: string,
    @Body('reason') reason: string,
  ) {
    return this.bookings.cancelByOps(bookingId, user.id, user.role, reason);
  }

  @Post('night-routes/rebuild')
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Re-run the night route builder',
    description:
      'Normally fires automatically at 21:00 Amman. Use this after adding a van or ' +
      'reopening a zone late in the day.',
  })
  rebuildNight(@Body('serviceDate') serviceDate?: string) {
    return this.night.buildRoutesForDate(serviceDate ? new Date(serviceDate) : new Date());
  }

  @Post('vans/:id/refill')
  @ApiOperation({ summary: 'Record a water refill' })
  refill(@Param('id') vanId: string, @Body() body: RefillVanDto) {
    return this.admin.refillVan(vanId, body.litres);
  }

  @Post('zones/:id/capacity')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Set the job cap for a zone/day/window' })
  setCapacity(@Param('id') zoneId: string, @Body() body: SetZoneCapacityDto) {
    return this.admin.setZoneCapacity(zoneId, body.dayOfWeek, body.window, body.maxJobs);
  }

  @Get('audit/:entityType/:entityId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Audit trail for one record' })
  audit(@Param('entityType') entityType: string, @Param('entityId') entityId: string) {
    return this.admin.auditTrail(entityType, entityId);
  }

  @Post('wallet/reconcile')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Reconcile every wallet balance against its ledger',
    description: 'Reports drift; never silently corrects it.',
  })
  reconcile() {
    return this.wallet.reconcile();
  }
}
