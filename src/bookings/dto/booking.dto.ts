import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export class CreateBookingDto {
  @ApiProperty({ example: 'room-tult-0701' })
  @IsString()
  @IsNotEmpty()
  roomId!: string;

  @ApiProperty({ example: '2026-12-20', description: 'YYYY-MM-DD' })
  @IsDateString()
  date!: string;

  @ApiProperty({ example: '09:00' })
  @Matches(/^\d{2}:\d{2}$/, { message: 'startTime must be HH:mm' })
  startTime!: string;

  @ApiProperty({ example: '11:30' })
  @Matches(/^\d{2}:\d{2}$/, { message: 'endTime must be HH:mm' })
  endTime!: string;

  @ApiProperty({ example: 'Additional Tutorial for OOP' })
  @IsString()
  @IsNotEmpty()
  purpose!: string;
}

export class RejectBookingDto {
  @ApiProperty({ example: 'Room is under maintenance' })
  @IsString()
  @IsNotEmpty()
  rejectionReason!: string;
}

export class UpdateBookingPhotosDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  beforePhotoUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  afterPhotoUrl?: string;
}

export class InspectBookingDto {
  @ApiProperty({ enum: ['verified', 'flagged'] })
  @IsIn(['verified', 'flagged'])
  inspectionStatus!: 'verified' | 'flagged';

  @ApiPropertyOptional({ example: 'Chairs arranged properly' })
  @IsOptional()
  @IsString()
  inspectionNotes?: string;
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
