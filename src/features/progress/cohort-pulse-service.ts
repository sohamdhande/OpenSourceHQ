import prisma from "@/lib/db";
import { getAccessibleActiveCohortIds, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import { buildPrJourneys } from "./pr-lifecycle-service";
import type {
  CohortPulseResponse,
  HealthFlag,
  HealthFlagCode,
  MenteePulseRow,
  MentorSlaSummary,
} from "./types";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
  }
  return Math.round(sorted[mid] * 10) / 10;
}

export function evaluateMenteeHealthFlags(input: {
  lastActiveTouchpoint: Date | null;
  stalePrCount: number;
  oldestUnansweredBlockerHours: number | null;
  revisionLoopCount: number;
  mergedPrsLast14d: number;
  submittedReports7d: number;
  now?: Date;
}): HealthFlag[] {
  const now = input.now ?? new Date();
  const flags: HealthFlag[] = [];

  const daysSinceTouchpoint = input.lastActiveTouchpoint
    ? Math.floor((now.getTime() - input.lastActiveTouchpoint.getTime()) / (24 * 60 * 60 * 1000))
    : 999;

  if (daysSinceTouchpoint >= 4) {
    flags.push({
      code: "SILENT_4D",
      label: "Silent 4d+",
      severity: "warning",
      reason: input.lastActiveTouchpoint
        ? `No report, task submission, or GitHub event in ${daysSinceTouchpoint} days`
        : "No recorded report, task submission, or GitHub event yet",
      targetTab: "reports",
      filterKey: "SILENT_4D",
    });
  }

  if (input.stalePrCount > 0) {
    flags.push({
      code: "STALE_PR",
      label: "Stale PR",
      severity: "warning",
      reason: `${input.stalePrCount} open pull request${input.stalePrCount === 1 ? "" : "s"} waiting >5 days`,
      targetTab: "github",
      filterKey: "STALE_PR",
    });
  }

  if (
    input.oldestUnansweredBlockerHours !== null &&
    input.oldestUnansweredBlockerHours >= 24
  ) {
    flags.push({
      code: "BLOCKER_WAITING_24H",
      label: "Blocker Waiting 24h+",
      severity: "critical",
      reason: `Unanswered blocker waiting ${input.oldestUnansweredBlockerHours}h for mentor response`,
      targetTab: "blockers",
      filterKey: "BLOCKER_WAITING_24H",
    });
  }

  if (input.revisionLoopCount > 0) {
    flags.push({
      code: "REVISION_LOOP",
      label: "Revision Loop",
      severity: "warning",
      reason: "2+ changes requested across recent reports or tasks",
      targetTab: "tasks",
      filterKey: "REVISION_LOOP",
    });
  }

  if (
    flags.length === 0 &&
    (input.mergedPrsLast14d > 0 || input.submittedReports7d >= 3)
  ) {
    flags.push({
      code: "SHIPPING_STEADILY",
      label: "Shipping Steadily",
      severity: "positive",
      reason: `${input.submittedReports7d} logs in 7d · ${input.mergedPrsLast14d} PRs merged recently`,
      targetTab: "overview",
      filterKey: "SHIPPING_STEADILY",
    });
  }

  return flags;
}

export async function getCohortPulseMatrix(
  user: SessionUser,
  organizationId: string,
  requestedCohortId?: string | null
): Promise<CohortPulseResponse> {
  const access = await getActiveOrgAccess(user, organizationId);
  if (
    !access.allowed ||
    (!access.isSuperAdmin && access.role !== "MENTOR" && access.role !== "ORG_ADMIN")
  ) {
    throw new Error("Only mentors and organization admins can access Cohort Pulse Matrix.");
  }

  const accessibleCohortIds = await getAccessibleActiveCohortIds(user, organizationId);
  if (requestedCohortId && !accessibleCohortIds.includes(requestedCohortId)) {
    throw new Error("Unauthorized to view this cohort.");
  }

  const targetCohortIds = requestedCohortId ? [requestedCohortId] : accessibleCohortIds;
  const cohorts = await prisma.cohort.findMany({
    where: { organizationId, id: { in: accessibleCohortIds }, status: "ACTIVE" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  if (targetCohortIds.length === 0) {
    return {
      organizationId,
      cohorts,
      rows: [],
      sla: {
        pendingReportsCount: 0,
        oldestPendingReportHours: null,
        oldestPendingReport: null,
        taskSubmissionsWaitingCount: 0,
        oldestTaskSubmissionWaitHours: null,
        medianBlockerFirstResponseHours: null,
      },
      flagCounts: {
        SILENT_4D: 0,
        STALE_PR: 0,
        BLOCKER_WAITING_24H: 0,
        REVISION_LOOP: 0,
        SHIPPING_STEADILY: 0,
      },
    };
  }

  const enrollments = await prisma.cohortEnrollment.findMany({
    where: {
      cohortId: { in: targetCohortIds },
      status: "ACTIVE",
      cohort: { organizationId, status: "ACTIVE" },
      mentee: { memberships: { some: { organizationId, role: "MENTEE", status: "ACTIVE" } } },
    },
    include: {
      cohort: { select: { id: true, name: true } },
      mentee: {
        select: {
          id: true,
          name: true,
          imageUrl: true,
          githubAccounts: {
            where: { connectionStatus: "CONNECTED" },
            select: { id: true, username: true },
            take: 1,
          },
        },
      },
    },
    orderBy: [{ cohort: { name: "asc" } }, { mentee: { name: "asc" } }],
  });

  const menteeIds = [...new Set(enrollments.map((e) => e.menteeId))];
  if (menteeIds.length === 0) {
    return {
      organizationId,
      cohorts,
      rows: [],
      sla: {
        pendingReportsCount: 0,
        oldestPendingReportHours: null,
        oldestPendingReport: null,
        taskSubmissionsWaitingCount: 0,
        oldestTaskSubmissionWaitHours: null,
        medianBlockerFirstResponseHours: null,
      },
      flagCounts: {
        SILENT_4D: 0,
        STALE_PR: 0,
        BLOCKER_WAITING_24H: 0,
        REVISION_LOOP: 0,
        SHIPPING_STEADILY: 0,
      },
    };
  }

  const now = new Date();
  const todayKey = getDateKeyInTimeZone(now, APP_TIMEZONE);
  const last7Keys = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${todayKey}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() - (6 - i));
    return d.toISOString().slice(0, 10);
  });
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [reports, assignments, blockers, activities, milestones, learningPaths] = await Promise.all([
    prisma.dailyReport.findMany({
      where: {
        organizationId,
        menteeId: { in: menteeIds },
        cohortId: { in: targetCohortIds },
        isSelfTracked: false,
        status: { not: "DRAFT" },
      },
      select: {
        id: true,
        menteeId: true,
        cohortId: true,
        reportDate: true,
        status: true,
        submittedAt: true,
        createdAt: true,
        reviews: { select: { status: true } },
      },
      orderBy: { reportDate: "desc" },
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId: { in: menteeIds },
        status: { not: "CANCELLED" },
        task: {
          organizationId,
          isSelfTracked: false,
          archivedAt: null,
          OR: [{ cohortId: null }, { cohortId: { in: targetCohortIds } }],
        },
      },
      include: {
        task: {
          select: { id: true, title: true, cohortId: true, dueAt: true, externalIssueUrl: true, repositoryId: true },
        },
        submissions: { orderBy: { submittedAt: "desc" }, select: { submittedAt: true, evidenceUrl: true } },
        reviews: { select: { decision: true } },
      },
    }),
    prisma.blocker.findMany({
      where: {
        organizationId,
        menteeId: { in: menteeIds },
        isSelfTracked: false,
        OR: [{ cohortId: null }, { cohortId: { in: targetCohortIds } }],
      },
      select: {
        id: true,
        menteeId: true,
        cohortId: true,
        status: true,
        createdAt: true,
        firstRespondedAt: true,
      },
    }),
    prisma.gitHubActivity.findMany({
      where: {
        organizationId,
        isFixture: false,
        githubAccount: { userId: { in: menteeIds } },
      },
      include: {
        repository: { select: { id: true, fullName: true } },
        githubAccount: { select: { userId: true } },
      },
      orderBy: { occurredAt: "desc" },
      take: 2500,
    }),
    prisma.menteeMilestone.findMany({
      where: {
        menteeId: { in: menteeIds },
        milestone: { learningPath: { organizationId } },
      },
      include: {
        milestone: {
          select: { id: true, title: true, learningPath: { select: { cohortId: true } } },
        },
      },
    }),
    prisma.learningPath.findMany({
      where: {
        organizationId,
        OR: [{ cohortId: null }, { cohortId: { in: targetCohortIds } }],
      },
      select: { cohortId: true, _count: { select: { milestones: true } } },
    }),
  ]);

  function groupByKey<T>(items: T[], getKey: (item: T) => string | null | undefined): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const key = getKey(item);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    }
    return map;
  }

  const reportsByMentee = groupByKey(reports, (r) => r.menteeId);
  const assignmentsByMentee = groupByKey(assignments, (a) => a.menteeId);
  const milestonesByMentee = groupByKey(milestones, (m) => m.menteeId);
  const blockersByMentee = groupByKey(blockers, (b) => b.menteeId);
  const activitiesByMentee = groupByKey(activities, (a) => a.githubAccount?.userId);

  const rows: MenteePulseRow[] = [];
  const flagCounts: Record<HealthFlagCode, number> = {
    SILENT_4D: 0,
    STALE_PR: 0,
    BLOCKER_WAITING_24H: 0,
    REVISION_LOOP: 0,
    SHIPPING_STEADILY: 0,
  };

  for (const enr of enrollments) {
    const menteeId = enr.menteeId;
    const menteeReports = (reportsByMentee.get(menteeId) ?? []).filter(
      (r) => r.cohortId === enr.cohortId
    );
    const reportByDate = new Map(
      menteeReports.map((r) => [r.reportDate.toISOString().slice(0, 10), r.status])
    );
    const days = last7Keys.map((dateKey) => ({
      dateKey,
      submitted: reportByDate.has(dateKey),
      status: reportByDate.get(dateKey) ?? null,
    }));
    const submittedCount7d = days.filter((d) => d.submitted).length;

    const menteeAssignments = (assignmentsByMentee.get(menteeId) ?? []).filter(
      (a) => a.task.cohortId === null || a.task.cohortId === enr.cohortId
    );
    const completedTasks = menteeAssignments.filter((a) => a.status === "COMPLETED").length;
    const overdueTasks = menteeAssignments.filter(
      (a) =>
        a.task.dueAt &&
        a.task.dueAt < now &&
        !["COMPLETED", "SUBMITTED", "RESUBMITTED", "UNDER_REVIEW"].includes(a.status)
    ).length;

    const menteeMilestones = (milestonesByMentee.get(menteeId) ?? []).filter(
      (m) =>
        m.milestone.learningPath.cohortId === null ||
        m.milestone.learningPath.cohortId === enr.cohortId
    );
    const approvedMilestones = menteeMilestones.filter((m) => m.status === "APPROVED").length;
    const totalMilestonesForCohort = learningPaths
      .filter((lp) => lp.cohortId === null || lp.cohortId === enr.cohortId)
      .reduce((sum, lp) => sum + lp._count.milestones, 0);

    const menteeBlockers = (blockersByMentee.get(menteeId) ?? []).filter(
      (b) => b.cohortId === null || b.cohortId === enr.cohortId
    );
    const activeBlockers = menteeBlockers.filter((b) => b.status !== "RESOLVED");
    const unansweredBlockers = activeBlockers.filter((b) => b.firstRespondedAt === null);
    const oldestUnansweredHours =
      unansweredBlockers.length > 0
        ? Math.max(
            ...unansweredBlockers.map((b) =>
              Math.max(0, Math.round((now.getTime() - b.createdAt.getTime()) / (60 * 60 * 1000)))
            )
          )
        : null;

    const menteeActivities = activitiesByMentee.get(menteeId) ?? [];
    const journeys = buildPrJourneys({
      activities: menteeActivities,
      assignments: menteeAssignments,
      milestones: menteeMilestones,
      now,
    });
    const openPrs = journeys.filter((j) => j.state === "OPENED" || j.state === "UNDER_REVIEW").length;
    const mergedPrs = journeys.filter((j) => j.state === "MERGED").length;
    const staleOver5d = journeys.filter((j) => j.isStale).length;
    const mergedPrsLast14d = journeys.filter(
      (j) =>
        j.state === "MERGED" &&
        j.closedOrMergedAt &&
        new Date(j.closedOrMergedAt) >= fourteenDaysAgo
    ).length;

    const revisionCount =
      menteeReports.reduce(
        (acc, r) => acc + r.reviews.filter((rev) => rev.status === "CHANGES_REQUESTED").length,
        0
      ) +
      menteeAssignments.reduce(
        (acc, a) => acc + a.reviews.filter((rev) => rev.decision === "CHANGES_REQUESTED").length,
        0
      );

    const touchpointDates: Date[] = [];
    if (menteeReports[0]) {
      touchpointDates.push(menteeReports[0].submittedAt ?? menteeReports[0].createdAt);
    }
    if (menteeActivities[0]) {
      touchpointDates.push(menteeActivities[0].occurredAt);
    }
    for (const a of menteeAssignments) {
      if (a.submissions[0]) touchpointDates.push(a.submissions[0].submittedAt);
    }
    const lastActiveTouchpoint =
      touchpointDates.length > 0
        ? new Date(Math.max(...touchpointDates.map((d) => d.getTime())))
        : null;

    const healthFlags = evaluateMenteeHealthFlags({
      lastActiveTouchpoint,
      stalePrCount: staleOver5d,
      oldestUnansweredBlockerHours: oldestUnansweredHours,
      revisionLoopCount: revisionCount >= 2 ? revisionCount : 0,
      mergedPrsLast14d,
      submittedReports7d: submittedCount7d,
      now,
    });

    for (const flag of healthFlags) {
      flagCounts[flag.code] += 1;
    }

    rows.push({
      menteeId,
      name: enr.mentee.name,
      imageUrl: enr.mentee.imageUrl,
      cohortId: enr.cohort.id,
      cohortName: enr.cohort.name,
      githubUsername: enr.mentee.githubAccounts[0]?.username ?? null,
      reportRhythm: { days, submittedCount7d },
      prPipeline: { open: openPrs, merged: mergedPrs, staleOver5d },
      taskVelocity: {
        completed: completedTasks,
        assigned: menteeAssignments.length,
        overdue: overdueTasks,
      },
      learningProgress: {
        approved: approvedMilestones,
        total: totalMilestonesForCohort,
      },
      blockerLoad: {
        activeCount: activeBlockers.length,
        unansweredCount: unansweredBlockers.length,
        oldestUnansweredHours,
      },
      lastActiveTouchpoint: lastActiveTouchpoint ? lastActiveTouchpoint.toISOString() : null,
      healthFlags,
    });
  }

  // Mentor Review SLA wait times across target cohorts
  const pendingReports = reports.filter((r) =>
    ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW"].includes(r.status)
  );
  let oldestPendingReport: MentorSlaSummary["oldestPendingReport"] = null;
  let oldestPendingReportHours: number | null = null;
  if (pendingReports.length > 0) {
    const oldest = [...pendingReports].sort(
      (a, b) =>
        (a.submittedAt ?? a.createdAt).getTime() - (b.submittedAt ?? b.createdAt).getTime()
    )[0];
    const submittedTs = (oldest.submittedAt ?? oldest.createdAt).getTime();
    oldestPendingReportHours = Math.max(0, Math.round((now.getTime() - submittedTs) / (60 * 60 * 1000)));
    const owner = enrollments.find((e) => e.menteeId === oldest.menteeId)?.mentee;
    oldestPendingReport = {
      id: oldest.id,
      menteeId: oldest.menteeId,
      menteeName: owner?.name || "Mentee",
      reportDate: oldest.reportDate.toISOString().slice(0, 10),
    };
  }

  const waitingTasks = assignments.filter((a) =>
    ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW"].includes(a.status)
  );
  const taskWaitHours = waitingTasks
    .map((a) => {
      const subTs = a.submissions[0]?.submittedAt ?? a.assignedAt;
      return Math.max(0, Math.round((now.getTime() - subTs.getTime()) / (60 * 60 * 1000)));
    })
    .filter((h) => Number.isFinite(h));

  const blockerResponseHours = blockers
    .filter((b) => b.firstRespondedAt !== null)
    .map((b) =>
      Math.max(
        0,
        ((b.firstRespondedAt as Date).getTime() - b.createdAt.getTime()) / (60 * 60 * 1000)
      )
    );

  return {
    organizationId,
    cohorts,
    rows,
    sla: {
      pendingReportsCount: pendingReports.length,
      oldestPendingReportHours,
      oldestPendingReport,
      taskSubmissionsWaitingCount: waitingTasks.length,
      oldestTaskSubmissionWaitHours:
        taskWaitHours.length > 0 ? Math.max(...taskWaitHours) : null,
      medianBlockerFirstResponseHours: median(blockerResponseHours),
    },
    flagCounts,
  };
}

