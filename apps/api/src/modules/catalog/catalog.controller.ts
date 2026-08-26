import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CatalogService } from './catalog.service';
import { Public, RateLimit } from '../../common/decorators';

@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @Get('packages')
  @RateLimit({ limit: 120, windowSeconds: 60, by: 'ip' })
  @ApiOperation({ summary: 'Wash packages with per-size pricing' })
  packages(@Query('sizeClass') sizeClass?: string) {
    return this.catalog.listPackages(sizeClass);
  }
}
