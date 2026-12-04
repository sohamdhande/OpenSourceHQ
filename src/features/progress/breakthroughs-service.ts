import prisma from "@/lib/db";
import {
  canViewMenteeProgress,
  getAccessibleActiveCohortIds,
  getActiveOrgAccess,
} from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { BreakthroughType } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import type { BreakthroughDto } from "./types";

function getMondayKey(dateKey: string): string {
  const dt = new Date(`${dateKey}T00:00:00.000Z`);
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

/**
 * Deterministically evaluates verifiable open-source milestones from DB state
 * and upserts `CohortBreakthrough` records idempotently for `menteeId`.
 */
export async function syncBreakthroughsForMentee(
  organizationId: string,
  menteeId: string
): Promise<void> {
  const [enrollment, activities, approvedMilestone, reports, assignments] = await Promise.all([
    prisma.cohortEnrollment.findFirst({
      where: { menteeId, status: "ACTIVE", cohort: { organizationId, status: "ACTIVE" } },
      select: { cohortId: true },
      orderBy: { enrolledAt: "asc" },
    }),
    prisma.gitHubActivity.findMany({
      where: {
        organizationId,
        isFixture: false,
        githubAccount: { userId: menteeId },
        activityType: {
          in: ["PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED", "REVIEW_SUBMITTED"],
        },
      },
      include: { repository: { select: { fullName: true } } },
      orderBy: { occurredAt: "asc" },
      take: 200,
    }),
    prisma.menteeMilestone.findFirst({
      where: {
        menteeId,
        status: "APPROVED",
        milestone: { learningPath: { organizationId } },
      },
      include: { milestone: { select: { title: true } } },
      orderBy: { reviewedAt: "asc" },
    }),
    prisma.dailyReport.findMany({
      where: {
        organizationId,
        menteeId,
        isSelfTracked: false,
        status: { in: ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED", "REVIEWED"] },
      },
      select: { reportDate: true },
      orderBy: { reportDate: "asc" },
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId,
        status: "COMPLETED",
        completedAt: { not: null },
        task: { organizationId, isSelfTracked: false, archivedAt: null },
      },
      select: { completedAt: true },
      orderBy: { completedAt: "asc" },
    }),
  ]);

  const cohortId = enrollment?.cohortId ?? null;
  const candidates: Array<{
    type: BreakthroughType;
    dedupeKey: string;
    title: string;
    summary: string;
    evidenceUrl: string | null;
    achievedAt: Date;
  }> = [];

  const firstPrOpened = activities.find((a) => a.activityType === "PULL_REQUEST_OPENED");
  if (firstPrOpened) {
    candidates.push({
      type: BreakthroughType.FIRST_PR_OPENED,
      dedupeKey: "FIRST_PR_OPENED",
      title: "First Pull Request Opened",
      summary: `Opened ${firstPrOpened.title}${firstPrOpened.repository ? ` in ${firstPrOpened.repository.fullName}` : ""}.`,
      evidenceUrl: firstPrOpened.url,
      achievedAt: firstPrOpened.occurredAt,
    });
  }

  const firstPrMerged = activities.find((a) => a.activityType === "PULL_REQUEST_MERGED");
  if (firstPrMerged) {
    candidates.push({
      type: BreakthroughType.FIRST_PR_MERGED,
      dedupeKey: "FIRST_PR_MERGED",
      title: "First Upstream PR Merged",
      summary: `Landed ${firstPrMerged.title}${firstPrMerged.repository ? ` in ${firstPrMerged.repository.fullName}` : ""}.`,
      evidenceUrl: firstPrMerged.url,
      achievedAt: firstPrMerged.occurredAt,
    });
  }

  const firstReview = activities.find((a) => a.activityType === "REVIEW_SUBMITTED");
  if (firstReview) {
    candidates.push({
      type: BreakthroughType.FIRST_REVIEW_SUBMITTED,
      dedupeKey: "FIRST_REVIEW_SUBMITTED",
      title: "First Code Review Submitted",
      summary: `Reviewed peer work: ${firstReview.title}.`,
      evidenceUrl: firstReview.url,
      achievedAt: firstReview.occurredAt,
    });
  }

  if (approvedMilestone) {
    candidates.push({
      type: BreakthroughType.FIRST_MILESTONE_APPROVED,
      dedupeKey: "FIRST_MILESTONE_APPROVED",
      title: "First Learning Milestone Approved",
      summary: `Completed and verified "${approvedMilestone.milestone.title}".`,
      evidenceUrl: approvedMilestone.evidenceUrl,
      achievedAt: approvedMilestone.reviewedAt ?? approvedMilestone.updatedAt,
    });
  }

  // Clean Sweep Week: >= 5 daily logs in the same Monday-Sunday week + >= 1 completed task in that week
  const reportsByWeek = new Map<string, Set<string>>();
  for (const r of reports) {
    const dayKey = r.reportDate.toISOString().slice(0, 10);
    const weekKey = getMondayKey(dayKey);
    const set = reportsByWeek.get(weekKey) ?? new Set<string>();
    set.add(dayKey);
    reportsByWeek.set(weekKey, set);
  }
  const tasksByWeek = new Map<string, Date>();
  for (const t of assignments) {
    if (!t.completedAt) continue;
    const dayKey = getDateKeyInTimeZone(t.completedAt, APP_TIMEZONE);
    const weekKey = getMondayKey(dayKey);
    if (!tasksByWeek.has(weekKey)) tasksByWeek.set(weekKey, t.completedAt);
  }
  for (const [weekKey, days] of reportsByWeek.entries()) {
    const taskDoneAt = tasksByWeek.get(weekKey);
    if (days.size >= 5 && taskDoneAt) {
      candidates.push({
        type: BreakthroughType.CLEAN_SWEEP_WEEK,
        dedupeKey: `CLEAN_SWEEP_WEEK:${weekKey}`,
        title: `Clean Sweep Week (${weekKey})`,
        summary: `Logged ${days.size} daily reports and closed assigned task work in the week of ${weekKey}.`,
        evidenceUrl: null,
        achievedAt: taskDoneAt,
      });
      break;
    }
  }

  if (candidates.length === 0) return;
  const existing = await prisma.cohortBreakthrough.findMany({
    where: {
      organizationId,
      menteeId,
      dedupeKey: { in: candidates.map((c) => c.dedupeKey) },
    },
    select: { dedupeKey: true },
  });
  const existingKeys = new Set(existing.map((e) => e.dedupeKey));
  const missing = candidates.filter((c) => !existingKeys.has(c.dedupeKey));
  if (missing.length === 0) return;

  await prisma.cohortBreakthrough.createMany({
    data: missing.map((item) => ({
      organizationId,
      cohortId,
      menteeId,
      type: item.type,
      dedupeKey: item.dedupeKey,
      title: item.title,
      summary: item.summary,
      evidenceUrl: item.evidenceUrl,
      achievedAt: item.achievedAt,
      publishedToCohort: false,
    })),
    skipDuplicates: true,
  });
}

export async function listBreakthroughs(
  viewer: SessionUser,
  params: {
    organizationId: string;
    menteeId?: string | null;
    cohortId?: string | null;
    onlyPublished?: boolean;
  }
): Promise<BreakthroughDto[]> {
  const access = await getActiveOrgAccess(viewer, params.organizationId);
  if (!access.allowed || access.role === "OBSERVER") {
    throw new Error("Unauthorized to access breakthroughs.");
  }

  if (params.menteeId) {
    const allowed = await canViewMenteeProgress(viewer, params.menteeId, params.organizationId);
    if (!allowed) {
      throw new Error("Unauthorized to view breakthroughs for this mentee.");
    }
    await syncBreakthroughsForMentee(params.organizationId, params.menteeId);
  }

  const accessibleCohortIds = await getAccessibleActiveCohortIds(viewer, params.organizationId);
  if (params.cohortId && !accessibleCohortIds.includes(params.cohortId)) {
    throw new Error("Unauthorized to view breakthroughs for this cohort.");
  }

  const where: Record<string, unknown> = {
    organizationId: params.organizationId,
  };

  if (params.menteeId) {
    where.menteeId = params.menteeId;
  } else {
    // Cohort feed or overview mode
    where.cohortId = params.cohortId
      ? params.cohortId
      : { in: accessibleCohortIds.length ? accessibleCohortIds : ["__none__"] };
    if (params.onlyPublished || access.role === "MENTEE") {
      where.publishedToCohort = true;
    }
  }

  const rows = await prisma.cohortBreakthrough.findMany({
    where,
    include: {
      cohort: { select: { id: true, name: true } },
      mentee: { select: { id: true, name: true, imageUrl: true } },
    },
    orderBy: [{ achievedAt: "desc" }, { createdAt: "desc" }],
    take: 50,
  });

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    summary: row.summary,
    evidenceUrl: row.evidenceUrl,
    achievedAt: row.achievedAt.toISOString(),
    publishedToCohort: row.publishedToCohort,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    cohortId: row.cohort?.id ?? null,
    cohortName: row.cohort?.name ?? null,
    mentee: {
      id: row.mentee.id,
      name: row.mentee.name,
      imageUrl: row.mentee.imageUrl,
    },
  }));
}

export async function toggleBreakthroughPublish(
  user: SessionUser,
  params: { organizationId: string; breakthroughId: string; publishedToCohort: boolean }
): Promise<BreakthroughDto> {
  const access = await getActiveOrgAccess(user, params.organizationId);
  if (!access.allowed || access.role === "OBSERVER") {
    throw new Error("Unauthorized.");
  }

  const existing = await prisma.cohortBreakthrough.findUnique({
    where: { id: params.breakthroughId },
    include: {
      cohort: { select: { id: true, name: true } },
      mentee: { select: { id: true, name: true, imageUrl: true } },
    },
  });
  if (!existing || existing.organizationId !== params.organizationId) {
    throw new Error("Breakthrough not found in this organization.");
  }

  const isOwner = existing.menteeId === user.id;
  const isAdmin = access.isSuperAdmin || access.role === "ORG_ADMIN";
  if (!isOwner && !isAdmin) {
    throw new Error("Only the owning mentee or an organization admin can change community visibility.");
  }

  const updated = await prisma.cohortBreakthrough.update({
    where: { id: existing.id },
    data: {
      publishedToCohort: params.publishedToCohort,
      publishedAt: params.publishedToCohort ? new Date() : null,
    },
    include: {
      cohort: { select: { id: true, name: true } },
      mentee: { select: { id: true, name: true, imageUrl: true } },
    },
  });

  await logAudit({
    organizationId: params.organizationId,
    actorId: user.id,
    action: params.publishedToCohort
      ? "BREAKTHROUGH_PUBLISHED_TO_COHORT"
      : "BREAKTHROUGH_UNPUBLISHED",
    targetType: "CohortBreakthrough",
    targetId: updated.id,
    metadata: { menteeId: updated.menteeId, type: updated.type },
  });

  return {
    id: updated.id,
    type: updated.type,
    title: updated.title,
    summary: updated.summary,
    evidenceUrl: updated.evidenceUrl,
    achievedAt: updated.achievedAt.toISOString(),
    publishedToCohort: updated.publishedToCohort,
    publishedAt: updated.publishedAt ? updated.publishedAt.toISOString() : null,
    cohortId: updated.cohort?.id ?? null,
    cohortName: updated.cohort?.name ?? null,
    mentee: {
      id: updated.mentee.id,
      name: updated.mentee.name,
      imageUrl: updated.mentee.imageUrl,
    },
  };
}

