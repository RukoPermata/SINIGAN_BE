import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateBlackoutDto {
  @ApiPropertyOptional({
    description: 'Null/omitted means global blackout for all rooms',
    example: 'room-fif-lab-multi',
  })
  @IsOptional()
  @IsString()
  roomId?: string | null;

  @ApiProperty({ example: 'Midterm Exam Week' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 'Centralized written exams' })
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiProperty({ example: '2026-04-14T00:00:00Z' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-04-25T23:59:59Z' })
  @IsDateString()
  endDate!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: 'Academic Administration Bureau' })
  @IsOptional()
  @IsString()
  createdBy?: string;
}

export class UpdateBlackoutDto extends PartialType(CreateBlackoutDto) {}

export class QueryBlackoutsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  roomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
