ALTER TABLE "positions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "positions" CASCADE;--> statement-breakpoint
DROP TABLE "sessions" CASCADE;--> statement-breakpoint
DROP INDEX "trades_user_idx";--> statement-breakpoint
CREATE INDEX "trades_user_t_idx" ON "trades" USING btree ("user","t");--> statement-breakpoint
ALTER TABLE "battles" DROP COLUMN "snapshot_hash";--> statement-breakpoint
ALTER TABLE "markets" DROP COLUMN "volume";--> statement-breakpoint
ALTER TABLE "markets" DROP COLUMN "fees";