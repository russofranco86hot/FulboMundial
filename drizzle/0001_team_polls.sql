CREATE TABLE IF NOT EXISTS "team_polls" (
	"id" serial PRIMARY KEY NOT NULL,
	"match_id" integer NOT NULL,
	"options" jsonb NOT NULL,
	"votes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"chosen_index" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_polls_match_uniq" UNIQUE("match_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_polls" ADD CONSTRAINT "team_polls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
