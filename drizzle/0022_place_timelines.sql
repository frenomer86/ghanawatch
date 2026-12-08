-- Time machine: yearly ground-cover measurements of a place, kept because a finished season never changes
-- (src/lib/server/explore/timeline.ts).
-- Down: drop table "place_timelines".

CREATE TABLE "place_timelines" (
	"key" text PRIMARY KEY NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"payload" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
