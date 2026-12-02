ALTER TABLE "bags" ADD COLUMN "frozen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "beans" ADD COLUMN "is_decaf" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shots" ADD COLUMN "secondary_setting" double precision;