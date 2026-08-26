import { Body, Controller, Get, HttpCode, Param, Post, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { SubscriptionsService } from './subscriptions.service';
import {
  CancelSubscriptionDto,
  CreateSubscriptionDto,
  PauseSubscriptionDto,
  RescheduleSlotDto,
} from './dto/subscription.dto';
import { CurrentUser, Idempotent, Public, Roles } from '../../common/decorators';

@ApiTags('subscriptions')
@Controller({ path: 'subscriptions', version: '1' })
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Public()
  @Get('plans')
  @ApiOperation({ summary: 'Available monthly plans (Basic and Premium VIP)' })
  listPlans() {
    return this.subscriptions.listPlans();
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post()
  @Idempotent()
  @ApiOperation({
    summary: 'Subscribe to a monthly plan',
    description:
      'Creates the subscription in PENDING_PAYMENT. Complete it via POST /payments/checkout ' +
      'with subscriptionId; slots are generated once the first charge is captured.',
  })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateSubscriptionDto) {
    return this.subscriptions.create(userId, dto);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Get()
  @ApiOperation({ summary: 'My subscriptions with the next few slots' })
  list(@CurrentUser('id') userId: string) {
    return this.subscriptions.listForUser(userId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Get(':id/slots')
  @ApiOperation({
    summary: 'All weekly slots for a subscription',
    description:
      'Each slot carries isFrozen and minutesUntilFreeze so the app can render the ' +
      '"you can still change this" countdown against the 6-hour rule.',
  })
  listSlots(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.subscriptions.listSlots(userId, id);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Patch('slots/:slotId')
  @ApiOperation({
    summary: 'Move one week\'s wash',
    description:
      'Change the date, the window, the address, or all three. Refused inside the ' +
      '6-hour freeze window with code SLOT_FROZEN.',
  })
  reschedule(
    @CurrentUser('id') userId: string,
    @Param('slotId') slotId: string,
    @Body() dto: RescheduleSlotDto,
  ) {
    return this.subscriptions.rescheduleSlot(userId, slotId, dto);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post('slots/:slotId/skip')
  @HttpCode(200)
  @ApiOperation({ summary: 'Skip one week without pausing the plan' })
  skip(@CurrentUser('id') userId: string, @Param('slotId') slotId: string) {
    return this.subscriptions.skipSlot(userId, slotId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause billing and upcoming washes' })
  pause(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: PauseSubscriptionDto,
  ) {
    return this.subscriptions.pause(userId, id, dto.resumeAt);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post(':id/resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resume a paused plan' })
  resume(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.subscriptions.resume(userId, id);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel a plan',
    description:
      'Defaults to cancel-at-period-end so the customer keeps the washes they paid for.',
  })
  cancel(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: CancelSubscriptionDto,
  ) {
    return this.subscriptions.cancel(userId, id, dto.reason, dto.immediate ?? false);
  }
}
