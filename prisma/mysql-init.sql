-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `role` ENUM('ADMIN', 'DEVELOPER', 'VIEWER') NOT NULL DEFAULT 'DEVELOPER',
    `active` BOOLEAN NOT NULL DEFAULT true,
    `lastLoginAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    INDEX `User_role_idx`(`role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Website` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `url` VARCHAR(191) NOT NULL,
    `clientName` VARCHAR(191) NOT NULL,
    `technology` ENUM('WORDPRESS', 'ELEMENTOR', 'WOOCOMMERCE', 'LARAVEL', 'CORE_PHP', 'STATIC', 'OTHER') NOT NULL DEFAULT 'OTHER',
    `hostingProvider` VARCHAR(191) NULL,
    `serverType` VARCHAR(191) NULL,
    `frequency` ENUM('DAILY', 'WEEKLY', 'MONTHLY', 'MANUAL') NOT NULL DEFAULT 'WEEKLY',
    `assignedDeveloperId` VARCHAR(191) NULL,
    `status` ENUM('HEALTHY', 'WARNING', 'CRITICAL', 'DOWN', 'UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
    `authorized` BOOLEAN NOT NULL DEFAULT false,
    `monitoringEnabled` BOOLEAN NOT NULL DEFAULT true,
    `healthScore` INTEGER NULL,
    `notes` TEXT NULL,
    `tags` JSON NOT NULL,
    `lastScanAt` DATETIME(3) NULL,
    `nextScanAt` DATETIME(3) NULL,
    `lastScanStatus` ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL') NULL,
    `sslExpiresAt` DATETIME(3) NULL,
    `responseTimeMs` INTEGER NULL,
    `wpIntegrationEnabled` BOOLEAN NOT NULL DEFAULT false,
    `integrationSecretEnc` VARCHAR(191) NULL,
    `baseline` JSON NULL,
    `baselineUpdatedAt` DATETIME(3) NULL,
    `scanExclusions` JSON NOT NULL,
    `acceptedIssueKeys` JSON NOT NULL,
    `importantPages` JSON NOT NULL,
    `publicKey` VARCHAR(191) NULL,
    `paymentGatewayName` VARCHAR(191) NULL,
    `paymentGatewayUrl` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Website_clientName_idx`(`clientName`),
    INDEX `Website_technology_idx`(`technology`),
    INDEX `Website_status_idx`(`status`),
    INDEX `Website_nextScanAt_idx`(`nextScanAt`),
    INDEX `Website_assignedDeveloperId_idx`(`assignedDeveloperId`),
    UNIQUE INDEX `Website_url_key`(`url`),
    UNIQUE INDEX `Website_publicKey_key`(`publicKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Scan` (
    `id` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `triggeredById` VARCHAR(191) NULL,
    `trigger` ENUM('MANUAL', 'SCHEDULED', 'RETRY') NOT NULL DEFAULT 'MANUAL',
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL') NOT NULL DEFAULT 'QUEUED',
    `progress` INTEGER NOT NULL DEFAULT 0,
    `currentStep` TEXT NULL,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `durationMs` INTEGER NULL,
    `healthScore` INTEGER NULL,
    `error` TEXT NULL,
    `summary` JSON NULL,
    `metrics` JSON NULL,
    `screenshotPath` VARCHAR(191) NULL,
    `performanceScore` INTEGER NULL,
    `accessibilityScore` INTEGER NULL,
    `seoScore` INTEGER NULL,
    `bestPracticesScore` INTEGER NULL,
    `lcpMs` INTEGER NULL,
    `cls` DOUBLE NULL,
    `inpMs` INTEGER NULL,
    `ttfbMs` INTEGER NULL,
    `pageLoadMs` INTEGER NULL,
    `comparison` JSON NULL,
    `changeDetection` JSON NULL,
    `aiValidation` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Scan_websiteId_createdAt_idx`(`websiteId`, `createdAt`),
    INDEX `Scan_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CheckResult` (
    `id` VARCHAR(191) NOT NULL,
    `scanId` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `status` ENUM('PASS', 'FAIL', 'WARN', 'INFO', 'SKIP', 'ERROR') NOT NULL,
    `severity` ENUM('CRITICAL', 'HIGH', 'MEDIUM', 'LOW') NULL,
    `message` TEXT NOT NULL,
    `details` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CheckResult_scanId_idx`(`scanId`),
    INDEX `CheckResult_websiteId_key_idx`(`websiteId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Issue` (
    `id` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `scanId` VARCHAR(191) NULL,
    `fingerprint` VARCHAR(191) NOT NULL,
    `checkKey` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` TEXT NOT NULL,
    `severity` ENUM('CRITICAL', 'HIGH', 'MEDIUM', 'LOW') NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `affectedUrl` TEXT NULL,
    `evidence` JSON NULL,
    `screenshotPath` VARCHAR(191) NULL,
    `aiRecommendation` TEXT NULL,
    `aiRootCause` TEXT NULL,
    `assignedDeveloperId` VARCHAR(191) NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'FIXED', 'IGNORED') NOT NULL DEFAULT 'OPEN',
    `reviewStatus` ENUM('CONFIRMED', 'NEEDS_REVIEW', 'DISMISSED') NOT NULL DEFAULT 'CONFIRMED',
    `confidenceScore` INTEGER NOT NULL DEFAULT 100,
    `occurrenceCount` INTEGER NOT NULL DEFAULT 1,
    `regressionCount` INTEGER NOT NULL DEFAULT 0,
    `resolutionNotes` TEXT NULL,
    `detectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastConfirmedAt` DATETIME(3) NULL,
    `fixedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Issue_status_idx`(`status`),
    INDEX `Issue_severity_idx`(`severity`),
    INDEX `Issue_reviewStatus_idx`(`reviewStatus`),
    INDEX `Issue_assignedDeveloperId_idx`(`assignedDeveloperId`),
    INDEX `Issue_websiteId_status_idx`(`websiteId`, `status`),
    INDEX `Issue_detectedAt_idx`(`detectedAt`),
    UNIQUE INDEX `Issue_websiteId_fingerprint_key`(`websiteId`, `fingerprint`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `IssueComment` (
    `id` VARCHAR(191) NOT NULL,
    `issueId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `IssueComment_issueId_createdAt_idx`(`issueId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `IssueEvent` (
    `id` VARCHAR(191) NOT NULL,
    `issueId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `type` ENUM('CREATED', 'REOPENED', 'STATUS_CHANGED', 'ASSIGNED', 'COMMENT', 'RESCAN', 'UPDATED', 'CONFIRMED', 'DISMISSED', 'WORSENED', 'IMPROVED', 'SEEN') NOT NULL,
    `message` TEXT NOT NULL,
    `meta` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `IssueEvent_issueId_createdAt_idx`(`issueId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Report` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('PORTFOLIO', 'CLIENT', 'WEBSITE', 'DAILY', 'WEEKLY') NOT NULL,
    `format` ENUM('PDF', 'CSV', 'JSON') NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NULL,
    `clientName` VARCHAR(191) NULL,
    `periodStart` DATETIME(3) NULL,
    `periodEnd` DATETIME(3) NULL,
    `filePath` VARCHAR(191) NULL,
    `fileSize` INTEGER NULL,
    `data` JSON NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Report_type_createdAt_idx`(`type`, `createdAt`),
    INDEX `Report_websiteId_idx`(`websiteId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Notification` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('SITE_DOWN', 'SSL_EXPIRY', 'SECURITY', 'CRITICAL_ISSUE', 'PERF_DEGRADATION', 'SCAN_FAILURE', 'SCAN_COMPLETED', 'DAILY_SUMMARY', 'CHANGE_DETECTED', 'REVIEW_NEEDED', 'CLIENT_FEEDBACK', 'BUG_REPORT') NOT NULL,
    `severity` ENUM('CRITICAL', 'HIGH', 'MEDIUM', 'LOW') NOT NULL DEFAULT 'MEDIUM',
    `title` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `websiteId` VARCHAR(191) NULL,
    `issueId` VARCHAR(191) NULL,
    `channel` VARCHAR(191) NOT NULL DEFAULT 'in_app',
    `read` BOOLEAN NOT NULL DEFAULT false,
    `sentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Notification_read_createdAt_idx`(`read`, `createdAt`),
    INDEX `Notification_websiteId_idx`(`websiteId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NULL,
    `meta` JSON NULL,
    `ip` VARCHAR(191) NULL,
    `userAgent` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditLog_createdAt_idx`(`createdAt`),
    INDEX `AuditLog_userId_idx`(`userId`),
    INDEX `AuditLog_entity_entityId_idx`(`entity`, `entityId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WebsiteChange` (
    `id` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `scanId` VARCHAR(191) NULL,
    `pageUrl` TEXT NOT NULL,
    `changeType` VARCHAR(191) NOT NULL,
    `severity` ENUM('CRITICAL', 'HIGH', 'MEDIUM', 'LOW') NOT NULL DEFAULT 'LOW',
    `summary` TEXT NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `diff` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `WebsiteChange_websiteId_createdAt_idx`(`websiteId`, `createdAt`),
    INDEX `WebsiteChange_changeType_idx`(`changeType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Setting` (
    `key` VARCHAR(191) NOT NULL,
    `value` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ScanJob` (
    `id` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `trigger` ENUM('MANUAL', 'SCHEDULED', 'RETRY') NOT NULL DEFAULT 'MANUAL',
    `error` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ScanJob_websiteId_createdAt_idx`(`websiteId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- AddForeignKey
ALTER TABLE `Website` ADD CONSTRAINT `Website_assignedDeveloperId_fkey` FOREIGN KEY (`assignedDeveloperId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Scan` ADD CONSTRAINT `Scan_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Scan` ADD CONSTRAINT `Scan_triggeredById_fkey` FOREIGN KEY (`triggeredById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CheckResult` ADD CONSTRAINT `CheckResult_scanId_fkey` FOREIGN KEY (`scanId`) REFERENCES `Scan`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CheckResult` ADD CONSTRAINT `CheckResult_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Issue` ADD CONSTRAINT `Issue_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Issue` ADD CONSTRAINT `Issue_scanId_fkey` FOREIGN KEY (`scanId`) REFERENCES `Scan`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Issue` ADD CONSTRAINT `Issue_assignedDeveloperId_fkey` FOREIGN KEY (`assignedDeveloperId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IssueComment` ADD CONSTRAINT `IssueComment_issueId_fkey` FOREIGN KEY (`issueId`) REFERENCES `Issue`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IssueComment` ADD CONSTRAINT `IssueComment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IssueEvent` ADD CONSTRAINT `IssueEvent_issueId_fkey` FOREIGN KEY (`issueId`) REFERENCES `Issue`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IssueEvent` ADD CONSTRAINT `IssueEvent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Report` ADD CONSTRAINT `Report_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Report` ADD CONSTRAINT `Report_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Notification` ADD CONSTRAINT `Notification_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Notification` ADD CONSTRAINT `Notification_issueId_fkey` FOREIGN KEY (`issueId`) REFERENCES `Issue`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AuditLog` ADD CONSTRAINT `AuditLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WebsiteChange` ADD CONSTRAINT `WebsiteChange_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ScanJob` ADD CONSTRAINT `ScanJob_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RumMetric` ADD CONSTRAINT `RumMetric_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FeedbackResponse` ADD CONSTRAINT `FeedbackResponse_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BugReport` ADD CONSTRAINT `BugReport_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


