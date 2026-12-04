import prisma from "@/lib/db";
import {
  canAccessActiveCohort,
  canViewMenteeProgress,
  getAccessibleActiveCohortIds,
  getActiveOrgAccess,
} from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import type {
  CohortMedianWeekPoint,
  CompetencyMapResponse,
  SkillCompetencyGroup,
  TrajectoryResponse,
  TrajectoryWeekPoint,
} from "./types";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Math.round(sorted[lo] * 10) / 10;
  const val = sorted[lo] * (1 - (idx - lo)) + sorted[hi] * (idx - lo);
  return Math.round(val * 10) / 10;
}

function getWeekMonday(date: Date): Date {
  const key = getDateKeyInTimeZone(date, APP_TIMEZONE);
  const dt = new Date(`${key}T00:00:00.000Z`);
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt;
}

function buildWeekBuckets(startDate: Date, endDate: Date, maxWeeks = 12) {
  const start = getWeekMonday(startDate);
  const end = getWeekMonday(endDate);
  const buckets: Array<{ weekIndex: number; weekStartKey: string; weekEndKey: string; weekLabel: string }> = [];

  const cursor = new Date(start);
  let idx = 1;
  while (cursor <= end) {
    const weekStartKey = cursor.toISOString().slice(0, 10);
    const weekEnd = new Date(cursor);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
    const weekEndKey = weekEnd.toISOString().slice(0, 10);
    buckets.push({
      weekIndex: idx,
      weekStartKey,
      weekEndKey,
      weekLabel: `W${idx}`,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 7);
    idx += 1;
  }

  // Ensure at least 4 weeks of buckets so chart always has a clear multi-week horizon
  while (buckets.length < 4) {
    const prevStart = new Date(`${buckets[0]?.weekStartKey || getWeekMonday(new Date()).toISOString().slice(0, 10)}T00:00:00.000Z`);
    if (buckets.length > 0) {
      const last = buckets[buckets.length - 1];
      const nextStart = new Date(`${last.weekStartKey}T00:00:00.000Z`);
      nextStart.setUTCDate(nextStart.getUTCDate() + 7);
      const nextEnd = new Date(nextStart);
      nextEnd.setUTCDate(nextEnd.getUTCDate() + 6);
      buckets.push({
        weekIndex: buckets.length + 1,
        weekStartKey: nextStart.toISOString().slice(0, 10),
        weekEndKey: nextEnd.toISOString().slice(0, 10),
        weekLabel: `W${buckets.length + 1}`,
      });
    } else {
      const nextEnd = new Date(prevStart);
      nextEnd.setUTCDate(nextEnd.getUTCDate() + 6);
      buckets.push({
        weekIndex: 1,
        weekStartKey: prevStart.toISOString().slice(0, 10),
        weekEndKey: nextEnd.toISOString().slice(0, 10),
        weekLabel: "W1",
      });
    }
  }

  // Keep the most recent maxWeeks so active cohorts longer than 12 weeks still show current activity
  return buckets.slice(-maxWeeks);
}

export async function getCohortTrajectory(
  viewer: SessionUser,
  params: {
    organizationId: string;
    scope: "mentee" | "cohort";
    menteeId?: string | null;
    cohortId?: string | null;
  }
): Promise<TrajectoryResponse> {
  const access = await getActiveOrgAccess(viewer, params.organizationId);
  if (!access.allowed || access.role === "OBSERVER") {
    throw new Error("Unauthorized to access trajectory metrics.");
  }

  const accessibleCohortIds = await getAccessibleActiveCohortIds(viewer, params.organizationId);

  if (params.scope === "cohort") {
    if (access.role === "MENTEE") {
      throw new Error("Cohort-wide breakdown is restricted to mentors and administrators.");
    }
    const targetCohortId = params.cohortId ?? accessibleCohortIds[0] ?? null;
    if (!targetCohortId || !(await canAccessActiveCohort(viewer, params.organizationId, targetCohortId))) {
      return {
        organizationId: params.organizationId,
        scope: "cohort",
        cohortId: null,
        cohortName: null,
        weeks: [],
        medianBand: null,
        activePeerCount: 0,
      };
    }

    const cohort = await prisma.cohort.findUnique({
      where: { id: targetCohortId },
      include: {
        enrollments: {
          where: { status: "ACTIVE" },
          select: { menteeId: true },
        },
      },
    });
    if (!cohort) throw new Error("Cohort not found.");

    const peerIds = cohort.enrollments.map((e) => e.menteeId);
    const now = new Date();
    const horizonEnd = cohort.endDate < now ? cohort.endDate : now;
    const buckets = buildWeekBuckets(cohort.startDate, horizonEnd);
    const bucketIndexByStart = new Map(buckets.map((b, i) => [b.weekStartKey, i]));

    const points: TrajectoryWeekPoint[] = buckets.map((b) => ({
      ...b,
      logsSubmitted: 0,
      tasksClosed: 0,
      prsOpened: 0,
      prsMerged: 0,
      blockersResolved: 0,
      milestonesApproved: 0,
      totalOutput: 0,
    }));

    if (peerIds.length > 0) {
      const [reports, tasks, activities, blockers, milestones] = await Promise.all([
        prisma.dailyReport.findMany({
          where: {
            organizationId: params.organizationId,
            cohortId: cohort.id,
            menteeId: { in: peerIds },
            isSelfTracked: false,
            status: { not: "DRAFT" },
          },
          select: { reportDate: true },
        }),
        prisma.taskAssignment.findMany({
          where: {
            menteeId: { in: peerIds },
            status: "COMPLETED",
            completedAt: { not: null },
            task: { organizationId: params.organizationId, isSelfTracked: false, cohortId: cohort.id },
          },
          select: { completedAt: true },
        }),
        prisma.gitHubActivity.findMany({
          where: {
            organizationId: params.organizationId,
            isFixture: false,
            githubAccount: { userId: { in: peerIds } },
            activityType: { in: ["PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED"] },
          },
          select: { activityType: true, occurredAt: true },
        }),
        prisma.blocker.findMany({
          where: {
            organizationId: params.organizationId,
            cohortId: cohort.id,
            menteeId: { in: peerIds },
            isSelfTracked: false,
            status: "RESOLVED",
            resolvedAt: { not: null },
          },
          select: { resolvedAt: true },
        }),
        prisma.menteeMilestone.findMany({
          where: {
            menteeId: { in: peerIds },
            status: "APPROVED",
            reviewedAt: { not: null },
            milestone: { learningPath: { organizationId: params.organizationId } },
          },
          select: { reviewedAt: true },
        }),
      ]);

      const bump = (date: Date, field: keyof Omit<TrajectoryWeekPoint, "weekIndex" | "weekLabel" | "weekStartKey" | "weekEndKey" | "totalOutput">) => {
        const weekKey = getWeekMonday(date).toISOString().slice(0, 10);
        const idx = bucketIndexByStart.get(weekKey);
        if (idx !== undefined) {
          points[idx][field] += 1;
          points[idx].totalOutput += 1;
        }
      };

      for (const r of reports) bump(r.reportDate, "logsSubmitted");
      for (const t of tasks) if (t.completedAt) bump(t.completedAt, "tasksClosed");
      for (const a of activities) {
        bump(a.occurredAt, a.activityType === "PULL_REQUEST_MERGED" ? "prsMerged" : "prsOpened");
      }
      for (const b of blockers) if (b.resolvedAt) bump(b.resolvedAt, "blockersResolved");
      for (const m of milestones) if (m.reviewedAt) bump(m.reviewedAt, "milestonesApproved");
    }

    return {
      organizationId: params.organizationId,
      scope: "cohort",
      cohortId: cohort.id,
      cohortName: cohort.name,
      weeks: points,
      medianBand: null,
      activePeerCount: peerIds.length,
    };
  }

  // Mentee scope (with privacy-safe aggregate cohort median band)
  const targetMenteeId = params.menteeId ?? viewer.id;
  const allowed = await canViewMenteeProgress(viewer, targetMenteeId, params.organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to view trajectory for this mentee.");
  }

  const enrollment = await prisma.cohortEnrollment.findFirst({
    where: {
      menteeId: targetMenteeId,
      status: "ACTIVE",
      cohort: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        ...(params.cohortId ? { id: params.cohortId } : {}),
      },
    },
    include: {
      cohort: {
        include: {
          enrollments: {
            where: { status: "ACTIVE" },
            select: { menteeId: true },
          },
        },
      },
    },
    orderBy: { enrolledAt: "asc" },
  });

  if (!enrollment) {
    const now = new Date();
    const isSelfStaff = targetMenteeId === viewer.id && access.role !== "MENTEE";
    const windowStart = new Date(now.getTime() - (isSelfStaff ? 77 : 21) * 24 * 60 * 60 * 1000);
    const buckets = buildWeekBuckets(windowStart, now);
    const bucketIndexByStart = new Map(buckets.map((b, i) => [b.weekStartKey, i]));
    const points: TrajectoryWeekPoint[] = buckets.map((b) => ({
      ...b,
      logsSubmitted: 0,
      tasksClosed: 0,
      prsOpened: 0,
      prsMerged: 0,
      blockersResolved: 0,
      milestonesApproved: 0,
      totalOutput: 0,
    }));

    if (isSelfStaff) {
      const [reports, tasks, activities, blockers] = await Promise.all([
        prisma.dailyReport.findMany({
          where: {
            organizationId: params.organizationId,
            menteeId: targetMenteeId,
            isSelfTracked: true,
            status: { not: "DRAFT" },
          },
          select: { reportDate: true },
        }),
        prisma.taskAssignment.findMany({
          where: {
            menteeId: targetMenteeId,
            status: "COMPLETED",
            completedAt: { not: null },
            task: { organizationId: params.organizationId, isSelfTracked: true },
          },
          select: { completedAt: true },
        }),
        prisma.gitHubActivity.findMany({
          where: {
            organizationId: params.organizationId,
            isFixture: false,
            githubAccount: { userId: targetMenteeId },
            activityType: { in: ["PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED"] },
          },
          select: { activityType: true, occurredAt: true },
        }),
        prisma.blocker.findMany({
          where: {
            organizationId: params.organizationId,
            menteeId: targetMenteeId,
            isSelfTracked: true,
            status: "RESOLVED",
            resolvedAt: { not: null },
          },
          select: { resolvedAt: true },
        }),
      ]);

      const bump = (
        date: Date,
        field: keyof Omit<TrajectoryWeekPoint, "weekIndex" | "weekLabel" | "weekStartKey" | "weekEndKey" | "totalOutput">
      ) => {
        const weekKey = getWeekMonday(date).toISOString().slice(0, 10);
        const idx = bucketIndexByStart.get(weekKey);
        if (idx !== undefined) {
          points[idx][field] += 1;
          points[idx].totalOutput += 1;
        }
      };

      for (const r of reports) bump(r.reportDate, "logsSubmitted");
      for (const t of tasks) if (t.completedAt) bump(t.completedAt, "tasksClosed");
      for (const a of activities) {
        bump(a.occurredAt, a.activityType === "PULL_REQUEST_MERGED" ? "prsMerged" : "prsOpened");
      }
      for (const b of blockers) if (b.resolvedAt) bump(b.resolvedAt, "blockersResolved");
    }

    return {
      organizationId: params.organizationId,
      scope: "mentee",
      cohortId: null,
      cohortName: isSelfStaff ? "Personal Open-Source" : null,
      weeks: points,
      medianBand: null,
      activePeerCount: 0,
    };
  }

  const cohort = enrollment.cohort;
  const peerIds = cohort.enrollments.map((e) => e.menteeId);
  const now = new Date();
  const horizonEnd = cohort.endDate < now ? cohort.endDate : now;
  const buckets = buildWeekBuckets(cohort.startDate, horizonEnd);
  const bucketIndexByStart = new Map(buckets.map((b, i) => [b.weekStartKey, i]));

  // Aggregate counts per (peerId, weekIndex) — never expose peer IDs in response!
  const [reports, tasks, activities, blockers, milestones] = await Promise.all([
    prisma.dailyReport.findMany({
      where: {
        organizationId: params.organizationId,
        cohortId: cohort.id,
        menteeId: { in: peerIds },
        isSelfTracked: false,
        status: { not: "DRAFT" },
      },
      select: { menteeId: true, reportDate: true },
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId: { in: peerIds },
        status: "COMPLETED",
        completedAt: { not: null },
        task: {
          organizationId: params.organizationId,
          isSelfTracked: false,
          OR: [{ cohortId: null }, { cohortId: cohort.id }],
        },
      },
      select: { menteeId: true, completedAt: true },
    }),
    prisma.gitHubActivity.findMany({
      where: {
        organizationId: params.organizationId,
        isFixture: false,
        githubAccount: { userId: { in: peerIds } },
        activityType: { in: ["PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED"] },
      },
      select: {
        activityType: true,
        occurredAt: true,
        githubAccount: { select: { userId: true } },
      },
    }),
    prisma.blocker.findMany({
      where: {
        organizationId: params.organizationId,
        menteeId: { in: peerIds },
        isSelfTracked: false,
        status: "RESOLVED",
        resolvedAt: { not: null },
      },
      select: { menteeId: true, resolvedAt: true },
    }),
    prisma.menteeMilestone.findMany({
      where: {
        menteeId: { in: peerIds },
        status: "APPROVED",
        reviewedAt: { not: null },
        milestone: { learningPath: { organizationId: params.organizationId } },
      },
      select: { menteeId: true, reviewedAt: true },
    }),
  ]);

  const peerMatrix = new Map<string, TrajectoryWeekPoint[]>();
  for (const pid of peerIds) {
    peerMatrix.set(
      pid,
      buckets.map((b) => ({
        ...b,
        logsSubmitted: 0,
        tasksClosed: 0,
        prsOpened: 0,
        prsMerged: 0,
        blockersResolved: 0,
        milestonesApproved: 0,
        totalOutput: 0,
      }))
    );
  }

  const bumpPeer = (
    pid: string,
    date: Date,
    field: keyof Omit<TrajectoryWeekPoint, "weekIndex" | "weekLabel" | "weekStartKey" | "weekEndKey" | "totalOutput">
  ) => {
    const arr = peerMatrix.get(pid);
    if (!arr) return;
    const weekKey = getWeekMonday(date).toISOString().slice(0, 10);
    const idx = bucketIndexByStart.get(weekKey);
    if (idx !== undefined) {
      arr[idx][field] += 1;
      arr[idx].totalOutput += 1;
    }
  };

  for (const r of reports) bumpPeer(r.menteeId, r.reportDate, "logsSubmitted");
  for (const t of tasks) if (t.completedAt) bumpPeer(t.menteeId, t.completedAt, "tasksClosed");
  for (const a of activities) {
    if (a.githubAccount?.userId) {
      bumpPeer(
        a.githubAccount.userId,
        a.occurredAt,
        a.activityType === "PULL_REQUEST_MERGED" ? "prsMerged" : "prsOpened"
      );
    }
  }
  for (const b of blockers) if (b.resolvedAt) bumpPeer(b.menteeId, b.resolvedAt, "blockersResolved");
  for (const m of milestones) if (m.reviewedAt) bumpPeer(m.menteeId, m.reviewedAt, "milestonesApproved");

  const menteeWeeks = peerMatrix.get(targetMenteeId) ?? [];

  // Only expose cohort median band if there are >= 2 active peers to prevent single-peer inference
  const medianBand: CohortMedianWeekPoint[] | null =
    peerIds.length >= 2
      ? buckets.map((b, idx) => {
          const logs = peerIds.map((pid) => peerMatrix.get(pid)![idx].logsSubmitted).sort((x, y) => x - y);
          const closed = peerIds.map((pid) => peerMatrix.get(pid)![idx].tasksClosed).sort((x, y) => x - y);
          const merged = peerIds.map((pid) => peerMatrix.get(pid)![idx].prsMerged).sort((x, y) => x - y);
          const ms = peerIds.map((pid) => peerMatrix.get(pid)![idx].milestonesApproved).sort((x, y) => x - y);
          const tot = peerIds.map((pid) => peerMatrix.get(pid)![idx].totalOutput).sort((x, y) => x - y);
          return {
            weekIndex: b.weekIndex,
            weekStartKey: b.weekStartKey,
            medianLogs: percentile(logs, 0.5),
            medianTasksClosed: percentile(closed, 0.5),
            medianPrsMerged: percentile(merged, 0.5),
            medianMilestonesApproved: percentile(ms, 0.5),
            medianTotalOutput: percentile(tot, 0.5),
            p25TotalOutput: percentile(tot, 0.25),
            p75TotalOutput: percentile(tot, 0.75),
          };
        })
      : null;

  return {
    organizationId: params.organizationId,
    scope: "mentee",
    cohortId: cohort.id,
    cohortName: cohort.name,
    weeks: menteeWeeks,
    medianBand,
    activePeerCount: peerIds.length,
  };
}

export async function getSkillCompetencyMap(
  viewer: SessionUser,
  organizationId: string,
  menteeId: string
): Promise<CompetencyMapResponse> {
  const allowed = await canViewMenteeProgress(viewer, menteeId, organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to view competency map for this mentee.");
  }

  const access = await getActiveOrgAccess(viewer, organizationId);
  const isViewerMentee = viewer.id === menteeId && access.role === "MENTEE";

  const enrollments = await prisma.cohortEnrollment.findMany({
    where: { menteeId, status: "ACTIVE", cohort: { organizationId, status: "ACTIVE" } },
    select: { cohortId: true },
  });
  const menteeCohortIds = enrollments.map((e) => e.cohortId);

  const [paths, reportLinks, feedbacks] = await Promise.all([
    prisma.learningPath.findMany({
      where: {
        organizationId,
        OR: [{ cohortId: null }, { cohortId: { in: menteeCohortIds } }],
      },
      include: {
        milestones: {
          orderBy: { sortOrder: "asc" },
          include: {
            skill: true,
            menteeMilestones: {
              where: { menteeId },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.reportLink.findMany({
      where: {
        milestoneId: { not: null },
        report: {
          organizationId,
          menteeId,
          isSelfTracked: false,
          ...(viewer.id !== menteeId ? { status: { not: "DRAFT" } } : {}),
        },
      },
      include: {
        report: { select: { reportDate: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.feedback.findMany({
      where: {
        organizationId,
        menteeId,
        deletedAt: null,
        status: "PUBLISHED",
        ...(isViewerMentee ? { visibility: { in: ["PRIVATE_TO_MENTEE", "COHORT"] } } : {}),
      },
      select: {
        id: true,
        category: true,
        content: true,
        technicalStrengths: true,
        areasForImprovement: true,
        codeQuality: true,
        communication: true,
        collaboration: true,
        problemSolving: true,
        consistency: true,
        recommendations: true,
        visibility: true,
        createdAt: true,
        author: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  const linksByMilestone = new Map<
    string,
    Array<{ url: string; label: string; reportDate: string }>
  >();
  for (const rl of reportLinks) {
    if (!rl.milestoneId) continue;
    const arr = linksByMilestone.get(rl.milestoneId) ?? [];
    arr.push({
      url: rl.url,
      label: rl.label,
      reportDate: rl.report.reportDate.toISOString().slice(0, 10),
    });
    linksByMilestone.set(rl.milestoneId, arr);
  }

  const groupMap = new Map<string, SkillCompetencyGroup>();
  let totalMilestones = 0;
  let totalApproved = 0;

  for (const path of paths) {
    for (const ms of path.milestones) {
      totalMilestones += 1;
      const submission = ms.menteeMilestones[0];
      const status = submission?.status ?? "NOT_STARTED";
      if (status === "APPROVED") totalApproved += 1;

      const category = ms.skill?.category || "General Engineering";
      const existing = groupMap.get(category) ?? {
        category,
        approvedCount: 0,
        totalCount: 0,
        masteryPct: 0,
        milestones: [],
      };

      existing.totalCount += 1;
      if (status === "APPROVED") existing.approvedCount += 1;
      existing.milestones.push({
        milestoneId: ms.id,
        title: ms.title,
        skillName: ms.skill?.name ?? null,
        learningPathTitle: path.title,
        status,
        evidenceUrl: submission?.evidenceUrl ?? null,
        reviewedAt: submission?.reviewedAt ? submission.reviewedAt.toISOString() : null,
        linkedEvidence: linksByMilestone.get(ms.id) ?? [],
      });

      groupMap.set(category, existing);
    }
  }

  const groups = Array.from(groupMap.values()).map((g) => ({
    ...g,
    masteryPct: g.totalCount > 0 ? Math.round((g.approvedCount / g.totalCount) * 100) : 0,
  }));

  const firstNonEmpty = (key: "codeQuality" | "communication" | "collaboration" | "problemSolving" | "consistency") =>
    feedbacks.find((f) => Boolean(f[key]?.trim()))?.[key]?.trim() ?? null;

  return {
    menteeId,
    organizationId,
    groups,
    overallMasteryPct:
      totalMilestones > 0 ? Math.round((totalApproved / totalMilestones) * 100) : 0,
    feedbackDimensions: {
      codeQuality: firstNonEmpty("codeQuality"),
      communication: firstNonEmpty("communication"),
      collaboration: firstNonEmpty("collaboration"),
      problemSolving: firstNonEmpty("problemSolving"),
      consistency: firstNonEmpty("consistency"),
      recentHighlights: feedbacks.slice(0, 6).map((f) => ({
        id: f.id,
        category: f.category,
        content: f.content,
        technicalStrengths: f.technicalStrengths,
        areasForImprovement: f.areasForImprovement,
        recommendations: f.recommendations,
        createdAt: f.createdAt.toISOString(),
        authorName: f.author.name,
        visibility: f.visibility,
      })),
    },
  };
}

