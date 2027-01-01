import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { CurrentUser, type AuthUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { BookingsService } from './bookings.service';
import {
  ApproveBookingDto,
  CreateBookingDto,
  InspectBookingDto,
  QueryBookingsDto,
  RejectBookingDto,
  UpdateBookingPhotosDto,
} from './dto/booking.dto';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get()
  @ApiOperation({ summary: 'List bookings (own for student, all for admin)' })
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryBookingsDto) {
    return this.bookingsService.findAll(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get booking detail' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.bookingsService.findOne(id, user);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a new room booking request (Idempotency-Key makes a retry safe)',
  })
  create(
    @Body() dto: CreateBookingDto,
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.bookingsService.create(dto, user, idempotencyKey);
  }

  @Roles('admin')
  @Patch(':id/approve')
  @ApiOperation({ summary: 'Approve a booking request (Admin)' })
  approve(
    @Param('id') id: string,
    @Body() _dto: ApproveBookingDto,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.bookingsService.approve(id, admin);
  }

  @Roles('admin')
  @Patch(':id/reject')
  @ApiOperation({ summary: 'Reject a booking request with reason (Admin)' })
  reject(
    @Param('id') id: string,
    @Body() dto: RejectBookingDto,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.bookingsService.reject(id, dto, admin);
  }

  @Patch(':id/photos')
  @ApiOperation({
    summary:
      'Update before/after photo URLs (uses on-device CV when provided, else triggers server CV on after)',
  })
  updatePhotos(
    @Param('id') id: string,
    @Body() dto: UpdateBookingPhotosDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.updatePhotos(id, dto, user);
  }

  @Post(':id/photos/upload')
  @ApiConsumes('multipart/form-data')
  @ApiQuery({ name: 'type', enum: ['before', 'after'], required: true })
  @ApiQuery({ name: 'predictedLayout', required: false, type: String })
  @ApiQuery({ name: 'cvConfidence', required: false, type: Number })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary:
      'Upload before/after photo to S3/MinIO (uses on-device CV query params when provided)',
  })
  async uploadPhoto(
    @Param('id') id: string,
    @Query('type') type: 'before' | 'after',
    @Query('predictedLayout') predictedLayoutRaw: string | undefined,
    @Query('cvConfidence') cvConfidenceRaw: string | undefined,
    @Req() req: FastifyRequest,
    @CurrentUser() user: AuthUser,
  ) {
    if (type !== 'before' && type !== 'after') {
      throw new BadRequestException('type query must be "before" or "after"');
    }

    let predictedLayout: string | undefined;
    if (predictedLayoutRaw !== undefined) {
      const trimmed = predictedLayoutRaw.trim();
      if (trimmed.length === 0) {
        throw new BadRequestException('predictedLayout must not be blank');
      }
      predictedLayout = trimmed;
    }

    let cvConfidence: number | undefined;
    if (cvConfidenceRaw !== undefined) {
      const trimmed = cvConfidenceRaw.trim();
      const parsed = trimmed.length === 0 ? Number.NaN : Number(trimmed);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        throw new BadRequestException('cvConfidence must be between 0 and 1');
      }
      cvConfidence = parsed;
    }

    const file = await (req as unknown as { file: () => Promise<any> }).file();
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    if (!String(file.mimetype).startsWith('image/')) {
      throw new BadRequestException('Only image files are allowed');
    }
    const buffer = await file.toBuffer();
    return this.bookingsService.uploadPhoto(
      id,
      type,
      buffer,
      file.mimetype,
      user,
      { predictedLayout, cvConfidence },
    );
  }

  @Roles('admin')
  @Patch(':id/inspection')
  @ApiOperation({ summary: 'Submit admin room condition inspection decision (Admin)' })
  inspect(
    @Param('id') id: string,
    @Body() dto: InspectBookingDto,
    @CurrentUser() admin: AuthUser,
  ) {
    // The displayed revision travels in the body and is validated there; the
    // service refuses malformed, stale or foreign revisions without coercion.
    return this.bookingsService.inspect(id, dto, admin);
  }
}
