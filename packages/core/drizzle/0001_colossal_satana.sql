CREATE TABLE "affiliate_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"type" text NOT NULL,
	"delta_cents" integer NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "affiliate_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"referrer_id" uuid,
	"self_referral" boolean DEFAULT false NOT NULL,
	"signup_ip_hash" text,
	"star" integer DEFAULT 0 NOT NULL,
	"star_rated_at" timestamp with time zone,
	"star_stats" jsonb,
	"custom_l1_bp" integer,
	"agent_note" text,
	"status" text DEFAULT 'active' NOT NULL,
	"bep20_address" text,
	"trc20_address" text,
	"address_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"buyer_id" uuid NOT NULL,
	"beneficiary_id" uuid NOT NULL,
	"scheme" text NOT NULL,
	"kind" text NOT NULL,
	"rate_bp" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"credit_amount" integer DEFAULT 0 NOT NULL,
	"release_mode" text NOT NULL,
	"released_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"fee_cents" integer NOT NULL,
	"net_cents" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"tx_hash" text,
	"review_note" text,
	"reviewed_by" uuid,
	"eta" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "affl_request_uq" ON "affiliate_ledger" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "affl_user_idx" ON "affiliate_ledger" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "aff_code_uq" ON "affiliate_profiles" USING btree ("code");--> statement-breakpoint
CREATE INDEX "aff_referrer_idx" ON "affiliate_profiles" USING btree ("referrer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comm_order_benef_kind_uq" ON "commissions" USING btree ("order_id","beneficiary_id","kind");--> statement-breakpoint
CREATE INDEX "comm_benef_idx" ON "commissions" USING btree ("beneficiary_id");--> statement-breakpoint
CREATE INDEX "comm_buyer_idx" ON "commissions" USING btree ("buyer_id");--> statement-breakpoint
CREATE INDEX "wd_status_idx" ON "withdrawals" USING btree ("status","created_at");