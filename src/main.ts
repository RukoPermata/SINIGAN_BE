import 'reflect-metadata';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureHttpApp } from './common/http-setup';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: true }),
  );

  await configureHttpApp(app);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SINI-GAN API')
    .setDescription(
      'Campus Room Booking & Computer Vision Inspection Backend API',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/v1/docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  console.log(`SINI-GAN API running on http://0.0.0.0:${port}/api/v1`);
  console.log(`Swagger UI available at http://0.0.0.0:${port}/api/v1/docs`);
}

bootstrap();
