CREATE TABLE "battles" (
	"battle_id" text PRIMARY KEY NOT NULL,
	"room_id" text NOT NULL,
	"creator_a" text NOT NULL,
	"creator_b" text,
	"battle_type" integer,
	"start_ms" bigint,
	"end_ms" bigint,
	"duration_s" integer,
	"status" text NOT NULL,
	"winner" text,
	"void_reason" text,
	"final_score_a" integer DEFAULT 0 NOT NULL,
	"final_score_b" integer DEFAULT 0 NOT NULL,
	"snapshot_hash" text,
	"detected_ms" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creators" (
	"user_id" text PRIMARY KEY NOT NULL,
	"display_id" text NOT NULL,
	"nickname" text DEFAULT '' NOT NULL,
	"avatar" text,
	"rating" double precision DEFAULT 1500 NOT NULL,
	"battles" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"updated_ms" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"t" bigint NOT NULL,
	"type" text NOT NULL,
	"battle_id" text,
	"payload" jsonb
);
--> statement-breakpoint
CREATE TABLE "faucet_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"t" bigint NOT NULL,
	"tusdc" bigint NOT NULL,
	"sol" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "markets" (
	"battle_id" text PRIMARY KEY NOT NULL,
	"pubkey" text NOT NULL,
	"status" text NOT NULL,
	"l0" bigint NOT NULL,
	"p_open" integer NOT NULL,
	"p_last" integer NOT NULL,
	"volume" bigint DEFAULT 0 NOT NULL,
	"fees" bigint DEFAULT 0 NOT NULL,
	"winner" text,
	"void_reason" text,
	"resolved_tx" text,
	"opened_ms" bigint NOT NULL,
	"updated_ms" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"market" text NOT NULL,
	"user" text NOT NULL,
	"shares_a" bigint DEFAULT 0 NOT NULL,
	"shares_b" bigint DEFAULT 0 NOT NULL,
	"cost_basis" bigint DEFAULT 0 NOT NULL,
	"claimed" boolean DEFAULT false NOT NULL,
	"realized_pnl" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "positions_market_user_pk" PRIMARY KEY("market","user")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"session_pubkey" text PRIMARY KEY NOT NULL,
	"user" text NOT NULL,
	"expires_ms" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ticks" (
	"battle_id" text NOT NULL,
	"t" bigint NOT NULL,
	"score_a" integer NOT NULL,
	"score_b" integer NOT NULL,
	"tau" integer NOT NULL,
	"p_model" integer NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "ticks_battle_id_t_pk" PRIMARY KEY("battle_id","t")
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"sig" text PRIMARY KEY NOT NULL,
	"market" text NOT NULL,
	"user" text NOT NULL,
	"side" text NOT NULL,
	"kind" text NOT NULL,
	"shares" bigint NOT NULL,
	"collateral" bigint NOT NULL,
	"price" integer NOT NULL,
	"tick_id" bigint NOT NULL,
	"t" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_snapshots" (
	"t" bigint PRIMARY KEY NOT NULL,
	"owned_liquidity" bigint NOT NULL,
	"total_shares" bigint NOT NULL,
	"nav_per_share" bigint NOT NULL,
	"fee_pool" bigint NOT NULL,
	"total_locked" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "battles_detected_idx" ON "battles" USING btree ("detected_ms");--> statement-breakpoint
CREATE INDEX "events_battle_idx" ON "events" USING btree ("battle_id");--> statement-breakpoint
CREATE INDEX "faucet_user_t_idx" ON "faucet_grants" USING btree ("user_id","t");--> statement-breakpoint
CREATE INDEX "positions_user_idx" ON "positions" USING btree ("user");--> statement-breakpoint
CREATE INDEX "trades_user_idx" ON "trades" USING btree ("user");--> statement-breakpoint
CREATE INDEX "trades_market_idx" ON "trades" USING btree ("market");