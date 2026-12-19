CREATE TABLE "attune_actions" (
	"key" text PRIMARY KEY NOT NULL,
	"labels" jsonb NOT NULL,
	"anim" text DEFAULT 'idle' NOT NULL,
	"video_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_creator_limits" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"max_hosts" integer NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_events" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attune_events_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"host_id" uuid NOT NULL,
	"session_id" uuid,
	"type" text NOT NULL,
	"user_id" uuid,
	"name" text DEFAULT '' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"gift_id" uuid,
	"credits" integer DEFAULT 0 NOT NULL,
	"reply_to" bigint,
	"handled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_gifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"labels" jsonb NOT NULL,
	"emoji" text NOT NULL,
	"credits" integer NOT NULL,
	"animation" text DEFAULT 'pop' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_hosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"owner_id" uuid,
	"name" text NOT NULL,
	"avatar_url" text DEFAULT '' NOT NULL,
	"gender" text DEFAULT 'female' NOT NULL,
	"ethnicity" text DEFAULT '' NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"reply_language" text DEFAULT 'auto' NOT NULL,
	"personality" text DEFAULT 'sweet' NOT NULL,
	"persona" text DEFAULT '' NOT NULL,
	"voice" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"scene_key" text DEFAULT '' NOT NULL,
	"action_media" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"script" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"knowledge" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"greeting" text DEFAULT '' NOT NULL,
	"thank_template" text DEFAULT '' NOT NULL,
	"reply_interval_sec" integer DEFAULT 8 NOT NULL,
	"status" text DEFAULT 'offline' NOT NULL,
	"live_since" timestamp with time zone,
	"session_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_scenes" (
	"key" text PRIMARY KEY NOT NULL,
	"labels" jsonb NOT NULL,
	"image_url" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attune_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" uuid NOT NULL,
	"owner_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"units_charged" integer DEFAULT 0 NOT NULL,
	"credits_charged" integer DEFAULT 0 NOT NULL,
	"gift_credits" integer DEFAULT 0 NOT NULL,
	"peak_viewers" integer DEFAULT 0 NOT NULL,
	"end_reason" text
);
--> statement-breakpoint
CREATE TABLE "coin_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"type" text NOT NULL,
	"delta_milli" bigint NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "withdrawals" ADD COLUMN "source" text DEFAULT 'affiliate' NOT NULL;--> statement-breakpoint
ALTER TABLE "withdrawals" ADD COLUMN "coins_milli" bigint;--> statement-breakpoint
CREATE INDEX "attune_ev_host_seq_idx" ON "attune_events" USING btree ("host_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "attune_host_slug_uq" ON "attune_hosts" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "attune_host_owner_idx" ON "attune_hosts" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "attune_sess_host_idx" ON "attune_sessions" USING btree ("host_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "coin_request_uq" ON "coin_ledger" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "coin_user_idx" ON "coin_ledger" USING btree ("user_id","created_at");