ALTER TABLE "bookings" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "submission_fingerprint" text;--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_user_idempotency_key_uq" ON "bookings" USING btree ("user_id","idempotency_key");