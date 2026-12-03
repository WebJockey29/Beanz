ALTER TABLE "beans" ADD COLUMN "producer" text;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "altitude_range_m" jsonb;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "species" text;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "robusta_pct" integer;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "roast_degree" double precision;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "roast_degree_scale" text;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "roast_level_basis" text;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "best_before_date" date;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "is_blend" boolean;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "intended_use" text;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "net_weight_g" integer;