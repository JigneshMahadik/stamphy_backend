CREATE TABLE `customer_rewards` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_mobile_masked` text NOT NULL,
	`shop_id` text NOT NULL,
	`shop_name` text NOT NULL,
	`program_id` text NOT NULL,
	`card_id` text,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`terms` text NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`unlocked_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`redeemed_at` text,
	`redeemed_by_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_id`) REFERENCES `reward_programs`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`card_id`) REFERENCES `loyalty_cards`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`redeemed_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_rewards_code_idx` ON `customer_rewards` (`code`);--> statement-breakpoint
CREATE INDEX `customer_rewards_customer_status_idx` ON `customer_rewards` (`customer_id`,`status`);--> statement-breakpoint
CREATE INDEX `customer_rewards_shop_status_idx` ON `customer_rewards` (`shop_id`,`status`);--> statement-breakpoint
CREATE TABLE `loyalty_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_mobile_masked` text NOT NULL,
	`customer_initials` text NOT NULL,
	`customer_joined_at` text NOT NULL,
	`shop_id` text NOT NULL,
	`program_id` text NOT NULL,
	`stamps_earned` integer DEFAULT 0 NOT NULL,
	`total_lifetime_stamps` integer DEFAULT 0 NOT NULL,
	`required_stamps` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`customer_status` text DEFAULT 'active' NOT NULL,
	`last_stamp_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_id`) REFERENCES `reward_programs`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loyalty_cards_customer_shop_idx` ON `loyalty_cards` (`customer_id`,`shop_id`);--> statement-breakpoint
CREATE INDEX `loyalty_cards_shop_idx` ON `loyalty_cards` (`shop_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`target_role` text NOT NULL,
	`target_user_id` text NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`read` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`link_to` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_user_role_idx` ON `notifications` (`target_user_id`,`target_role`,`read`);--> statement-breakpoint
CREATE TABLE `otp_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`mobile_digits` text NOT NULL,
	`code` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `otp_challenges_mobile_idx` ON `otp_challenges` (`mobile_digits`);--> statement-breakpoint
CREATE TABLE `reward_programs` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`offer_headline` text NOT NULL,
	`description` text NOT NULL,
	`required_stamps` integer NOT NULL,
	`validity_days` integer NOT NULL,
	`terms` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reward_programs_shop_status_idx` ON `reward_programs` (`shop_id`,`status`);--> statement-breakpoint
CREATE TABLE `shops` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`address` text NOT NULL,
	`area` text NOT NULL,
	`hours` text NOT NULL,
	`owner_name` text NOT NULL,
	`phone` text NOT NULL,
	`email` text NOT NULL,
	`logo_code` text NOT NULL,
	`description` text NOT NULL,
	`qr_status` text DEFAULT 'active' NOT NULL,
	`qr_version` integer DEFAULT 1 NOT NULL,
	`qr_last_updated` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shops_slug_idx` ON `shops` (`slug`);--> statement-breakpoint
CREATE INDEX `shops_category_area_idx` ON `shops` (`category`,`area`);--> statement-breakpoint
CREATE TABLE `stamp_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_initials` text NOT NULL,
	`customer_mobile_masked` text NOT NULL,
	`shop_id` text NOT NULL,
	`shop_name` text NOT NULL,
	`shop_logo_code` text NOT NULL,
	`card_id` text NOT NULL,
	`decided_by_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`date_label` text NOT NULL,
	`time_label` text NOT NULL,
	`decided_at` text,
	`rejection_reason` text,
	FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `loyalty_cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `stamp_requests_shop_status_idx` ON `stamp_requests` (`shop_id`,`status`);--> statement-breakpoint
CREATE INDEX `stamp_requests_customer_status_idx` ON `stamp_requests` (`customer_id`,`status`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`name` text NOT NULL,
	`mobile` text NOT NULL,
	`mobile_digits` text NOT NULL,
	`email` text,
	`avatar_initials` text NOT NULL,
	`joined_at` text NOT NULL,
	`shop_id` text,
	`notif_stamp_updates` integer DEFAULT true NOT NULL,
	`notif_reward_alerts` integer DEFAULT true NOT NULL,
	`notif_promotional_offers` integer DEFAULT false NOT NULL,
	`share_visit_stats` integer DEFAULT true NOT NULL,
	`hide_full_phone_from_staff` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_mobile_digits_idx` ON `users` (`mobile_digits`);--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);--> statement-breakpoint
CREATE TABLE `visit_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`shop_id` text NOT NULL,
	`shop_name` text NOT NULL,
	`shop_logo_code` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`timestamp` text NOT NULL,
	`date_iso` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `visit_activities_customer_idx` ON `visit_activities` (`customer_id`,`date_iso`);