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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { CreateRoomDto, QueryRoomsDto, UpdateRoomDto } from './dto/room.dto';
import { RoomsService } from './rooms.service';

@ApiTags('Rooms')
@ApiBearerAuth()
@Controller('rooms')
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Get()
  @ApiOperation({ summary: 'List rooms with optional filters' })
  findAll(@Query() query: QueryRoomsDto) {
    return this.roomsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get room details by ID' })
  findOne(@Param('id') id: string) {
    return this.roomsService.findOne(id);
  }

  @Get(':id/availability')
  @ApiOperation({ summary: 'Get room availability, schedules, blackouts, and bookings for a date' })
  @ApiQuery({ name: 'date', required: false, example: '2026-12-16' })
  getAvailability(@Param('id') id: string, @Query('date') date?: string) {
    return this.roomsService.getAvailability(id, date);
  }

  @Roles('admin')
  @Post()
  @ApiOperation({ summary: 'Create a new room (Admin)' })
  create(@Body() dto: CreateRoomDto) {
    return this.roomsService.create(dto);
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Update room details (Admin)' })
  update(@Param('id') id: string, @Body() dto: UpdateRoomDto) {
    return this.roomsService.update(id, dto);
  }

  @Roles('admin')
  @Patch(':id/toggle-status')
  @ApiOperation({ summary: 'Toggle room active/inactive status (Admin)' })
  toggleStatus(@Param('id') id: string) {
    return this.roomsService.toggleStatus(id);
  }

  @Roles('admin')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete room (Admin)' })
  remove(@Param('id') id: string) {
    return this.roomsService.remove(id);
  }
}
