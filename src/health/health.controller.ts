import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ValkeyService } from '../cache/valkey.service';
import { Public } from '../common/decorators/public.decorator';
import { DatabaseService } from '../database/database.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly valkey: ValkeyService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Health check for PostgreSQL and Valkey' })
  async check() {
    const [postgres, valkey] = await Promise.all([
      this.dbService.ping(),
      this.valkey.ping(),
    ]);

    return {
      status: postgres ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        postgres: postgres ? 'up' : 'down',
        valkey: valkey ? 'up' : 'down',
      },
    };
  }
}
