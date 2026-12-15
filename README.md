# SINI-GAN Backend (`SINIGAN_BE`)

NestJS + Bun backend for the **SINI-GAN** Campus Room Booking & Computer Vision Inspection mobile app.

## Stack
- **Runtime**: Bun (`Bun.sql`, `Bun.redis`, `Bun.password` Argon2id, `Bun.s3`, `Bun.randomUUIDv7`)
- **Framework**: NestJS 11 + Fastify (`@fastify/helmet`, `@fastify/multipart`, `ValidationPipe`)
- **API Prefix & Docs**: `/api/v1` & Swagger UI at `/api/v1/docs`
- **Database**: PostgreSQL 17 + Drizzle ORM
- **Cache & Token Store**: Valkey 8
- **Object Storage**: S3 / MinIO

## Quick Start (Local)
```bash
cp .env.example .env
bun install
bun run db:generate
bun run db:migrate
bun run db:seed
bun run dev
```

## Docker Compose (with Traefik `proxy` network)
```bash
docker compose up -d --build
```
API: `https://sinigan-be.uwuu.dev/api/v1`  
Swagger: `https://sinigan-be.uwuu.dev/api/v1/docs`
