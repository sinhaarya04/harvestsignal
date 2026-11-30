CREATE TABLE `forecast_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`commodity` text NOT NULL,
	`variety` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `forecasts_region_time` ON `forecast_runs` (`region_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `market_prices` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`commodity` text NOT NULL,
	`variety` text NOT NULL,
	`date` text NOT NULL,
	`price` real NOT NULL,
	`source` text NOT NULL,
	`ingested_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_series_date` ON `market_prices` (`region_id`,`commodity`,`variety`,`date`);--> statement-breakpoint
CREATE TABLE `regions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`district` text NOT NULL,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`radius_km` integer NOT NULL,
	`commodity` text NOT NULL,
	`variety` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ingestion_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`provider` text NOT NULL,
	`status` text NOT NULL,
	`count` integer NOT NULL,
	`message` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `runs_region_time` ON `ingestion_runs` (`region_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`scope` text NOT NULL,
	`provider` text NOT NULL,
	`payload` text NOT NULL,
	`fetched_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `snapshot_scope_provider` ON `snapshots` (`region_id`,`scope`,`provider`);