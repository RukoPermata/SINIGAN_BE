import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateScheduleDto {
  @ApiProperty({ example: 'room-tult-0701' })
  @IsString()
  @IsNotEmpty()
  roomId!: string;

  @ApiProperty({ example: 'SE4803' })
  @IsString()
  @IsNotEmpty()
  courseCode!: string;

  @ApiProperty({ example: 'Mobile Application Programming' })
  @IsString()
  @IsNotEmpty()
  courseName!: string;

  @ApiProperty({ example: 'Dr. Budi Santoso, M.Kom.' })
  @IsString()
  @IsNotEmpty()
  lecturerName!: string;

  @ApiProperty({ example: 'SE-48-03' })
  @IsString()
  @IsNotEmpty()
  classGroup!: string;

  @ApiProperty({ example: 1, description: '1 = Monday ... 7 = Sunday' })
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek!: number;

  @ApiProperty({ example: '07:30' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be HH:mm (00:00-23:59)',
  })
  startTime!: string;

  @ApiProperty({ example: '10:30' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be HH:mm (00:00-23:59)',
  })
  endTime!: string;

  @ApiProperty({ example: 'Even Semester 2024/2025' })
  @IsString()
  @IsNotEmpty()
  semester!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateScheduleDto extends PartialType(CreateScheduleDto) {}

export class QuerySchedulesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  roomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
