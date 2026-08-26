import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import sharp from 'sharp';

export interface StoredObject {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  checksum: string;
  width?: number;
  height?: number;
}

/**
 * Object storage for proof photos.
 *
 * Three drivers behind one interface: Google Cloud Storage in production,
 * S3-compatible (MinIO) for self-hosted or local, and the filesystem for
 * tests. Proof photos are the evidence base for every "you scratched my car"
 * dispute, so the rules are strict:
 *
 *   • Nothing is ever public. Access is by short-lived signed URL only.
 *   • EXIF is stripped before storage — a photo of someone's home should not
 *     carry their GPS coordinates into a bucket. The coordinates we do need
 *     are captured separately on the BookingProof row.
 *   • Every object stores a SHA-256 of the bytes, so tampering is detectable.
 *   • Images are re-encoded, which also neutralises malformed-image exploits.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private gcs: any = null;
  private s3: any = null;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const driver = this.config.get<string>('STORAGE_DRIVER', 'local');

    if (driver === 'gcs') {
      const { Storage } = await import('@google-cloud/storage').catch(() => ({ Storage: null }) as any);
      if (!Storage) {
        this.logger.error('@google-cloud/storage is not installed — falling back to local');
        return;
      }
      // Credentials come from the Cloud Run service account; no keys in env.
      this.gcs = new Storage();
      this.logger.log(`GCS storage ready (bucket: ${this.bucket})`);
    } else if (driver === 's3') {
      const AWS = await import('aws-sdk');
      this.s3 = new AWS.S3({
        endpoint: this.config.get<string>('STORAGE_ENDPOINT'),
        accessKeyId: this.config.get<string>('STORAGE_ACCESS_KEY'),
        secretAccessKey: this.config.get<string>('STORAGE_SECRET_KEY'),
        region: this.config.get<string>('STORAGE_REGION'),
        s3ForcePathStyle: true,
        signatureVersion: 'v4',
      });
      this.logger.log(`S3-compatible storage ready (bucket: ${this.bucket})`);
    } else {
      await mkdir(this.localRoot, { recursive: true });
      this.logger.warn('Using LOCAL disk storage — not durable, development only');
    }
  }

  /**
   * Normalise and store an uploaded image.
   *
   * Resized to 1600px on the long edge: large enough to show a smear on a
   * bumper, small enough to upload over a basement 3G connection.
   */
  async putProofImage(
    buffer: Buffer,
    prefix: string,
    _originalMime: string,
  ): Promise<StoredObject> {
    const pipeline = sharp(buffer, { failOn: 'error' })
      .rotate() // apply EXIF orientation, then discard the metadata
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82, progressive: true, mozjpeg: true });

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

    const objectKey = `${prefix}/${randomUUID()}.jpg`;
    const checksum = createHash('sha256').update(data).digest('hex');

    await this.put(objectKey, data, 'image/jpeg');

    return {
      objectKey,
      contentType: 'image/jpeg',
      sizeBytes: data.length,
      checksum,
      width: info.width,
      height: info.height,
    };
  }

  private async put(objectKey: string, body: Buffer, contentType: string): Promise<void> {
    if (this.gcs) {
      await this.gcs
        .bucket(this.bucket)
        .file(objectKey)
        .save(body, {
          contentType,
          resumable: false,
          metadata: { cacheControl: 'private, max-age=31536000' },
        });
      return;
    }

    if (this.s3) {
      await this.s3
        .putObject({
          Bucket: this.bucket,
          Key: objectKey,
          Body: body,
          ContentType: contentType,
          // Never public — the bucket policy should also deny public reads.
          ACL: 'private',
        })
        .promise();
      return;
    }

    const path = join(this.localRoot, objectKey);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, body);
  }

  /**
   * Time-limited read URL.
   *
   * Deliberately short (10 minutes by default): a leaked link from a screenshot
   * or a shared support ticket stops working quickly.
   */
  async signedUrl(objectKey: string, ttlSeconds?: number): Promise<string> {
    const ttl = ttlSeconds ?? this.config.get<number>('SIGNED_URL_TTL_SECONDS', 600);

    if (this.gcs) {
      const [url] = await this.gcs
        .bucket(this.bucket)
        .file(objectKey)
        .getSignedUrl({ action: 'read', expires: Date.now() + ttl * 1000, version: 'v4' });
      return url;
    }

    if (this.s3) {
      return this.s3.getSignedUrlPromise('getObject', {
        Bucket: this.bucket,
        Key: objectKey,
        Expires: ttl,
      });
    }

    return `${this.config.get('PUBLIC_URL')}/api/v1/proofs/local/${encodeURIComponent(objectKey)}`;
  }

  /** Batch-sign so a booking detail screen is one round trip, not N. */
  async signMany(objectKeys: string[], ttlSeconds?: number): Promise<Record<string, string>> {
    const entries = await Promise.all(
      objectKeys.map(async (key) => [key, await this.signedUrl(key, ttlSeconds)] as const),
    );
    return Object.fromEntries(entries);
  }

  /** Local-driver read path, used only in development. */
  async readLocal(objectKey: string): Promise<Buffer> {
    return readFile(join(this.localRoot, objectKey));
  }

  async delete(objectKey: string): Promise<void> {
    try {
      if (this.gcs) {
        await this.gcs.bucket(this.bucket).file(objectKey).delete();
      } else if (this.s3) {
        await this.s3.deleteObject({ Bucket: this.bucket, Key: objectKey }).promise();
      }
    } catch (err) {
      this.logger.warn(`Failed to delete ${objectKey}: ${(err as Error).message}`);
    }
  }

  private get bucket(): string {
    return this.config.getOrThrow<string>('STORAGE_BUCKET');
  }

  private get localRoot(): string {
    return join(process.cwd(), 'uploads');
  }
}
