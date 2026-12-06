import { Global, Module } from '@nestjs/common';
import { CvController } from './cv.controller';
import { CvService } from './cv.service';

@Global()
@Module({
  controllers: [CvController],
  providers: [CvService],
  exports: [CvService],
})
export class CvModule {}
