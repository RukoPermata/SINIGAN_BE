import {
  BadRequestException,
  Controller,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { StorageService } from '../storage/storage.service';

@ApiTags('Uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly storageService: StorageService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Upload an image file to S3/MinIO' })
  async upload(@Req() req: FastifyRequest) {
    const file = await (req as unknown as { file: () => Promise<any> }).file();
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    if (!String(file.mimetype).startsWith('image/')) {
      throw new BadRequestException('Only image files are allowed');
    }
    const ext = String(file.mimetype).split('/')[1] || 'jpg';
    const key = `uploads/${Bun.randomUUIDv7()}.${ext}`;
    const buffer = await file.toBuffer();
    return this.storageService.uploadBuffer(key, buffer, file.mimetype);
  }
}
