import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { WalletService } from './wallet.service';
import { CurrentUser, Roles } from '../../common/decorators';

@ApiTags('wallet')
@ApiBearerAuth('access-token')
@Controller({ path: 'wallet', version: '1' })
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Wallet balance and recent ledger entries' })
  summary(@CurrentUser('id') userId: string, @Query('take') take?: number) {
    return this.wallet.summary(userId, Math.min(Number(take) || 25, 100));
  }
}
