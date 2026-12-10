CREATE TABLE IF NOT EXISTS "championship_photos" (
	"id" serial PRIMARY KEY NOT NULL,
	"group_id" integer NOT NULL,
	"photo_key" text NOT NULL,
	"mime" text NOT NULL,
	"data" text NOT NULL,
	"caption" text,
	"uploaded_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "championship_photos" ADD CONSTRAINT "championship_photos_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "championship_photos" ADD CONSTRAINT "championship_photos_uploaded_by_players_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "championship_photos_group_key_idx" ON "championship_photos" USING btree ("group_id","photo_key");