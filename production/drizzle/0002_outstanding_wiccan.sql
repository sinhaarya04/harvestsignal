CREATE TABLE `boundary_reviews` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`region_id` text NOT NULL,
	`scope` text NOT NULL,
	`dataset_version` text NOT NULL,
	`feature_id` text NOT NULL,
	`status` text NOT NULL,
	`evidence_source` text NOT NULL,
	`notes` text NOT NULL,
	`reviewer` text NOT NULL,
	`review_date` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `boundary_review_lookup` ON `boundary_reviews` (`region_id`,`scope`,`dataset_version`,`feature_id`,`id`);