import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { VehiclesService } from './vehicles.service';
import { CreateVehicleDto, UpdateVehicleDto } from './dto/vehicle.dto';
import { CurrentUser, Roles } from '../../common/decorators';

@ApiTags('vehicles')
@ApiBearerAuth('access-token')
@Roles(UserRole.CUSTOMER)
@Controller({ path: 'vehicles', version: '1' })
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get()
  @ApiOperation({ summary: 'My vehicles' })
  list(@CurrentUser('id') userId: string) {
    return this.vehicles.list(userId);
  }

  @Post()
  @ApiOperation({ summary: 'Add a vehicle (size class inferred from make/model)' })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateVehicleDto) {
    return this.vehicles.create(userId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a vehicle' })
  update(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() dto: UpdateVehicleDto) {
    return this.vehicles.update(userId, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Remove a vehicle' })
  remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.vehicles.remove(userId, id);
  }
}
