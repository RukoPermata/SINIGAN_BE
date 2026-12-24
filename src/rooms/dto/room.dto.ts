import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateRoomDto {
  @ApiProperty({ example: 'TULT-0701' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'TULT Building' })
  @IsString()
  @IsNotEmpty()
  building!: string;

  @ApiProperty({ example: 7 })
  @IsInt()
  @Min(1)
  floor!: number;

  @ApiProperty({ example: 40 })
  @IsInt()
  @Min(1)
  capacity!: number;

  @ApiProperty({ example: ['HD Projector', 'AC', 'Whiteboard'] })
  @IsArray()
  @IsString({ each: true })
  facilities!: string[];

  @ApiPropertyOptional({ example: 'https://images.unsplash.com/photo-1580582932707-520aed937b7b' })
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 'Standard', example: 'Standard' })
  @IsOptional()
  @IsString()
  targetLayout?: string;

  @ApiPropertyOptional({ example: 'Regular air-conditioned theory classroom' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'West Wing, near floor 7 stairs' })
  @IsOptional()
  @IsString()
  locationNotes?: string;

  @ApiPropertyOptional({ example: -6.96935 })
  @IsOptional()
  @IsNumber()
  latitude?: number;

  @ApiPropertyOptional({ example: 107.62814 })
  @IsOptional()
  @IsNumber()
  longitude?: number;
}

export class UpdateRoomDto extends PartialType(CreateRoomDto) {}

export class QueryRoomsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  building?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  floor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  minCapacity?: number;

  @ApiPropertyOptional({ description: 'Filter by active flag (true/false)' })
  @IsOptional()
  // Parse explicitly before the global implicit conversion can coerce "false"
  // or "0" into true. Query values arrive as strings; anything else is left
  // untouched so @IsBoolean rejects it with 400.
  @Transform(({ obj, key }) => {
    const raw = (obj as Record<string, unknown>)[key];
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return raw;
  })
  @IsIn([true, false], { message: 'isActive must be true or false' })
  @IsBoolean()
  isActive?: boolean;
}
