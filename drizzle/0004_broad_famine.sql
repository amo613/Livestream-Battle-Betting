ALTER TABLE "markets" ADD COLUMN "closed_ms" bigint;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "close_attempts" integer DEFAULT 0 NOT NULL;