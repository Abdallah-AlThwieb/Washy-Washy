import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { BookingsService } from './bookings.service';
import { AvailabilityService } from './availability.service';
import {
  AvailabilityQueryDto,
  CancelBookingDto,
  CreateBookingDto,
  ListBookingsDto,
  QuoteDto,
} from './dto/booking.dto';
import {
  AuthenticatedUser,
  CurrentUser,
  Idempotent,
  Public,
  RateLimit,
  Roles,
} from '../../common/decorators';
import { RATE_LIMITS } from '../../common/business-rules';

@ApiTags('bookings')
@ApiBearerAuth('access-token')
@Controller({ path: 'bookings', version: '1' })
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly availability: AvailabilityService,
  ) {}

  @Post('quote')
  @HttpCode(200)
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({
    summary: 'Price a wash before committing',
    description: 'Returns an itemised breakdown. Checkout re-quotes server-side.',
  })
  quote(@CurrentUser('id') userId: string, @Body() dto: QuoteDto) {
    return this.bookings.quote(userId, dto);
  }

  @Get('availability')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Bookable windows for the next N days at a location' })
  getAvailability(@CurrentUser('id') userId: string, @Query() dto: AvailabilityQueryDto) {
    return this.availability.forLocation(userId, dto);
  }

  @Post()
  @Idempotent()
  @Roles(UserRole.CUSTOMER)
  @RateLimit({ ...RATE_LIMITS.checkoutPerUser, by: 'user' })
  @ApiOperation({
    summary: 'Create a booking (DRAFT)',
    description:
      'Reserves zone capacity. Send the returned booking id to POST /payments/checkout to confirm. ' +
      'Requires an Idempotency-Key header.',
  })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateBookingDto) {
    return this.bookings.create(userId, dto);
  }

  @Get()
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'List my bookings' })
  list(@CurrentUser('id') userId: string, @Query() dto: ListBookingsDto) {
    return this.bookings.findForCustomer(userId, dto);
  }

  @Get(':id')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Full booking detail including proof photos and timeline' })
  findOne(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.bookings.findOneForCustomer(id, userId);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({
    summary: 'Cancel a booking',
    description:
      'Fee ladder: free more than 2h before the window, 25% within 2h, 50% within 1h, ' +
      'no refund once the cleaner has arrived.',
  })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookings.cancelByCustomer(id, user.id, dto.reason);
  }

  @Public()
  @Get('track/:token')
  @RateLimit({ limit: 120, windowSeconds: 60, by: 'ip' })
  @ApiOperation({
    summary: 'Public live-tracking view',
    description: 'Shareable link — exposes van position and status, never the customer PII.',
  })
  track(@Param('token') token: string) {
    return this.bookings.findByTrackingToken(token);
  }
}
