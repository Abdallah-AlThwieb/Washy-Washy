import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaymentProvider, UserRole } from '@prisma/client';

import { PaymentsService } from './payments.service';
import { CheckoutDto } from './dto/payment.dto';
import { CurrentUser, Idempotent, Public, RateLimit, Roles } from '../../common/decorators';
import { RATE_LIMITS } from '../../common/business-rules';

@ApiTags('payments')
@Controller({ path: 'payments', version: '1' })
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Get('methods')
  @ApiOperation({ summary: 'Payment methods available in this market' })
  methods() {
    return this.payments.availableMethods();
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post('checkout')
  @HttpCode(200)
  @Idempotent()
  @RateLimit({ ...RATE_LIMITS.checkoutPerUser, by: 'user' })
  @ApiOperation({
    summary: 'Pay for a booking, activate a plan, or top up the wallet',
    description:
      'The amount is always taken from the server-side record. Returns checkoutId/redirectUrl ' +
      'when the customer must complete 3-D Secure or approve in a wallet app.',
  })
  checkout(@CurrentUser('id') userId: string, @Body() dto: CheckoutDto) {
    return this.payments.checkout(userId, dto);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post(':paymentId/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm after returning from 3-D Secure',
    description:
      'Asks the gateway server-to-server what actually happened. The redirect itself is ' +
      'never treated as proof of payment.',
  })
  confirm(@Param('paymentId') paymentId: string) {
    return this.payments.confirmFromReturn(paymentId);
  }

  /**
   * Browser return leg. The gateway redirects the customer's browser here
   * after 3-D Secure; we settle and then deep-link back into the app.
   */
  @Public()
  @Get('return/:paymentId')
  @ApiExcludeEndpoint()
  async browserReturn(@Param('paymentId') paymentId: string, @Res() res: any) {
    const result = await this.payments.confirmFromReturn(paymentId).catch(() => ({
      status: 'FAILED' as const,
    }));
    const deepLink = `washy://payment/${paymentId}?status=${result.status}`;
    res.header('Location', deepLink).status(302).send();
  }

  // ────────────────────────────── Webhooks ──────────────────────────────────

  @Public()
  @Post('webhooks/hyperpay')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  hyperpayWebhook(@Req() req: any, @Headers() headers: Record<string, string>) {
    return this.payments.handleWebhook(PaymentProvider.HYPERPAY, req.rawBody ?? req.body, headers);
  }

  @Public()
  @Post('webhooks/zaincash')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  zaincashWebhook(@Req() req: any, @Headers() headers: Record<string, string>) {
    return this.payments.handleWebhook(PaymentProvider.ZAIN_CASH, req.rawBody ?? req.body, headers);
  }
}
