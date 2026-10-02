CREATE TABLE "entity_visits" (
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"first_visited_at" timestamp NOT NULL,
	"last_visited_at" timestamp NOT NULL,
	CONSTRAINT "entity_visits_entity_kind_entity_id_pk" PRIMARY KEY("entity_kind","entity_id")
);
--> statement-breakpoint
CREATE TABLE "spotlight_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"family" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid,
	"payload" jsonb NOT NULL,
	"href" text NOT NULL,
	"anchor_key" text,
	"occurred_at" timestamp NOT NULL,
	"factors" jsonb NOT NULL,
	"base_score" real NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"seen_count" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp,
	"clicked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spotlight_prefs" (
	"kind" text PRIMARY KEY NOT NULL,
	"multiplier" real DEFAULT 1 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "spotlight_cards_key_uq" ON "spotlight_cards" USING btree ("key");--> statement-breakpoint
CREATE INDEX "spotlight_cards_status_kind_idx" ON "spotlight_cards" USING btree ("status","kind");