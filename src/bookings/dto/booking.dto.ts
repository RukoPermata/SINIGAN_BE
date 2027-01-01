import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

/** Strict `HH:mm` from 00:00 through 23:59; rejects 24:00, 99:99 and 12:60. */
export const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Strict civil calendar date `YYYY-MM-DD` (validated further in the service). */
export const CIVIL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateBookingDto {
  @ApiProperty({ example: 'room-tult-0701' })
  @IsString()
  @IsNotEmpty()
  roomId!: string;

  @ApiPropertyOptional({
    example: '2026-12-20',
    description: 'YYYY-MM-DD civil date; omitted means today in Asia/Jakarta',
  })
  @IsOptional()
  @Matches(CIVIL_DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @ApiProperty({ example: '09:00' })
  @Matches(HHMM_PATTERN, { message: 'startTime must be HH:mm (00:00-23:59)' })
  startTime!: string;

  @ApiProperty({ example: '11:30' })
  @Matches(HHMM_PATTERN, { message: 'endTime must be HH:mm (00:00-23:59)' })
  endTime!: string;

  @ApiProperty({ example: 'Additional Tutorial for OOP' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'purpose must not be blank' })
  purpose!: string;
}

export class RejectBookingDto {
  @ApiProperty({ example: 'Room is under maintenance' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'rejectionReason must not be blank' })
  rejectionReason!: string;
}

/**
 * Approve takes an empty object: the endpoint carries no decision payload, so
 * any supplied field is an unknown key and is refused by the global pipe.
 */
export class ApproveBookingDto {}

export class UpdateBookingPhotosDto {
  @ApiPropertyOptional({
    description:
      'Controlled evidence reference (`<evidence base>/bookings/<id>/<kind>/<sha256>.<ext>`)',
  })
  @IsOptional()
  @IsString()
  beforePhotoUrl?: string;

  @ApiPropertyOptional({
    description:
      'Controlled evidence reference (`<evidence base>/bookings/<id>/<kind>/<sha256>.<ext>`)',
  })
  @IsOptional()
  @IsString()
  afterPhotoUrl?: string;

  @ApiPropertyOptional({
    example: 'Normal',
    description:
      'Optional layout/condition prediction computed on-device (e.g. Normal, Non_Normal, Standard). When supplied, the backend saves it directly instead of calling the server CV/mock fallback.',
  })
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString({ message: 'predictedLayout must be a string' })
  @Matches(/\S/, { message: 'predictedLayout must not be blank' })
  predictedLayout?: string;

  @ApiPropertyOptional({
    example: 0.892,
    minimum: 0,
    maximum: 1,
    description:
      'Optional confidence score (0.0 to 1.0) computed on-device alongside predictedLayout.',
  })
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @ValidateIf((_dto, value) => value !== undefined)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'cvConfidence must be a finite number' },
  )
  @Min(0, { message: 'cvConfidence must be between 0 and 1' })
  @Max(1, { message: 'cvConfidence must be between 0 and 1' })
  cvConfidence?: number;
}

export class InspectBookingDto {
  @ApiProperty({ enum: ['verified', 'flagged'] })
  @IsIn(['verified', 'flagged'])
  inspectionStatus!: 'verified' | 'flagged';

  @ApiPropertyOptional({ example: 'Chairs arranged properly' })
  @IsOptional()
  @IsString()
  inspectionNotes?: string;

  @ApiPropertyOptional({
    example: 'e96d2f22-7441-4a7d-b24a-0d6ab009d472',
    description:
      'The opaque evidence revision the admin actually displayed. Malformed values are refused without coercion; omitting it is a legacy decision during the transition and a 400 once the E1 cutoff is enabled.',
  })
  // Bypass implicit conversion so the JSON type is validated as sent: a number,
  // boolean or null is refused instead of being coerced into a string.
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString({ message: 'evidenceRevision must be a string' })
  @Matches(/\S/, { message: 'evidenceRevision must not be blank' })
  evidenceRevision?: string;
}

export class QueryBookingsDto {
  @ApiPropertyOptional({ enum: ['pending', 'approved', 'rejected'] })
  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected'])
  status?: 'pending' | 'approved' | 'rejected';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  roomId?: string;

  @ApiPropertyOptional({ example: '2026-12-20' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ enum: ['pending', 'verified', 'flagged'] })
  @IsOptional()
  @IsIn(['pending', 'verified', 'flagged'])
  inspectionStatus?: 'pending' | 'verified' | 'flagged';
}
