-- CreateEnum
CREATE TYPE "public"."Role" AS ENUM ('ADMIN', 'DEVELOPER', 'VIEWER');

-- CreateEnum
CREATE TYPE "public"."Technology" AS ENUM ('WORDPRESS', 'ELEMENTOR', 'WOOCOMMERCE', 'LARAVEL', 'CORE_PHP', 'STATIC', 'OTHER');

-- CreateEnum
CREATE TYPE "public"."WebsiteStatus" AS ENUM ('HEALTHY', 'WARNING', 'CRITICAL', 'DOWN', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "public"."ScanFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'MANUAL');

-- CreateEnum
CREATE TYPE "public"."ScanStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL');

-- CreateEnum
CREATE TYPE "public"."ScanTrigger" AS ENUM ('MANUAL', 'SCHEDULED', 'RETRY');

-- CreateEnum
CREATE TYPE "public"."CheckStatus" AS ENUM ('PASS', 'FAIL', 'WARN', 'INFO', 'SKIP', 'ERROR');

-- CreateEnum
CREATE TYPE "public"."Severity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "public"."IssueStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'FIXED', 'IGNORED');

-- CreateEnum
CREATE TYPE "public"."ReportType" AS ENUM ('PORTFOLIO', 'CLIENT', 'WEBSITE', 'DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "public"."ReportFormat" AS ENUM ('PDF', 'CSV', 'JSON');

-- CreateEnum
CREATE TYPE "public"."NotificationType" AS ENUM ('SITE_DOWN', 'SSL_EXPIRY', 'SECURITY', 'CRITICAL_ISSUE', 'PERF_DEGRADATION', 'SCAN_FAILURE', 'SCAN_COMPLETED', 'DAILY_SUMMARY');

-- CreateEnum
CREATE TYPE "public"."IssueEventType" AS ENUM ('CREATED', 'REOPENED', 'STATUS_CHANGED', 'ASSIGNED', 'COMMENT', 'RESCAN', 'UPDATED');

-- CreateTable
CREATE TABLE "public"."User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "public"."Role" NOT NULL DEFAULT 'DEVELOPER',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Website" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "technology" "public"."Technology" NOT NULL DEFAULT 'OTHER',
    "hostingProvider" TEXT,
    "serverType" TEXT,
    "frequency" "public"."ScanFrequency" NOT NULL DEFAULT 'WEEKLY',
    "assignedDeveloperId" TEXT,
    "status" "public"."WebsiteStatus" NOT NULL DEFAULT 'UNKNOWN',
    "authorized" BOOLEAN NOT NULL DEFAULT false,
    "monitoringEnabled" BOOLEAN NOT NULL DEFAULT true,
    "healthScore" INTEGER,
    "notes" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastScanAt" TIMESTAMP(3),
    "nextScanAt" TIMESTAMP(3),
    "lastScanStatus" "public"."ScanStatus",
    "sslExpiresAt" TIMESTAMP(3),
    "responseTimeMs" INTEGER,
    "wpIntegrationEnabled" BOOLEAN NOT NULL DEFAULT false,
    "integrationSecretEnc" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Scan" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "triggeredById" TEXT,
    "trigger" "public"."ScanTrigger" NOT NULL DEFAULT 'MANUAL',
    "status" "public"."ScanStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "currentStep" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "healthScore" INTEGER,
    "error" TEXT,
    "summary" JSONB,
    "metrics" JSONB,
    "screenshotPath" TEXT,
    "performanceScore" INTEGER,
    "accessibilityScore" INTEGER,
    "seoScore" INTEGER,
    "bestPracticesScore" INTEGER,
    "lcpMs" INTEGER,
    "cls" DOUBLE PRECISION,
    "inpMs" INTEGER,
    "ttfbMs" INTEGER,
    "pageLoadMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Scan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CheckResult" (
    "id" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" "public"."CheckStatus" NOT NULL,
    "severity" "public"."Severity",
    "message" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Issue" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "scanId" TEXT,
    "fingerprint" TEXT NOT NULL,
    "checkKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "severity" "public"."Severity" NOT NULL,
    "category" TEXT NOT NULL,
    "affectedUrl" TEXT,
    "evidence" JSONB,
    "screenshotPath" TEXT,
    "aiRecommendation" TEXT,
    "aiRootCause" TEXT,
    "assignedDeveloperId" TEXT,
    "status" "public"."IssueStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNotes" TEXT,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fixedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."IssueComment" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IssueComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."IssueEvent" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "userId" TEXT,
    "type" "public"."IssueEventType" NOT NULL,
    "message" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IssueEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Report" (
    "id" TEXT NOT NULL,
    "type" "public"."ReportType" NOT NULL,
    "format" "public"."ReportFormat" NOT NULL,
    "title" TEXT NOT NULL,
    "websiteId" TEXT,
    "clientName" TEXT,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "filePath" TEXT,
    "fileSize" INTEGER,
    "data" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Notification" (
    "id" TEXT NOT NULL,
    "type" "public"."NotificationType" NOT NULL,
    "severity" "public"."Severity" NOT NULL DEFAULT 'MEDIUM',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "websiteId" TEXT,
    "issueId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'in_app',
    "read" BOOLEAN NOT NULL DEFAULT false,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "meta" JSONB,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "public"."ScanJob" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "jobId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "trigger" "public"."ScanTrigger" NOT NULL DEFAULT 'MANUAL',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScanJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "public"."User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "public"."User"("role");

-- CreateIndex
CREATE INDEX "Website_clientName_idx" ON "public"."Website"("clientName");

-- CreateIndex
CREATE INDEX "Website_technology_idx" ON "public"."Website"("technology");

-- CreateIndex
CREATE INDEX "Website_status_idx" ON "public"."Website"("status");

-- CreateIndex
CREATE INDEX "Website_nextScanAt_idx" ON "public"."Website"("nextScanAt");

-- CreateIndex
CREATE INDEX "Website_assignedDeveloperId_idx" ON "public"."Website"("assignedDeveloperId");

-- CreateIndex
CREATE UNIQUE INDEX "Website_url_key" ON "public"."Website"("url");

-- CreateIndex
CREATE INDEX "Scan_websiteId_createdAt_idx" ON "public"."Scan"("websiteId", "createdAt");

-- CreateIndex
CREATE INDEX "Scan_status_idx" ON "public"."Scan"("status");

-- CreateIndex
CREATE INDEX "CheckResult_scanId_idx" ON "public"."CheckResult"("scanId");

-- CreateIndex
CREATE INDEX "CheckResult_websiteId_key_idx" ON "public"."CheckResult"("websiteId", "key");

-- CreateIndex
CREATE INDEX "Issue_status_idx" ON "public"."Issue"("status");

-- CreateIndex
CREATE INDEX "Issue_severity_idx" ON "public"."Issue"("severity");

-- CreateIndex
CREATE INDEX "Issue_assignedDeveloperId_idx" ON "public"."Issue"("assignedDeveloperId");

-- CreateIndex
CREATE INDEX "Issue_websiteId_status_idx" ON "public"."Issue"("websiteId", "status");

-- CreateIndex
CREATE INDEX "Issue_detectedAt_idx" ON "public"."Issue"("detectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Issue_websiteId_fingerprint_key" ON "public"."Issue"("websiteId", "fingerprint");

-- CreateIndex
CREATE INDEX "IssueComment_issueId_createdAt_idx" ON "public"."IssueComment"("issueId", "createdAt");

-- CreateIndex
CREATE INDEX "IssueEvent_issueId_createdAt_idx" ON "public"."IssueEvent"("issueId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_type_createdAt_idx" ON "public"."Report"("type", "createdAt");

-- CreateIndex
CREATE INDEX "Report_websiteId_idx" ON "public"."Report"("websiteId");

-- CreateIndex
CREATE INDEX "Notification_read_createdAt_idx" ON "public"."Notification"("read", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_websiteId_idx" ON "public"."Notification"("websiteId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "public"."AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_idx" ON "public"."AuditLog"("userId");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "public"."AuditLog"("entity", "entityId");

-- CreateIndex
CREATE INDEX "ScanJob_websiteId_createdAt_idx" ON "public"."ScanJob"("websiteId", "createdAt");

-- AddForeignKey
ALTER TABLE "public"."Website" ADD CONSTRAINT "Website_assignedDeveloperId_fkey" FOREIGN KEY ("assignedDeveloperId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Scan" ADD CONSTRAINT "Scan_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Scan" ADD CONSTRAINT "Scan_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckResult" ADD CONSTRAINT "CheckResult_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "public"."Scan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckResult" ADD CONSTRAINT "CheckResult_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Issue" ADD CONSTRAINT "Issue_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Issue" ADD CONSTRAINT "Issue_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "public"."Scan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Issue" ADD CONSTRAINT "Issue_assignedDeveloperId_fkey" FOREIGN KEY ("assignedDeveloperId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."IssueComment" ADD CONSTRAINT "IssueComment_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "public"."Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."IssueComment" ADD CONSTRAINT "IssueComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."IssueEvent" ADD CONSTRAINT "IssueEvent_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "public"."Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."IssueEvent" ADD CONSTRAINT "IssueEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Report" ADD CONSTRAINT "Report_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Report" ADD CONSTRAINT "Report_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Notification" ADD CONSTRAINT "Notification_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Notification" ADD CONSTRAINT "Notification_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "public"."Issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ScanJob" ADD CONSTRAINT "ScanJob_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "public"."Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;
