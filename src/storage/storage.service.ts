import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Client } from 'bun';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  private readonly publicBaseUrl: string;

  constructor(private readonly configService: ConfigService) {
    const endpoint =
      this.configService.get<string>('S3_ENDPOINT') ?? 'http://localhost:9000';
    const bucket =
      this.configService.get<string>('S3_BUCKET') ?? 'sinigan-uploads';
    const accessKeyId =
      this.configService.get<string>('S3_ACCESS_KEY_ID') ?? 'minioadmin';
    const secretAccessKey =
      this.configService.get<string>('S3_SECRET_ACCESS_KEY') ?? 'minioadmin';
    const region = this.configService.get<string>('S3_REGION') ?? 'us-east-1';

    this.publicBaseUrl = (
      this.configService.get<string>('S3_PUBLIC_URL') ??
      `${endpoint.replace(/\/$/, '')}/${bucket}`
    ).replace(/\/$/, '');

    this.client = new S3Client({
      endpoint,
      bucket,
      accessKeyId,
      secretAccessKey,
      region,
    });
  }

  async uploadBuffer(
    key: string,
    buffer: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; url: string }> {
    try {
      await this.client.write(key, buffer, { type: contentType });
      return {
        key,
        url: `${this.publicBaseUrl}/${key}`,
      };
    } catch (error) {
      this.logger.error(`S3 upload failed for key "${key}"`, error);
      throw new InternalServerErrorException('Failed to upload file to storage');
    }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.delete(key);
    } catch (error) {
      this.logger.warn(`S3 delete failed for key "${key}": ${String(error)}`);
    }
  }
}
