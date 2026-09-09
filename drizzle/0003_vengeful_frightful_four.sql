CREATE TABLE "creator_claims" (
	"privy_user" text PRIMARY KEY NOT NULL,
	"creator_user_id" text NOT NULL,
	"handle" text NOT NULL,
	"code" text NOT NULL,
	"expires_ms" bigint NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "owner_privy_user" text;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "owner_wallet" text;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "verified_ms" bigint;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "creators_credited_ms" bigint;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "credit_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trades" ADD COLUMN "creator_fee" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Märkte, die vor der Creator-Beteiligung abgeschlossen wurden, haben keine Anteile: nichts gutzuschreiben (0 statt null)
UPDATE "markets" SET "creators_credited_ms" = 0 WHERE "status" IN ('resolved', 'void');
