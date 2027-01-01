import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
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

  @ApiProperty({
    example: '2026-04-14',
    description: 'Inclusive WIB civil date (YYYY-MM-DD); legacy midnight timestamps are mapped',
  })
  @IsString()
  startDate!: string;

  @ApiProperty({
    example: '2026-04-25',
    description: 'Inclusive WIB civil date (YYYY-MM-DD)',
  })
  @IsString()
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
