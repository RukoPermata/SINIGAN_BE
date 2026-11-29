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
import { Roles } from '../common/decorators/roles.decorator';
import {
  CreateScheduleDto,
  QuerySchedulesDto,
  UpdateScheduleDto,
} from './dto/schedule.dto';
import { SchedulesService } from './schedules.service';

@ApiTags('Schedules')
@ApiBearerAuth()
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get()
  @ApiOperation({ summary: 'List regular weekly class schedules' })
  findAll(@Query() query: QuerySchedulesDto) {
    return this.schedulesService.findAll(query);
  }

  @Roles('admin')
  @Post()
  @ApiOperation({ summary: 'Create regular schedule (Admin)' })
  create(@Body() dto: CreateScheduleDto) {
    return this.schedulesService.create(dto);
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Update regular schedule (Admin)' })
  update(@Param('id') id: string, @Body() dto: UpdateScheduleDto) {
    return this.schedulesService.update(id, dto);
  }

  @Roles('admin')
  @Patch(':id/toggle-status')
  @ApiOperation({ summary: 'Toggle regular schedule status (Admin)' })
  toggleStatus(@Param('id') id: string) {
    return this.schedulesService.toggleStatus(id);
  }

  @Roles('admin')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete regular schedule (Admin)' })
  remove(@Param('id') id: string) {
    return this.schedulesService.remove(id);
  }
}
