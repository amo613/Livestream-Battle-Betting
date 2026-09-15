ALTER TABLE "battles" ADD COLUMN "regions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "series" jsonb;