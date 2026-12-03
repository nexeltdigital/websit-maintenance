-- MySQL stores Prisma `String` as VARCHAR(191) by default. Scanner messages,
-- AI recommendations and error details routinely exceed that limit, which made
-- completed scans fail while saving issues and notifications.
ALTER TABLE `Website` MODIFY `notes` TEXT NULL;

ALTER TABLE `Scan`
  MODIFY `currentStep` TEXT NULL,
  MODIFY `error` TEXT NULL;

ALTER TABLE `CheckResult` MODIFY `message` TEXT NOT NULL;

ALTER TABLE `Issue`
  MODIFY `description` TEXT NOT NULL,
  MODIFY `affectedUrl` TEXT NULL,
  MODIFY `aiRecommendation` TEXT NULL,
  MODIFY `aiRootCause` TEXT NULL,
  MODIFY `resolutionNotes` TEXT NULL;

ALTER TABLE `IssueComment` MODIFY `body` TEXT NOT NULL;

ALTER TABLE `IssueEvent` MODIFY `message` TEXT NOT NULL;

ALTER TABLE `Notification` MODIFY `message` TEXT NOT NULL;

ALTER TABLE `AuditLog` MODIFY `userAgent` TEXT NULL;

ALTER TABLE `WebsiteChange`
  MODIFY `pageUrl` TEXT NOT NULL,
  MODIFY `summary` TEXT NOT NULL;

ALTER TABLE `ScanJob` MODIFY `error` TEXT NULL;
