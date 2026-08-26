import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { BookingStatus, ProofKind } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { ZonesService } from '../zones/zones.service';
import {
  ALLOWED_PROOF_MIME,
  MAX_PROOF_BYTES,
  PROOF_GEOFENCE_SOFT_RADIUS_M,
} from '../../common/business-rules';

/**
 * Proof-of-completion photos.
 *
 * These are the single most important artefact the platform produces. They
 * are what turns "we washed your car while you were asleep" from a claim into
 * a fact, and they are the evidence in any damage dispute.
 */
@Injectable()
export class ProofsService {
  private readonly logger = new Logger(ProofsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly zones: ZonesService,
  ) {}

  async upload(
    userId: string,
    bookingId: string,
    kind: ProofKind,
    file: { buffer: Buffer; mimetype: string; size: number },
    geo?: { lat?: number; lng?: number; capturedAt?: string },
  ) {
    if (file.size > MAX_PROOF_BYTES) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Photos must be under ${Math.round(MAX_PROOF_BYTES / 1024 / 1024)} MB.`,
      });
    }
    if (!(ALLOWED_PROOF_MIME as readonly string[]).includes(file.mimetype)) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: 'Upload a JPEG, PNG, WebP or HEIC image.',
      });
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { cleaner: { select: { userId: true } } },
    });
    if (!booking) throw new BadRequestException('Booking not found');

    // Who is allowed to attach what:
    //   • the assigned cleaner — BEFORE / AFTER / AREA_DRIED / DAMAGE_NOTE
    //   • the customer — PARKED_CAR only, and only before the wash starts
    const isCleaner = booking.cleaner?.userId === userId;
    const isCustomer = booking.customerId === userId;

    if (isCustomer && !isCleaner) {
      if (kind !== ProofKind.PARKED_CAR) {
        throw new ForbiddenException('You can only attach a photo of the parked car.');
      }
      if (
        !(
          [
            BookingStatus.DRAFT,
            BookingStatus.PENDING_PAYMENT,
            BookingStatus.SCHEDULED,
          ] as BookingStatus[]
        ).includes(booking.status)
      ) {
        throw new BadRequestException({
          code: 'TOO_LATE',
          message: 'The cleaner is already on the way — this photo can no longer be changed.',
        });
      }
    } else if (!isCleaner) {
      throw new ForbiddenException('You are not assigned to this booking');
    }

    const stored = await this.storage.putProofImage(
      file.buffer,
      `bookings/${booking.reference}`,
      file.mimetype,
    );

    // Geofence check: a photo taken far from the pinned car is suspicious, but
    // underground parking routinely kills GPS, so this flags rather than blocks.
    let geoFlag: string | null = null;
    if (geo?.lat && geo?.lng) {
      const distance = ZonesService.haversineMeters(
        { lat: geo.lat, lng: geo.lng },
        { lat: Number(booking.snapshotLat), lng: Number(booking.snapshotLng) },
      );
      if (distance > PROOF_GEOFENCE_SOFT_RADIUS_M) {
        geoFlag = `Captured ${distance}m from the pinned location`;
        this.logger.warn(`Proof geofence flag on ${booking.reference}: ${geoFlag}`);
      }
    }

    const proof = await this.prisma.bookingProof.create({
      data: {
        bookingId,
        kind,
        objectKey: stored.objectKey,
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
        checksum: stored.checksum,
        capturedLat: geo?.lat,
        capturedLng: geo?.lng,
        capturedAt: geo?.capturedAt ? new Date(geo.capturedAt) : new Date(),
        uploadedById: userId,
      },
    });

    if (geoFlag) {
      await this.prisma.bookingEvent.create({
        data: {
          bookingId,
          toStatus: booking.status,
          reason: `Proof geofence flag: ${geoFlag}`,
          metadata: { proofId: proof.id, kind },
        },
      });
    }

    return {
      ...proof,
      url: await this.storage.signedUrl(stored.objectKey),
      flagged: Boolean(geoFlag),
    };
  }

  /**
   * Signed URLs for a booking's photos.
   * Only the customer, the assigned cleaner, or staff may see them.
   */
  async listForBooking(userId: string, role: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        customerId: true,
        cleaner: { select: { userId: true } },
        proofs: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!booking) throw new BadRequestException('Booking not found');

    const isStaff = ['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'].includes(role);
    if (!isStaff && booking.customerId !== userId && booking.cleaner?.userId !== userId) {
      throw new ForbiddenException('Not your booking');
    }

    const urls = await this.storage.signMany(booking.proofs.map((p) => p.objectKey));

    return booking.proofs.map((proof) => ({
      id: proof.id,
      kind: proof.kind,
      url: urls[proof.objectKey],
      capturedAt: proof.capturedAt,
      // The checksum is exposed so a dispute can prove the image is unaltered.
      checksum: proof.checksum,
    }));
  }

  /**
   * What is still missing before this job can be completed.
   * The cleaner app polls this to drive its completion checklist.
   */
  async completionChecklist(bookingId: string) {
    const [proofs, booking] = await Promise.all([
      this.prisma.bookingProof.findMany({ where: { bookingId }, select: { kind: true } }),
      this.prisma.booking.findUnique({
        where: { id: bookingId },
        select: { areaLeftDry: true, status: true },
      }),
    ]);

    const present = new Set(proofs.map((p) => p.kind));
    return {
      beforePhoto: present.has(ProofKind.BEFORE),
      afterPhoto: present.has(ProofKind.AFTER),
      areaConfirmedDry: booking?.areaLeftDry ?? false,
      canComplete:
        present.has(ProofKind.BEFORE) &&
        present.has(ProofKind.AFTER) &&
        (booking?.areaLeftDry ?? false),
    };
  }
}
