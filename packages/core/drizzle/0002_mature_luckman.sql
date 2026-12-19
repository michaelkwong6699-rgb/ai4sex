CREATE TABLE "canvas_creations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"size" text NOT NULL,
	"persons" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"prompt" text NOT NULL,
	"parent_id" uuid,
	"seconds" integer,
	"resolution" text,
	"status" text NOT NULL,
	"provider_task_id" text,
	"media_url" text,
	"credits_cost" integer NOT NULL,
	"request_id" text NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "canvas_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" text NOT NULL,
	"key" text NOT NULL,
	"labels" jsonb NOT NULL,
	"prompt" text NOT NULL,
	"min_tier" text DEFAULT 'free' NOT NULL,
	"ethnicities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"user_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "source_creation_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_packages" ADD COLUMN "tier_grant" text;--> statement-breakpoint
ALTER TABLE "credit_packages" ADD COLUMN "tier_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "canvas_user_idx" ON "canvas_creations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "canvas_status_idx" ON "canvas_creations" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "canvas_request_uq" ON "canvas_creations" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "canvas_opt_uq" ON "canvas_options" USING btree ("category","key");--> statement-breakpoint
CREATE INDEX "memberships_user_idx" ON "memberships" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_order_uq" ON "memberships" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "characters_owner_idx" ON "characters" USING btree ("owner_id");