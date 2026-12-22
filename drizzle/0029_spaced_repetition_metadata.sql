CREATE TABLE `phrase_practice_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`phrase_id` text NOT NULL,
	`rating` text NOT NULL,
	`error_context` text DEFAULT '' NOT NULL,
	`practiced_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`phrase_id`) REFERENCES `phrases`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "phrase_practice_events_rating_check" CHECK("phrase_practice_events"."rating" IN ('again', 'hard', 'good', 'easy')),
	CONSTRAINT "phrase_practice_events_error_context_check" CHECK(length("phrase_practice_events"."error_context") <= 200 AND ("phrase_practice_events"."rating" IN ('again', 'hard') OR "phrase_practice_events"."error_context" = ''))
);
--> statement-breakpoint
CREATE INDEX `idx_phrase_practice_events_phrase_user` ON `phrase_practice_events` (`phrase_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `idx_phrase_practice_events_user_phrase_time` ON `phrase_practice_events` (`user_id`,`phrase_id`,"practiced_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE TABLE `phrase_practice_state` (
	`user_id` text NOT NULL,
	`phrase_id` text NOT NULL,
	`practice_count` integer NOT NULL,
	`again_count` integer DEFAULT 0 NOT NULL,
	`hard_count` integer DEFAULT 0 NOT NULL,
	`good_count` integer DEFAULT 0 NOT NULL,
	`easy_count` integer DEFAULT 0 NOT NULL,
	`last_error_context` text DEFAULT '' NOT NULL,
	`last_rating` text NOT NULL,
	`last_practiced_at` text NOT NULL,
	`next_review_at` text NOT NULL,
	`fsrs_state` integer NOT NULL,
	`fsrs_stability` real NOT NULL,
	`fsrs_difficulty` real NOT NULL,
	`fsrs_reps` integer NOT NULL,
	`fsrs_lapses` integer NOT NULL,
	`fsrs_scheduled_days` integer NOT NULL,
	`fsrs_learning_step` integer NOT NULL,
	`fsrs_schedule_status` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `phrase_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`phrase_id`) REFERENCES `phrases`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "phrase_practice_state_counts_check" CHECK("phrase_practice_state"."practice_count" > 0 AND "phrase_practice_state"."again_count" >= 0 AND "phrase_practice_state"."hard_count" >= 0 AND "phrase_practice_state"."good_count" >= 0 AND "phrase_practice_state"."easy_count" >= 0 AND "phrase_practice_state"."practice_count" = "phrase_practice_state"."again_count" + "phrase_practice_state"."hard_count" + "phrase_practice_state"."good_count" + "phrase_practice_state"."easy_count"),
	CONSTRAINT "phrase_practice_state_rating_check" CHECK("phrase_practice_state"."last_rating" IN ('again', 'hard', 'good', 'easy')),
	CONSTRAINT "phrase_practice_state_error_context_check" CHECK(length("phrase_practice_state"."last_error_context") <= 200),
	CONSTRAINT "phrase_practice_state_fsrs_state_check" CHECK("phrase_practice_state"."fsrs_state" BETWEEN 0 AND 3),
	CONSTRAINT "phrase_practice_state_fsrs_bounds_check" CHECK("phrase_practice_state"."fsrs_stability" >= 0 AND "phrase_practice_state"."fsrs_difficulty" BETWEEN 0 AND 10 AND "phrase_practice_state"."fsrs_reps" >= 0 AND "phrase_practice_state"."fsrs_lapses" >= 0 AND "phrase_practice_state"."fsrs_scheduled_days" >= 0 AND "phrase_practice_state"."fsrs_learning_step" >= 0),
	CONSTRAINT "phrase_practice_state_schedule_status_check" CHECK("phrase_practice_state"."fsrs_schedule_status" IN ('new', 'learning', 'review'))
);
--> statement-breakpoint
CREATE INDEX `idx_phrase_practice_state_phrase_user` ON `phrase_practice_state` (`phrase_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `idx_phrase_practice_state_user_due` ON `phrase_practice_state` (`user_id`,`next_review_at`,`phrase_id`);
