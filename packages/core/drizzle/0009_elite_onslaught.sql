ALTER TABLE "conversations" ADD COLUMN "intimacy" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "intimacy_day" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "intimacy_today" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "session_epoch" integer DEFAULT 0 NOT NULL;