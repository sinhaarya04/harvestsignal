CREATE TABLE `consent_events` (
	`id` text PRIMARY KEY NOT NULL,
	`participant_id` text NOT NULL,
	`consent` text NOT NULL,
	`evidence` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `research_evaluations` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`commodity` text NOT NULL,
	`variety` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL,
	`invalidated_at` text
);
--> statement-breakpoint
CREATE TABLE `message_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`participant_id` text NOT NULL,
	`region_id` text NOT NULL,
	`text` text NOT NULL,
	`language` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `participants` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`language` text NOT NULL,
	`consent` text NOT NULL,
	`consent_at` text NOT NULL,
	`consent_evidence` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `participant_phone` ON `participants` (`phone`);--> statement-breakpoint
CREATE TABLE `pilot_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`participant_id` text NOT NULL,
	`kind` text NOT NULL,
	`note` text NOT NULL,
	`sale_price` real,
	`sale_date` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `forecast_runs` ADD `invalidated_at` text;--> statement-breakpoint
ALTER TABLE `regions` ADD `confirmed_at` text;--> statement-breakpoint
ALTER TABLE `regions` ADD `area_evidence` text;