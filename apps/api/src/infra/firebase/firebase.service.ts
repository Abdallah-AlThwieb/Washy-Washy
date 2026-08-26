import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
  /** Android notification channel — drives sound and importance. */
  channelId?: string;
  imageUrl?: string;
  /** iOS: bypass Do Not Disturb. Reserved for night-shift completion only. */
  timeSensitive?: boolean;
}

/**
 * Firebase Cloud Messaging.
 *
 * Chosen over a paid push provider because it is free at any volume Washy Washy will
 * reach, works on both stores, and the Cleaner app already needs Firebase for
 * Crashlytics.
 *
 * Degrades gracefully: if credentials are absent (local dev, CI) pushes are
 * logged rather than sent, so nothing in the booking flow depends on FCM being
 * configured.
 */
@Injectable()
export class FirebaseService implements OnModuleInit {
  private readonly logger = new Logger(FirebaseService.name);
  private app: admin.app.App | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const b64 = this.config.get<string>('FIREBASE_SERVICE_ACCOUNT_B64');
    if (!b64) {
      this.logger.warn('Firebase is not configured — push notifications will be logged only');
      return;
    }

    try {
      const serviceAccount = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      this.app = admin.apps.length
        ? admin.app()
        : admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
      this.logger.log('Firebase Admin initialised');
    } catch (err) {
      this.logger.error(`Firebase init failed: ${(err as Error).message}`);
    }
  }

  get isConfigured(): boolean {
    return this.app !== null;
  }

  /**
   * Send to one device. Returns false when the token is dead so the caller can
   * prune it — stale tokens otherwise accumulate forever and skew delivery stats.
   */
  async sendToToken(token: string, payload: PushPayload): Promise<boolean> {
    if (!this.app) {
      this.logger.debug(`[push:dev] ${payload.title} — ${payload.body}`);
      return true;
    }

    try {
      await admin.messaging().send({
        token,
        notification: {
          title: payload.title,
          body: payload.body,
          imageUrl: payload.imageUrl,
        },
        data: payload.data,
        android: {
          priority: 'high',
          notification: {
            channelId: payload.channelId ?? 'washy_default',
            sound: 'default',
            // Night completion notifications are quiet by design — nobody wants
            // a chime at 03:00 telling them their car is clean.
            defaultSound: !payload.channelId?.includes('night'),
          },
        },
        apns: {
          payload: {
            aps: {
              sound: payload.channelId?.includes('night') ? undefined : 'default',
              badge: 1,
              ...(payload.timeSensitive ? { 'interruption-level': 'time-sensitive' } : {}),
            },
          },
        },
      });
      return true;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      ) {
        return false; // caller prunes
      }
      this.logger.error(`Push failed: ${(err as Error).message}`);
      return true; // transient — keep the token
    }
  }

  /** Multicast with per-token results, so dead tokens can be pruned in bulk. */
  async sendToTokens(
    tokens: string[],
    payload: PushPayload,
  ): Promise<{ successCount: number; deadTokens: string[] }> {
    if (tokens.length === 0) return { successCount: 0, deadTokens: [] };

    if (!this.app) {
      this.logger.debug(`[push:dev x${tokens.length}] ${payload.title} — ${payload.body}`);
      return { successCount: tokens.length, deadTokens: [] };
    }

    const deadTokens: string[] = [];
    let successCount = 0;

    // FCM caps a multicast at 500 tokens per call.
    for (let i = 0; i < tokens.length; i += 500) {
      const batch = tokens.slice(i, i + 500);
      try {
        const response = await admin.messaging().sendEachForMulticast({
          tokens: batch,
          notification: { title: payload.title, body: payload.body, imageUrl: payload.imageUrl },
          data: payload.data,
          android: { priority: 'high', notification: { channelId: payload.channelId ?? 'washy_default' } },
        });
        successCount += response.successCount;
        response.responses.forEach((r, idx) => {
          if (
            !r.success &&
            (r.error?.code === 'messaging/registration-token-not-registered' ||
              r.error?.code === 'messaging/invalid-registration-token')
          ) {
            deadTokens.push(batch[idx]);
          }
        });
      } catch (err) {
        this.logger.error(`Multicast failed: ${(err as Error).message}`);
      }
    }

    return { successCount, deadTokens };
  }
}
