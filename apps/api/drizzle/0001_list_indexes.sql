CREATE INDEX "bags_machine_idx" ON "bags" USING btree ("machine_id");--> statement-breakpoint
CREATE INDEX "bags_user_created_idx" ON "bags" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "beans_user_created_idx" ON "beans" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "shots_user_pulled_idx" ON "shots" USING btree ("user_id","pulled_at");