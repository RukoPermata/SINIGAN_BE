import { Module } from '@nestjs/common';
import { BlackoutsController } from './blackouts.controller';
import { BlackoutsService } from './blackouts.service';

@Module({
  controllers: [BlackoutsController],
  providers: [BlackoutsService],
})
export class BlackoutsModule {}
