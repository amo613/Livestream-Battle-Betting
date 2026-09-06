ALTER TABLE "creators" ADD COLUMN "sec_uid" text;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "avatar_large" text;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "followers" integer;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "profile_seen_ms" bigint;