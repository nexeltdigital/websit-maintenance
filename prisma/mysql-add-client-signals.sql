-- Alert-style client monitoring features (RUM, feedback, bug reports).
-- Run this once in phpMyAdmin on an existing database, then redeploy.
-- For a fresh database use prisma/mysql-init.sql instead.

ALTER TABLE `Website`
  ADD COLUMN `publicKey` VARCHAR(191) NULL,
  ADD COLUMN `paymentGatewayName` VARCHAR(191) NULL,
  ADD COLUMN `paymentGatewayUrl` VARCHAR(191) NULL;

CREATE UNIQUE INDEX `Website_publicKey_key` ON `Website`(`publicKey`);

UPDATE `Website`
SET `publicKey` = REPLACE(UUID(), '-', '')
WHERE `publicKey` IS NULL;

ALTER TABLE `Notification` MODIFY `type` ENUM(
  'SITE_DOWN', 'SSL_EXPIRY', 'SECURITY', 'CRITICAL_ISSUE', 'PERF_DEGRADATION',
  'SCAN_FAILURE', 'SCAN_COMPLETED', 'DAILY_SUMMARY', 'CHANGE_DETECTED',
  'REVIEW_NEEDED', 'CLIENT_FEEDBACK', 'BUG_REPORT'
) NOT NULL;

CREATE TABLE `RumMetric` (
  `id` VARCHAR(191) NOT NULL,
  `websiteId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `value` DOUBLE NOT NULL,
  `rating` VARCHAR(191) NULL,
  `path` TEXT NULL,
  `device` VARCHAR(191) NULL,
  `connection` VARCHAR(191) NULL,
  `country` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `RumMetric_websiteId_name_createdAt_idx`(`websiteId`, `name`, `createdAt`),
  INDEX `RumMetric_createdAt_idx`(`createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `FeedbackResponse` (
  `id` VARCHAR(191) NOT NULL,
  `websiteId` VARCHAR(191) NOT NULL,
  `score` INTEGER NOT NULL,
  `comment` TEXT NULL,
  `pageUrl` TEXT NULL,
  `email` VARCHAR(191) NULL,
  `userAgent` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `FeedbackResponse_websiteId_createdAt_idx`(`websiteId`, `createdAt`),
  INDEX `FeedbackResponse_createdAt_idx`(`createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `BugReport` (
  `id` VARCHAR(191) NOT NULL,
  `websiteId` VARCHAR(191) NOT NULL,
  `pageUrl` TEXT NULL,
  `description` TEXT NOT NULL,
  `name` VARCHAR(191) NULL,
  `email` VARCHAR(191) NULL,
  `userAgent` TEXT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  INDEX `BugReport_websiteId_createdAt_idx`(`websiteId`, `createdAt`),
  INDEX `BugReport_status_createdAt_idx`(`status`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `RumMetric` ADD CONSTRAINT `RumMetric_websiteId_fkey`
  FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `FeedbackResponse` ADD CONSTRAINT `FeedbackResponse_websiteId_fkey`
  FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `BugReport` ADD CONSTRAINT `BugReport_websiteId_fkey`
  FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
