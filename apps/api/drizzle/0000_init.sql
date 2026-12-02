CREATE SEQUENCE "public"."sync_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "bags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"bean_id" uuid NOT NULL,
	"machine_id" uuid,
	"opened_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "beans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"roaster" text,
	"name" text NOT NULL,
	"origin" text,
	"region" text,
	"altitude_m" integer,
	"variety" text,
	"process" text,
	"roast_level" text,
	"roast_date" date,
	"tasting_notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"scan_image_ref" text,
	"extraction_confidence" jsonb
);
--> statement-breakpoint
CREATE TABLE "machines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"name" text NOT NULL,
	"brand" text,
	"model" text,
	"scale_min" double precision NOT NULL,
	"scale_max" double precision NOT NULL,
	"step" double precision DEFAULT 1 NOT NULL,
	"stepped" boolean DEFAULT true NOT NULL,
	"scale_labels" jsonb,
	"secondary_adjustment" jsonb,
	"default_dose" double precision DEFAULT 18 NOT NULL,
	"default_ratio" double precision DEFAULT 2 NOT NULL,
	"target_time_min" double precision DEFAULT 25 NOT NULL,
	"target_time_max" double precision DEFAULT 30 NOT NULL,
	"learned_params" jsonb
);
--> statement-breakpoint
CREATE TABLE "shots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"bag_id" uuid NOT NULL,
	"machine_id" uuid NOT NULL,
	"grind_setting" double precision NOT NULL,
	"dose_g" double precision NOT NULL,
	"yield_g" double precision,
	"time_s" double precision,
	"feedback_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rating" integer,
	"notes" text,
	"predicted_setting" double precision,
	"predicted_time" double precision,
	"pulled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bags" ADD CONSTRAINT "bags_bean_id_beans_id_fk" FOREIGN KEY ("bean_id") REFERENCES "public"."beans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bags" ADD CONSTRAINT "bags_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shots" ADD CONSTRAINT "shots_bag_id_bags_id_fk" FOREIGN KEY ("bag_id") REFERENCES "public"."bags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shots" ADD CONSTRAINT "shots_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bags_user_seq_idx" ON "bags" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "bags_bean_idx" ON "bags" USING btree ("bean_id");--> statement-breakpoint
CREATE INDEX "beans_user_seq_idx" ON "beans" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "machines_user_seq_idx" ON "machines" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "shots_user_seq_idx" ON "shots" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "shots_bag_idx" ON "shots" USING btree ("bag_id");--> statement-breakpoint
CREATE INDEX "shots_machine_idx" ON "shots" USING btree ("machine_id");