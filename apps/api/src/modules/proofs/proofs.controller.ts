import { Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ProofKind } from '@prisma/client';

import { ProofsService } from './proofs.service';
import { StorageService } from '../../infra/storage/storage.service';
import { AuthenticatedUser, CurrentUser, Public } from '../../common/decorators';
import { MAX_PROOF_BYTES } from '../../common/business-rules';

@ApiTags('proofs')
@ApiBearerAuth('access-token')
@Controller({ path: 'proofs', version: '1' })
export class ProofsController {
  constructor(
    private readonly proofs: ProofsService,
    private readonly storage: StorageService,
  ) {}

  @Post('bookings/:bookingId')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload a proof photo',
    description:
      'Multipart field `file`, plus `kind` (BEFORE | AFTER | PARKED_CAR | AREA_DRIED | DAMAGE_NOTE) ' +
      'and optional lat/lng. EXIF is stripped and the image re-encoded server-side.',
  })
  async upload(
    @CurrentUser('id') userId: string,
    @Param('bookingId') bookingId: string,
    @Req() req: any,
  ) {
    const parts = req.parts();
    let fileBuffer: Buffer | null = null;
    let mimetype = '';
    const fields: Record<string, string> = {};

    for await (const part of parts) {
      if (part.type === 'file') {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of part.file) {
          size += chunk.length;
          // Abort mid-stream rather than buffering an oversized upload.
          if (size > MAX_PROOF_BYTES) throw new Error('FILE_TOO_LARGE');
          chunks.push(chunk);
        }
        fileBuffer = Buffer.concat(chunks);
        mimetype = part.mimetype;
      } else {
        fields[part.fieldname] = String(part.value);
      }
    }

    if (!fileBuffer) {
      throw new Error('No file was uploaded');
    }

    return this.proofs.upload(
      userId,
      bookingId,
      (fields.kind as ProofKind) ?? ProofKind.AFTER,
      { buffer: fileBuffer, mimetype, size: fileBuffer.length },
      {
        lat: fields.lat ? Number(fields.lat) : undefined,
        lng: fields.lng ? Number(fields.lng) : undefined,
        capturedAt: fields.capturedAt,
      },
    );
  }

  @Get('bookings/:bookingId')
  @ApiOperation({ summary: 'Signed URLs for a booking\'s photos (10-minute expiry)' })
  list(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    return this.proofs.listForBooking(user.id, user.role, bookingId);
  }

  @Get('bookings/:bookingId/checklist')
  @ApiOperation({ summary: 'What is still outstanding before the job can be completed' })
  checklist(@Param('bookingId') bookingId: string) {
    return this.proofs.completionChecklist(bookingId);
  }

  /**
   * Local-driver file serving. Development only — in production the signed
   * URL points straight at GCS and this route is never reached.
   */
  @Public()
  @Get('local/:key')
  async serveLocal(@Param('key') key: string, @Res() res: any) {
    if (process.env.STORAGE_DRIVER !== 'local') {
      return res.status(404).send();
    }
    const buffer = await this.storage.readLocal(decodeURIComponent(key));
    res.header('Content-Type', 'image/jpeg').send(buffer);
  }
}
