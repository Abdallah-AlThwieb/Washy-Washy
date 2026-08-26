import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * SMS delivery.
 *
 * Provider is pluggable because Jordanian SMS routing is a commercial
 * decision, not a technical one. Unifonic and Infobip both have direct
 * operator links to Zain / Orange / Umniah; Twilio routes internationally
 * and is noticeably slower and pricier for +962 traffic.
 *
 * `none` logs the code — the default for local development.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(private readonly config: ConfigService) {}

  async sendOtp(phone: string, code: string): Promise<void> {
    // Arabic first — the majority of the Jordanian market reads Arabic by default.
    const body = `رمز التحقق الخاص بك في Washy Washy هو ${code}. لا تشاركه مع أحد.\nYour Washy Washy code is ${code}. Do not share it.`;
    await this.send(phone, body);
  }

  async send(phone: string, body: string): Promise<void> {
    const provider = this.config.get<string>('SMS_PROVIDER', 'none');

    if (provider === 'none') {
      // Masked so a shared dev log never exposes a full number.
      this.logger.warn(`[SMS:dev] ${this.mask(phone)} :: ${body.replace(/\n/g, ' | ')}`);
      return;
    }

    const apiKey = this.config.get<string>('SMS_API_KEY');
    const senderId = this.config.get<string>('SMS_SENDER_ID', 'WASHYWASHY');
    if (!apiKey) {
      this.logger.error('SMS_API_KEY is not configured — message dropped');
      return;
    }

    try {
      switch (provider) {
        case 'unifonic':
          await this.postJson('https://el.cloud.unifonic.com/rest/SMS/messages', {
            AppSid: apiKey,
            SenderID: senderId,
            Recipient: phone.replace('+', ''),
            Body: body,
          });
          break;

        case 'infobip':
          await this.postJson(
            `${this.config.getOrThrow<string>('SMS_BASE_URL')}/sms/2/text/advanced`,
            { messages: [{ from: senderId, destinations: [{ to: phone }], text: body }] },
            { Authorization: `App ${apiKey}` },
          );
          break;

        case 'twilio': {
          const sid = this.config.getOrThrow<string>('TWILIO_ACCOUNT_SID');
          const params = new URLSearchParams({ To: phone, From: senderId, Body: body });
          await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${sid}:${apiKey}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: params.toString(),
          });
          break;
        }

        default:
          this.logger.error(`Unknown SMS provider: ${provider}`);
      }
    } catch (err) {
      // A failed SMS must never break the auth flow — the user can retry.
      // Ops sees this in the error budget; the caller sees a normal response.
      this.logger.error(`SMS send failed for ${this.mask(phone)}: ${(err as Error).message}`);
    }
  }

  private async postJson(
    url: string,
    payload: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<void> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(`${res.status} ${await res.text().catch(() => '')}`.slice(0, 200));
    }
  }

  private mask(phone: string): string {
    return phone.length > 5 ? `${phone.slice(0, 5)}****${phone.slice(-2)}` : '****';
  }
}
