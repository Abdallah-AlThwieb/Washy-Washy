import { Module, forwardRef } from '@nestjs/common';

import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { HyperPayProvider } from './providers/hyperpay.provider';
import { WalletProvider } from './providers/wallet.provider';
import { CashProvider } from './providers/cash.provider';
import { ZainCashProvider } from './providers/zaincash.provider';

import { WalletModule } from '../wallet/wallet.module';
import { BookingsModule } from '../bookings/bookings.module';

@Module({
  imports: [WalletModule, forwardRef(() => BookingsModule)],
  controllers: [PaymentsController],
  providers: [PaymentsService, HyperPayProvider, WalletProvider, CashProvider, ZainCashProvider],
  exports: [PaymentsService],
})
export class PaymentsModule {}
