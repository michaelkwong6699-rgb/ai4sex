CREATE TABLE "attune_renders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cache_key" text NOT NULL,
	"host_id" uuid NOT NULL,
	"owner_id" uuid,
	"text" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"voice_id" text DEFAULT '' NOT NULL,
	"avatar_url" text DEFAULT '' NOT NULL,
	"want_video" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"audio_url" text,
	"audio_ms" integer,
	"video_url" text,
	"video_task_id" text,
	"video_note" text,
	"error" text,
	"tts_provider" text,
	"video_provider" text,
	"cost_usd_micros" integer DEFAULT 0 NOT NULL,
	"credits_charged" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attune_events" ADD COLUMN "audio_url" text;--> statement-breakpoint
ALTER TABLE "attune_events" ADD COLUMN "audio_ms" integer;--> statement-breakpoint
ALTER TABLE "attune_hosts" ADD COLUMN "render_mode" text DEFAULT 'tts' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "attune_render_key_uq" ON "attune_renders" USING btree ("cache_key");--> statement-breakpoint
CREATE INDEX "attune_render_host_idx" ON "attune_renders" USING btree ("host_id");--> statement-breakpoint
CREATE INDEX "attune_render_status_idx" ON "attune_renders" USING btree ("status");