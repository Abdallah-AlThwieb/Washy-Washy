import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

import { PrismaService } from '../../infra/prisma/prisma.service';

interface CleanerPosition {
  lat: number;
  lng: number;
  heading?: number;
  etaMinutes: number;
}

/**
 * Live tracking.
 *
 * Two audiences on one gateway:
 *   • Customers watching a van approach — they join a room keyed by the
 *     booking's unguessable tracking token, so a shared link works without an
 *     account and reveals nothing but van position and status.
 *   • Dispatchers watching the whole fleet — authenticated, staff-only.
 *
 * Deliberately not the source of truth: if the socket drops, the app falls
 * back to polling the booking endpoint. Realtime is a nicety here, never a
 * correctness dependency.
 */
@WebSocketGateway({
  namespace: '/live',
  cors: { origin: true, credentials: true },
  transports: ['websocket'],
  pingInterval: 25_000,
  pingTimeout: 20_000,
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    // A token is optional: anonymous sockets may only watch a tracking room.
    const token = client.handshake.auth?.token as string | undefined;
    if (!token) {
      client.data.anonymous = true;
      return;
    }

    try {
      const payload = await this.jwt.verifyAsync(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      client.data.userId = payload.sub;
      client.data.role = payload.role;

      // Staff automatically join the ops feed.
      if (['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'].includes(payload.role)) {
        await client.join('ops');
      }
    } catch {
      client.data.anonymous = true;
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Socket ${client.id} disconnected`);
  }

  /**
   * Watch a booking by its tracking token.
   *
   * The token is an unguessable UUID, which is what makes the shareable
   * WhatsApp link safe — possession of the link is the authorisation, and the
   * room exposes no customer PII.
   */
  @SubscribeMessage('track')
  async onTrack(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { trackingToken: string },
  ): Promise<{ ok: boolean; status?: string }> {
    const booking = await this.prisma.booking.findUnique({
      where: { trackingToken: body.trackingToken },
      select: { status: true, etaMinutes: true },
    });

    if (!booking) return { ok: false };

    await client.join(`track:${body.trackingToken}`);
    return { ok: true, status: booking.status };
  }

  @SubscribeMessage('untrack')
  async onUntrack(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { trackingToken: string },
  ): Promise<{ ok: boolean }> {
    await client.leave(`track:${body.trackingToken}`);
    return { ok: true };
  }

  // ─────────────────────────── Server-side emits ────────────────────────────

  /** Called from CleanerService on every persisted location ping. */
  publishCleanerPosition(trackingToken: string, position: CleanerPosition): void {
    this.server?.to(`track:${trackingToken}`).emit('position', position);
    this.server?.to('ops').emit('fleet:position', { trackingToken, ...position });
  }

  publishStatusChange(trackingToken: string, status: string, etaMinutes?: number): void {
    this.server?.to(`track:${trackingToken}`).emit('status', { status, etaMinutes });
  }

  /** Dispatcher dashboard alert feed. */
  publishOpsAlert(alert: { severity: 'info' | 'warn' | 'high'; message: string; bookingId?: string }): void {
    this.server?.to('ops').emit('alert', { ...alert, at: new Date().toISOString() });
  }
}
