import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { BlackoutsService } from './blackouts.service';
import {
  CreateBlackoutDto,
  QueryBlackoutsDto,
  UpdateBlackoutDto,
} from './dto/blackout.dto';

@ApiTags('Blackouts')
@ApiBearerAuth()
@Controller('blackouts')
export class BlackoutsController {
  constructor(private readonly blackoutsService: BlackoutsService) {}

  @Get()
  @ApiOperation({ summary: 'List blackout periods' })
  findAll(@Query() query: QueryBlackoutsDto) {
    return this.blackoutsService.findAll(query);
  }

  @Roles('admin')
  @Post()
  @ApiOperation({ summary: 'Create blackout period (Admin)' })
  create(@Body() dto: CreateBlackoutDto, @CurrentUser() user: AuthUser) {
    return this.blackoutsService.create(dto, user);
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Update blackout period (Admin)' })
  update(@Param('id') id: string, @Body() dto: UpdateBlackoutDto) {
    return this.blackoutsService.update(id, dto);
  }

  @Roles('admin')
  @Patch(':id/toggle-status')
  @ApiOperation({ summary: 'Toggle blackout period status (Admin)' })
  toggleStatus(@Param('id') id: string) {
    return this.blackoutsService.toggleStatus(id);
  }

  @Roles('admin')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete blackout period (Admin)' })
  remove(@Param('id') id: string) {
    return this.blackoutsService.remove(id);
  }
}
