ALTER TABLE "conversations" ADD COLUMN "memory_since" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_interaction_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "reset_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "conv_last_interaction_idx" ON "conversations" USING btree ("last_interaction_at");--> statement-breakpoint
CREATE INDEX "messages_archived_idx" ON "messages" USING btree ("archived_at");--> statement-breakpoint
-- 老对话:感情从对话创建时算起;7 天倒计时从这次升级开始算(给老用户完整的保留期,不会一升级就清零)
UPDATE "conversations" SET "memory_since" = "created_at", "last_interaction_at" = now() WHERE EXISTS (SELECT 1 FROM "messages" m WHERE m."conversation_id" = "conversations"."id" AND m."role" = 'user');
