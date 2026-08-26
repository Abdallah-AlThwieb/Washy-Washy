import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { LocationsService } from './locations.service';
import { CreateLocationDto, UpdateLocationDto } from './dto/location.dto';
import { CurrentUser, Roles } from '../../common/decorators';

@ApiTags('locations')
@ApiBearerAuth('access-token')
@Controller({ path: 'locations', version: '1' })
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'My saved addresses' })
  list(@CurrentUser('id') userId: string) {
    return this.locations.list(userId);
  }

  @Post()
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({
    summary: 'Save a wash location',
    description:
      'Rejected with OUT_OF_SERVICE_AREA when the pin falls outside every active zone. ' +
      'parkingSpot is mandatory — it is how the cleaner finds the car in a basement.',
  })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateLocationDto) {
    return this.locations.create(userId, dto);
  }

  @Patch(':id')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Update a saved address' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.locations.update(userId, id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Remove a saved address' })
  remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.locations.remove(userId, id);
  }

  @Get('access-notes/:bookingId')
  @Roles(UserRole.CLEANER)
  @ApiOperation({
    summary: 'Decrypted gate code / access instructions',
    description: 'Only released to the cleaner currently assigned to that booking.',
  })
  async accessNotes(@CurrentUser('id') userId: string, @Param('bookingId') bookingId: string) {
    return { notes: await this.locations.accessNotesForCleaner(userId, bookingId) };
  }
}
