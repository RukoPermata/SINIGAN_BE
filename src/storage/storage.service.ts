import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Client } from 'bun';
import { createHash } from 'node:crypto';

/**
 * The object-store surface `StorageService` depends on. The default adapter
 * talks to S3/MinIO through Bun's client; a test substitutes an in-memory
 * store with the same read/write/delete contract.
 */
export interface ObjectStore {
  write(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  read(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

class S3ObjectStore implements ObjectStore {
  constructor(private readonly client: S3Client) {}

  async write(key: string, bytes: Uint8Array, contentType: string) {
    await this.client.write(key, bytes, { type: contentType });
  }

  async read(key: string): Promise<Uint8Array | null> {
    try {
      const buffer = await this.client.file(key).arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.delete(key);
  }
}

/**
 * Controlled evidence keys are content addressed: `bookings/<id>/<kind>/<sha256>.<ext>`.
 * The digest in the key pins the exact bytes, so a reference that still hashes
 * to its own key cannot have been replaced. A matching host or a unique upload
 * filename proves nothing on its own.
 */
export const EVIDENCE_KEY_PATTERN =
  /^bookings\/([A-Za-z0-9._-]+)\/(before|after)\/([0-9a-f]{64})\.([a-z0-9]{2,5})$/;

/** Hex SHA-256 of the exact object bytes. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The content-addressed key for one piece of booking evidence. */
export function evidenceKey(
  bookingId: string,
  kind: 'before' | 'after',
  bytes: Uint8Array,
  contentType: string,
): string {
  const ext =
    (contentType.split('/')[1] ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase() ||
    'jpg';
  return `bookings/${bookingId}/${kind}/${sha256Hex(bytes)}.${ext}`;
}

/** Identity carried by a controlled evidence reference. */
export interface EvidenceReference {
  key: string;
  bookingId: string;
  kind: 'before' | 'after';
  digest: string;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function toBytes(buffer: Buffer | Uint8Array): Uint8Array {
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

interface StoreConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  publicBaseUrl: string;
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly store: ObjectStore;
  private readonly publicBaseUrl: string;
  /**
   * Booking evidence lives in its own bucket with its own credentials when
   * `S3_EVIDENCE_*` is configured (see compose.yml), so ordinary uploads and
   * reviewed evidence never share a write policy. Without that configuration
   * the evidence bucket is the upload bucket.
   */
  private readonly evidenceStore: ObjectStore;
  private readonly evidenceBaseUrl: string;

  constructor(
    private readonly configService: ConfigService,
    @Optional() stores?: { uploads?: ObjectStore; evidence?: ObjectStore },
  ) {
    const uploads = this.storeConfig('S3', 'sinigan-uploads');
    const evidence = this.storeConfig(
      'S3_EVIDENCE',
      uploads.bucket,
      uploads.publicBaseUrl,
    );

    this.publicBaseUrl = uploads.publicBaseUrl;
    this.evidenceBaseUrl = evidence.publicBaseUrl;
    this.store = stores?.uploads ?? new S3ObjectStore(this.clientFor(uploads));
    this.evidenceStore =
      stores?.evidence ??
      (evidence.bucket === uploads.bucket && stores?.uploads
        ? stores.uploads
        : new S3ObjectStore(this.clientFor(evidence)));
  }

  private storeConfig(
    prefix: 'S3' | 'S3_EVIDENCE',
    defaultBucket: string,
    defaultPublicUrl?: string,
  ): StoreConfig {
    const read = (suffix: string) => {
      const value = this.configService.get<string>(`${prefix}_${suffix}`);
      return value === undefined || value === null || value === ''
        ? undefined
        : value;
    };
    const endpoint =
      read('ENDPOINT') ??
      this.configService.get<string>('S3_ENDPOINT') ??
      'http://localhost:9000';
    const bucket =
      prefix === 'S3'
        ? (this.configService.get<string>('S3_BUCKET') ?? defaultBucket)
        : (read('BUCKET') ?? defaultBucket);
    return {
      endpoint,
      bucket,
      accessKeyId:
        read('ACCESS_KEY_ID') ??
        this.configService.get<string>('S3_ACCESS_KEY_ID') ??
        'minioadmin',
      secretAccessKey:
        read('SECRET_ACCESS_KEY') ??
        this.configService.get<string>('S3_SECRET_ACCESS_KEY') ??
        'minioadmin',
      region:
        read('REGION') ??
        this.configService.get<string>('S3_REGION') ??
        'us-east-1',
      publicBaseUrl: (
        read('PUBLIC_URL') ??
        defaultPublicUrl ??
        `${endpoint.replace(/\/$/, '')}/${bucket}`
      ).replace(/\/$/, ''),
    };
  }

  private clientFor(config: StoreConfig): S3Client {
    return new S3Client({
      endpoint: config.endpoint,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
    });
  }

  /**
   * Writes [buffer] at [key] under the write-once policy: an existing object
   * is never replaced. Re-writing identical bytes is an idempotent retry that
   * returns the same reference; different bytes at an occupied key are a 409,
   * so no reference can be made to serve different content.
   */
  async uploadBuffer(
    key: string,
    buffer: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; url: string }> {
    return this.writeOnce(this.store, this.publicBaseUrl, key, buffer, contentType);
  }

  private async writeOnce(
    store: ObjectStore,
    baseUrl: string,
    key: string,
    buffer: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; url: string }> {
    const bytes = toBytes(buffer);
    try {
      const existing = await store.read(key);
      if (existing) {
        if (!sameBytes(existing, bytes)) {
          throw new ConflictException(
            `Storage object "${key}" is write-once and already holds different bytes`,
          );
        }
        return { key, url: `${baseUrl}/${key}` };
      }
      await store.write(key, bytes, contentType);
      return { key, url: `${baseUrl}/${key}` };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      this.logger.error(`S3 upload failed for key "${key}"`, error);
      throw new InternalServerErrorException('Failed to upload file to storage');
    }
  }

  /**
   * Uploads one piece of booking evidence at its content-addressed key, so the
   * returned reference is verifiable against the exact stored bytes.
   */
  async uploadEvidencePhoto(
    bookingId: string,
    kind: 'before' | 'after',
    buffer: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; url: string }> {
    const key = evidenceKey(bookingId, kind, toBytes(buffer), contentType);
    return this.writeOnce(
      this.evidenceStore,
      this.evidenceBaseUrl,
      key,
      buffer,
      contentType,
    );
  }

  /**
   * Parses a controlled evidence reference. Returns null for anything else:
   * another host, another bucket, a query/fragment, or a key that is not
   * content addressed (legacy `before-<uuid>.jpg` uploads included).
   */
  parseEvidenceReference(
    url: string | null | undefined,
  ): EvidenceReference | null {
    if (typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (trimmed.length === 0) return null;
    const prefix = `${this.evidenceBaseUrl}/`;
    if (!trimmed.startsWith(prefix)) return null;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.search.length > 0 || parsed.hash.length > 0) return null;
    const match = EVIDENCE_KEY_PATTERN.exec(trimmed.slice(prefix.length));
    if (!match) return null;
    return {
      key: match[0],
      bookingId: match[1],
      kind: match[2] as 'before' | 'after',
      digest: match[3],
    };
  }

  /**
   * The bytes the displayed reference resolves to, read straight from the
   * evidence store without any cache. Null when the reference is not
   * controlled or the object is gone.
   */
  async readReference(
    url: string | null | undefined,
  ): Promise<Uint8Array | null> {
    const reference = this.parseEvidenceReference(url);
    if (!reference) return null;
    return this.evidenceStore.read(reference.key);
  }

  /**
   * Whether [url] is a controlled evidence reference whose stored bytes still
   * hash to the digest pinned in its key. The bytes are re-read every time, so
   * an object changed behind the service's back stops qualifying.
   */
  async isTrustedEvidenceReference(
    url: string | null | undefined,
  ): Promise<boolean> {
    const reference = this.parseEvidenceReference(url);
    if (!reference) return false;
    const bytes = await this.evidenceStore.read(reference.key);
    if (!bytes) return false;
    return sha256Hex(bytes) === reference.digest;
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.store.delete(key);
    } catch (error) {
      this.logger.warn(`S3 delete failed for key "${key}": ${String(error)}`);
    }
  }
}
