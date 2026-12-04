-- CreateEnum
CREATE TYPE "BreakthroughType" AS ENUM ('FIRST_PR_OPENED', 'FIRST_PR_MERGED', 'FIRST_REVIEW_SUBMITTED', 'FIRST_MILESTONE_APPROVED', 'CLEAN_SWEEP_WEEK');

-- CreateEnum
CREATE TYPE "MeetingNoteStatus" AS ENUM ('UPCOMING', 'FINALIZED');

-- CreateEnum
CREATE TYPE "SelfBridgeSourceType" AS ENUM ('SELF_REPORT', 'SELF_TASK', 'SELF_GITHUB_ACTIVITY');

-- CreateEnum
CREATE TYPE "SelfBridgeTargetMode" AS ENUM ('COHORT_FEED', 'DAILY_LOG');

-- CreateEnum
CREATE TYPE "DigestRoleScope" AS ENUM ('MENTEE', 'MENTOR');

-- CreateEnum
CREATE TYPE "DigestDeliveryStatus" AS ENUM ('PREVIEWED', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "MeetingNote" ADD COLUMN     "actionItemsJson" JSONB,
ADD COLUMN     "agendaUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "agendaUpdatedById" TEXT,
ADD COLUMN     "briefSnapshot" JSONB,
ADD COLUMN     "status" "MeetingNoteStatus" NOT NULL DEFAULT 'FINALIZED';

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN     "emailOnWeeklyDigest" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "ReportLink" ADD COLUMN     "blockerId" TEXT,
ADD COLUMN     "githubActivityId" TEXT,
ADD COLUMN     "milestoneId" TEXT,
ADD COLUMN     "repositoryId" TEXT,
ADD COLUMN     "taskId" TEXT;

-- CreateTable
CREATE TABLE "CohortBreakthrough" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cohortId" TEXT,
    "menteeId" TEXT NOT NULL,
    "type" "BreakthroughType" NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "evidenceUrl" TEXT,
    "achievedAt" TIMESTAMP(3) NOT NULL,
    "publishedToCohort" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CohortBreakthrough_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfCohortBridge" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cohortId" TEXT,
    "sourceType" "SelfBridgeSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "targetMode" "SelfBridgeTargetMode" NOT NULL,
    "targetKey" TEXT NOT NULL,
    "targetReportId" TEXT,
    "discussionPostId" TEXT,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "externalUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfCohortBridge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyDigestDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleScope" "DigestRoleScope" NOT NULL,
    "weekStartKey" TEXT NOT NULL,
    "weekEndKey" TEXT NOT NULL,
    "status" "DigestDeliveryStatus" NOT NULL,
    "provider" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "renderedText" TEXT NOT NULL,
    "renderedHtml" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "errorMessage" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyDigestDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CohortBreakthrough_organizationId_cohortId_publishedToCohor_idx" ON "CohortBreakthrough"("organizationId", "cohortId", "publishedToCohort");

-- CreateIndex
CREATE INDEX "CohortBreakthrough_menteeId_achievedAt_idx" ON "CohortBreakthrough"("menteeId", "achievedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CohortBreakthrough_organizationId_menteeId_dedupeKey_key" ON "CohortBreakthrough"("organizationId", "menteeId", "dedupeKey");

-- CreateIndex
CREATE INDEX "SelfCohortBridge_organizationId_cohortId_createdAt_idx" ON "SelfCohortBridge"("organizationId", "cohortId", "createdAt");

-- CreateIndex
CREATE INDEX "SelfCohortBridge_userId_createdAt_idx" ON "SelfCohortBridge"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SelfCohortBridge_organizationId_userId_sourceType_sourceId__key" ON "SelfCohortBridge"("organizationId", "userId", "sourceType", "sourceId", "targetMode", "targetKey");

-- CreateIndex
CREATE INDEX "WeeklyDigestDelivery_userId_createdAt_idx" ON "WeeklyDigestDelivery"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyDigestDelivery_organizationId_userId_roleScope_weekSt_key" ON "WeeklyDigestDelivery"("organizationId", "userId", "roleScope", "weekStartKey");

-- CreateIndex
CREATE INDEX "ReportLink_taskId_idx" ON "ReportLink"("taskId");

-- CreateIndex
CREATE INDEX "ReportLink_blockerId_idx" ON "ReportLink"("blockerId");

-- CreateIndex
CREATE INDEX "ReportLink_milestoneId_idx" ON "ReportLink"("milestoneId");

-- CreateIndex
CREATE INDEX "ReportLink_githubActivityId_idx" ON "ReportLink"("githubActivityId");

-- CreateIndex
CREATE INDEX "ReportLink_repositoryId_idx" ON "ReportLink"("repositoryId");

-- AddForeignKey
ALTER TABLE "ReportLink" ADD CONSTRAINT "ReportLink_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportLink" ADD CONSTRAINT "ReportLink_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportLink" ADD CONSTRAINT "ReportLink_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "Blocker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportLink" ADD CONSTRAINT "ReportLink_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "LearningMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportLink" ADD CONSTRAINT "ReportLink_githubActivityId_fkey" FOREIGN KEY ("githubActivityId") REFERENCES "GitHubActivity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CohortBreakthrough" ADD CONSTRAINT "CohortBreakthrough_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CohortBreakthrough" ADD CONSTRAINT "CohortBreakthrough_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "Cohort"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CohortBreakthrough" ADD CONSTRAINT "CohortBreakthrough_menteeId_fkey" FOREIGN KEY ("menteeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfCohortBridge" ADD CONSTRAINT "SelfCohortBridge_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfCohortBridge" ADD CONSTRAINT "SelfCohortBridge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfCohortBridge" ADD CONSTRAINT "SelfCohortBridge_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "Cohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDigestDelivery" ADD CONSTRAINT "WeeklyDigestDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyDigestDelivery" ADD CONSTRAINT "WeeklyDigestDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

