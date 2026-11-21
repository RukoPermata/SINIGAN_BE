import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'Raka Pratama' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '103022400032' })
  @IsString()
  @IsNotEmpty()
  identityNumber!: string;

  @ApiProperty({ example: 'raka.pratama@student.telkomuniversity.ac.id' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'password123', minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional({ enum: ['student', 'admin'], default: 'student' })
  @IsOptional()
  @IsIn(['student', 'admin'])
  role?: 'student' | 'admin';

  @ApiPropertyOptional({ example: 'S1 Software Engineering' })
  @IsOptional()
  @IsString()
  program?: string;

  @ApiPropertyOptional({ example: 'Facilities & Infrastructure Bureau' })
  @IsOptional()
  @IsString()
  unit?: string;
}

export class LoginDto {
  @ApiProperty({
    description: 'Email or NIM/NIP',
    example: 'raka.pratama@student.telkomuniversity.ac.id',
  })
  @IsString()
  @IsNotEmpty()
  identity!: string;

  @ApiProperty({ example: 'password123' })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}

export class UpdatePreferencesDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  notificationsEnabled!: boolean;
}
