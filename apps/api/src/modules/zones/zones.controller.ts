import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsLatitude, IsLongitude } from 'class-validator';

import { ZonesService } from './zones.service';
import { Public, RateLimit } from '../../common/decorators';

class PointQueryDto {
  @Type(() => Number)
  @IsLatitude()
  lat!: number;

  @Type(() => Number)
  @IsLongitude()
  lng!: number;
}

@ApiTags('zones')
@Controller({ path: 'zones', version: '1' })
export class ZonesController {
  constructor(private readonly zones: ZonesService) {}

  @Public()
  @Get()
  @RateLimit({ limit: 60, windowSeconds: 60, by: 'ip' })
  @ApiOperation({ summary: 'Live coverage areas — drives the "where we operate" map' })
  list() {
    return this.zones.listActiveZones();
  }

  @Public()
  @Get('check')
  @RateLimit({ limit: 120, windowSeconds: 60, by: 'ip' })
  @ApiOperation({ summary: 'Is this pin inside our coverage?' })
  check(@Query() q: PointQueryDto) {
    return this.zones.isServiceable(q.lat, q.lng);
  }
}
