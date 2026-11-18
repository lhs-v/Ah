CREATE TABLE "anchor_sky_order" (
	"slot" text PRIMARY KEY NOT NULL,
	"anchor_ids" jsonb NOT NULL,
	"names" jsonb NOT NULL,
	"anchor_set" text NOT NULL,
	"previous" jsonb,
	"computed_at" timestamp DEFAULT now() NOT NULL
);
