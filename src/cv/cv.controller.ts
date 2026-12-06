import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl } from 'class-validator';
import { CvService } from './cv.service';

class AnalyzeLayoutDto {
  @ApiProperty({ example: 'https://images.unsplash.com/photo-1580582932707-520aed937b7b' })
  @IsUrl({ require_tld: false })
  imageUrl!: string;

  @ApiProperty({ example: 'Standard', required: false })
  @IsOptional()
  @IsString()
  targetLayout?: string;
}

@ApiTags('CV')
@ApiBearerAuth()
@Controller('cv')
export class CvController {
  constructor(private readonly cvService: CvService) {}

  @Post('analyze')
  @ApiOperation({ summary: 'Analyze room layout from photo URL (CV service or mock)' })
  analyze(@Body() dto: AnalyzeLayoutDto) {
    return this.cvService.analyzeLayout(dto.imageUrl, dto.targetLayout);
  }
}
