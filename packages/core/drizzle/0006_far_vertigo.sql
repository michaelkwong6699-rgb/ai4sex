ALTER TABLE "characters" ADD COLUMN "voice_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "status" text DEFAULT 'done' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "voice_reply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "messages_status_idx" ON "messages" USING btree ("status");