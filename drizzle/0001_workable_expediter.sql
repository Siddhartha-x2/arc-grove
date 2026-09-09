CREATE TABLE `grove_account` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`password` text,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `grove_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `grove_account_user_idx` ON `grove_account` (`user_id`);--> statement-breakpoint
CREATE TABLE `planner_links` (
	`user_id` text PRIMARY KEY NOT NULL,
	`legacy_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `grove_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `planner_links_legacy_id_unique` ON `planner_links` (`legacy_id`);--> statement-breakpoint
CREATE TABLE `grove_rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grove_rate_limit_key_unique` ON `grove_rate_limit` (`key`);--> statement-breakpoint
CREATE TABLE `grove_session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `grove_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grove_session_token_unique` ON `grove_session` (`token`);--> statement-breakpoint
CREATE INDEX `grove_session_user_idx` ON `grove_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `grove_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grove_user_email_unique` ON `grove_user` (`email`);--> statement-breakpoint
CREATE TABLE `grove_verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `grove_verification_identifier_idx` ON `grove_verification` (`identifier`);