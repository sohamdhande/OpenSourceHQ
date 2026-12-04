import prisma from "@/lib/db";
import { SessionUser } from "@/server/auth/session";

/**
 * Database-backed Analytics Service
 * Provides traceable metrics for Org Admin, Mentor, and Mentee
 */

export async function getOrganizationAnalytics(organizationId: string) {
  const [
    totalMentors,
    totalMentees,
    totalCohorts,
    reportGroups,
    tasks,
    blockerGroups,
    activeBlockerRows,
    activityGroups,
    cohorts,
  ] = await Promise.all([
    prisma.organizationMembership.count({ where: { organizationId, role: "MENTOR", status: "ACTIVE" } }),
    prisma.organizationMembership.count({ where: { organizationId, role: "MENTEE", status: "ACTIVE" } }),
    prisma.cohort.count({ where: { organizationId, status: "ACTIVE" } }),
    prisma.dailyReport.groupBy({
      by: ["cohortId", "status"],
      where: { organizationId, isSelfTracked: false },
      _count: { id: true },
      _sum: { hoursSpent: true },
    }),
    prisma.taskAssignment.findMany({
      where: {
        task: { organizationId, archivedAt: null, isSelfTracked: false },
        mentee: { memberships: { some: { organizationId, role: "MENTEE", status: "ACTIVE" } } },
        status: { not: "CANCELLED" },
      },
      select: {
        status: true,
        task: { select: { cohortId: true } },
      },
    }),
    prisma.blocker.groupBy({
      by: ["cohortId", "status"],
      where: { organizationId, isSelfTracked: false },
      _count: { id: true },
    }),
    prisma.blocker.findMany({
      where: { organizationId, isSelfTracked: false, status: { not: "RESOLVED" } },
      select: {
        id: true,
        title: true,
        status: true,
        urgency: true,
        source: true,
        createdAt: true,
        mentee: { select: { name: true, email: true } },
        cohort: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.gitHubActivity.groupBy({
      by: ["activityType", "isFixture"],
      where: { organizationId },
      _count: { id: true },
    }),
    prisma.cohort.findMany({
      where: { organizationId, status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        startDate: true,
        endDate: true,
      },
    }),
  ]);

  const cohortIds = cohorts.map((c) => c.id);
  let enrollments: Array<{ cohortId: string }> = [];
  let cohortMentors: Array<{ cohortId: string }> = [];

  if (cohortIds.length > 0) {
    [enrollments, cohortMentors] = await Promise.all([
      prisma.cohortEnrollment.findMany({
        where: {
          cohortId: { in: cohortIds },
          status: "ACTIVE",
          mentee: { memberships: { some: { organizationId, role: "MENTEE", status: "ACTIVE" } } },
        },
        select: { cohortId: true },
      }),
      prisma.cohortMentor.findMany({
        where: {
          cohortId: { in: cohortIds },
          mentor: { memberships: { some: { organizationId, role: { in: ["MENTOR", "ORG_ADMIN"] }, status: "ACTIVE" } } },
        },
        select: { cohortId: true },
      }),
    ]);
  }

  // Count helpers
  const countByCohort = (items: Array<{ cohortId: string | null }>) => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (item.cohortId) {
        map.set(item.cohortId, (map.get(item.cohortId) || 0) + 1);
      }
    }
    return map;
  };

  const enrollmentCounts = countByCohort(enrollments);
  const mentorCounts = countByCohort(cohortMentors);

  // Aggregate report metrics from groupBy rows in one pass
  let allReportsCount = 0;
  let reportsCount = 0;
  let reviewedReportsCount = 0;
  let pendingReviewReportsCount = 0;
  let changesRequestedCount = 0;
  let rawHoursTotal = 0;
  const statusBreakdown = {
    submitted: 0,
    underReview: 0,
    changesRequested: 0,
    reviewed: 0,
    draft: 0,
  };
  const reportStatsByCohort = new Map<
    string,
    { all: number; nonDraft: number; reviewed: number; hours: number }
  >();

  for (const g of reportGroups) {
    const count = g._count.id;
    const hours = g._sum.hoursSpent ?? 0;
    allReportsCount += count;
    rawHoursTotal += hours;

    if (g.status !== "DRAFT") reportsCount += count;
    if (g.status === "REVIEWED" || g.status === "CHANGES_REQUESTED") reviewedReportsCount += count;
    if (g.status === "SUBMITTED" || g.status === "UNDER_REVIEW" || g.status === "RESUBMITTED") {
      pendingReviewReportsCount += count;
    }
    if (g.status === "CHANGES_REQUESTED") {
      changesRequestedCount += count;
      statusBreakdown.changesRequested += count;
    } else if (g.status === "SUBMITTED" || g.status === "RESUBMITTED") {
      statusBreakdown.submitted += count;
    } else if (g.status === "UNDER_REVIEW") {
      statusBreakdown.underReview += count;
    } else if (g.status === "REVIEWED") {
      statusBreakdown.reviewed += count;
    } else if (g.status === "DRAFT") {
      statusBreakdown.draft += count;
    }

    if (g.cohortId) {
      const prev = reportStatsByCohort.get(g.cohortId) ?? { all: 0, nonDraft: 0, reviewed: 0, hours: 0 };
      prev.all += count;
      prev.hours += hours;
      if (g.status !== "DRAFT") prev.nonDraft += count;
      if (g.status === "REVIEWED" || g.status === "CHANGES_REQUESTED") prev.reviewed += count;
      reportStatsByCohort.set(g.cohortId, prev);
    }
  }

  const totalHoursLogged = Math.round(rawHoursTotal * 10) / 10;
  const reportReviewRate = reportsCount > 0 ? Math.round((reviewedReportsCount / reportsCount) * 100) : 0;

  // Aggregate task metrics in one pass
  const tasksCount = tasks.length;
  let completedTasksCount = 0;
  let inProgressTasksCount = 0;
  const taskStatsByCohort = new Map<string, { total: number; completed: number }>();
  for (const t of tasks) {
    if (t.status === "COMPLETED") completedTasksCount += 1;
    if (t.status === "IN_PROGRESS" || t.status === "SUBMITTED") inProgressTasksCount += 1;
    if (t.task.cohortId) {
      const prev = taskStatsByCohort.get(t.task.cohortId) ?? { total: 0, completed: 0 };
      prev.total += 1;
      if (t.status === "COMPLETED") prev.completed += 1;
      taskStatsByCohort.set(t.task.cohortId, prev);
    }
  }
  const taskCompletionRate = tasksCount > 0 ? Math.round((completedTasksCount / tasksCount) * 100) : 0;

  // Aggregate blocker metrics from groupBy rows in one pass
  let totalBlockers = 0;
  let openBlockers = 0;
  let resolvedBlockers = 0;
  const openBlockersByCohort = new Map<string, number>();
  for (const g of blockerGroups) {
    const count = g._count.id;
    totalBlockers += count;
    if (g.status === "RESOLVED") {
      resolvedBlockers += count;
    } else {
      openBlockers += count;
      if (g.cohortId) {
        openBlockersByCohort.set(g.cohortId, (openBlockersByCohort.get(g.cohortId) ?? 0) + count);
      }
    }
  }
  const blockerResolutionRate = totalBlockers > 0 ? Math.round((resolvedBlockers / totalBlockers) * 100) : 0;

  // Aggregate GitHub activity metrics from groupBy rows in one pass
  let activityCount = 0;
  let nonFixtureActivityCount = 0;
  const githubBreakdown = {
    prsOpened: 0,
    prsMerged: 0,
    prsClosed: 0,
    commits: 0,
    reviews: 0,
    issues: 0,
    comments: 0,
    others: 0,
  };
  for (const g of activityGroups) {
    const count = g._count.id;
    activityCount += count;
    if (!g.isFixture) nonFixtureActivityCount += count;
    switch (g.activityType) {
      case "PULL_REQUEST_OPENED":
        githubBreakdown.prsOpened += count;
        break;
      case "PULL_REQUEST_MERGED":
        githubBreakdown.prsMerged += count;
        break;
      case "PULL_REQUEST_CLOSED":
        githubBreakdown.prsClosed += count;
        break;
      case "COMMIT":
        githubBreakdown.commits += count;
        break;
      case "REVIEW_SUBMITTED":
        githubBreakdown.reviews += count;
        break;
      case "ISSUE_OPENED":
      case "ISSUE_CLOSED":
        githubBreakdown.issues += count;
        break;
      case "COMMENT_CREATED":
        githubBreakdown.comments += count;
        break;
      default:
        githubBreakdown.others += count;
        break;
    }
  }

  // Mentor to mentee ratio
  const ratioVal = totalMentors > 0 ? (totalMentees / totalMentors).toFixed(1) : "0.0";
  const mentorMenteeRatio = `1:${ratioVal}`;

  // Cohort breakdown
  const cohortComparison = cohorts.map((cohort) => {
    const rStats = reportStatsByCohort.get(cohort.id) ?? { all: 0, nonDraft: 0, reviewed: 0, hours: 0 };
    const tStats = taskStatsByCohort.get(cohort.id) ?? { total: 0, completed: 0 };
    const cohortOpenBlockers = openBlockersByCohort.get(cohort.id) ?? 0;

    const mentees = enrollmentCounts.get(cohort.id) || 0;
    const mentors = mentorCounts.get(cohort.id) || 0;
    const cRatio = mentors > 0 ? `1:${(mentees / mentors).toFixed(1)}` : `${mentees}:0`;
    const cReviewRate = rStats.nonDraft > 0 ? Math.round((rStats.reviewed / rStats.nonDraft) * 100) : 0;
    const cTaskRate = tStats.total > 0 ? Math.round((tStats.completed / tStats.total) * 100) : 0;

    return {
      id: cohort.id,
      name: cohort.name,
      slug: cohort.slug,
      status: cohort.status,
      mentees,
      mentors,
      ratio: cRatio,
      reports: rStats.nonDraft,
      allReports: rStats.all,
      reviewedReports: rStats.reviewed,
      reviewRate: cReviewRate,
      hours: Math.round(rStats.hours * 10) / 10,
      tasks: tStats.total,
      completedTasks: tStats.completed,
      taskCompletionRate: cTaskRate,
      openBlockers: cohortOpenBlockers,
    };
  });

  // Active blockers needing attention
  const activeBlockers = activeBlockerRows.map((b) => ({
    id: b.id,
    title: b.title,
    status: b.status,
    urgency: b.urgency,
    source: b.source,
    createdAt: b.createdAt.toISOString(),
    menteeName: b.mentee.name,
    menteeEmail: b.mentee.email,
    cohortName: b.cohort?.name || "Unassigned",
  }));

  // GitHub Contributor Leaderboard
  const githubLeaderboard = await prisma.gitHubActivity.groupBy({
    by: ['githubAccountId'],
    where: { organizationId, isFixture: false },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
    take: 15,
  });

  const leaderboardAccountIds = githubLeaderboard
    .map(entry => entry.githubAccountId)
    .filter((id): id is string => id !== null);

  const leaderboardAccounts = leaderboardAccountIds.length > 0
    ? await prisma.gitHubAccount.findMany({
        where: { id: { in: leaderboardAccountIds } },
        select: {
          id: true,
          username: true,
          avatarUrl: true,
          user: { select: { id: true, name: true, email: true } },
        },
      })
    : [];

  const githubContributors = githubLeaderboard
    .map(entry => {
      const account = leaderboardAccounts.find(a => a.id === entry.githubAccountId);
      if (!account) return null;
      return {
        userId: account.user.id,
        name: account.user.name,
        email: account.user.email,
        username: account.username,
        avatarUrl: account.avatarUrl,
        totalEvents: entry._count.id,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  // Webhook health metrics
  const [totalWebhooks, processedWebhooks, failedWebhooks] = await Promise.all([
    prisma.webhookDelivery.count(),
    prisma.webhookDelivery.count({ where: { status: 'PROCESSED' } }),
    prisma.webhookDelivery.count({ where: { status: 'FAILED' } }),
  ]);

  return {
    metrics: {
      totalMentors,
      totalMentees,
      totalCohorts,
      mentorMenteeRatio,
      reportsCount,
      allReportsCount,
      reviewedReportsCount,
      pendingReviewReportsCount,
      changesRequestedCount,
      reportReviewRate,
      totalHoursLogged,
      tasksCount,
      completedTasksCount,
      inProgressTasksCount,
      taskCompletionRate,
      totalBlockers,
      openBlockers,
      resolvedBlockers,
      blockerResolutionRate,
      activityCount,
      nonFixtureActivityCount,
      statusBreakdown,
      githubBreakdown,
      webhookHealth: {
        total: totalWebhooks,
        processed: processedWebhooks,
        failed: failedWebhooks,
        successRate: totalWebhooks > 0 ? Math.round((processedWebhooks / totalWebhooks) * 100) : 100,
      },
      githubContributors,
    },
    cohortComparison,
    activeBlockers,
  };
}

export async function getMentorAnalytics(user: SessionUser, organizationId: string) {
  const mentoredCohorts = await prisma.cohortMentor.findMany({
    where: {
      mentorId: user.id,
      cohort: { organizationId, status: "ACTIVE" },
      mentor: { memberships: { some: { organizationId, role: { in: ["MENTOR", "ORG_ADMIN"] }, status: "ACTIVE" } } },
    },
    include: {
      cohort: {
        include: {
          enrollments: {
            where: {
              status: "ACTIVE",
              mentee: { memberships: { some: { organizationId, role: "MENTEE", status: "ACTIVE" } } },
            },
            include: { mentee: { select: { id: true, name: true, email: true } } },
          },
        },
      },
    },
  });

  const cohortIds = mentoredCohorts.map((item) => item.cohortId);
  const activeEnrollments = await prisma.cohortEnrollment.findMany({
    where: {
      cohortId: { in: cohortIds },
      status: "ACTIVE",
      cohort: { organizationId, status: "ACTIVE" },
      mentee: { memberships: { some: { organizationId, role: "MENTEE", status: "ACTIVE" } } },
    },
    select: { menteeId: true, cohortId: true },
  });
  const menteeIds = [...new Set(activeEnrollments.map((enrollment) => enrollment.menteeId))];
  const [
    pendingReportReviews,
    pendingTasks,
    cohortReports,
    cohortTasks,
    cohortBlockers,
    cohortActivities,
  ] = await Promise.all([
    prisma.dailyReport.count({
      where: {
        organizationId,
        cohortId: { in: cohortIds },
        menteeId: { in: menteeIds },
        status: { in: ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"] },
      },
    }),
    prisma.taskAssignment.count({
      where: {
        menteeId: { in: menteeIds },
        task: {
          organizationId,
          archivedAt: null,
          OR: [{ cohortId: null }, { cohortId: { in: cohortIds } }],
        },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    menteeIds.length > 0
      ? prisma.dailyReport.findMany({
          where: { organizationId, cohortId: { in: cohortIds }, menteeId: { in: menteeIds } },
          select: { id: true, cohortId: true, status: true, hoursSpent: true },
        })
      : Promise.resolve([]),
    menteeIds.length > 0
      ? prisma.taskAssignment.findMany({
          where: {
            menteeId: { in: menteeIds },
            task: { organizationId, archivedAt: null, OR: [{ cohortId: null }, { cohortId: { in: cohortIds } }] },
            status: { not: "CANCELLED" },
          },
          select: { id: true, status: true, task: { select: { cohortId: true } } },
        })
      : Promise.resolve([]),
    menteeIds.length > 0
      ? prisma.blocker.findMany({
          where: { organizationId, cohortId: { in: cohortIds }, menteeId: { in: menteeIds } },
          select: { id: true, cohortId: true, status: true },
        })
      : Promise.resolve([]),
    menteeIds.length > 0
      ? prisma.gitHubActivity.findMany({
          where: {
            organizationId,
            isFixture: false,
            githubAccount: { userId: { in: menteeIds } },
          },
          select: {
            id: true,
            activityType: true,
            githubAccount: {
              select: {
                userId: true,
                username: true,
                avatarUrl: true,
                user: { select: { id: true, name: true, email: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const nonDraftReports = cohortReports.filter((r) => r.status !== "DRAFT");
  const reviewedReports = cohortReports.filter((r) => r.status === "REVIEWED" || r.status === "CHANGES_REQUESTED");
  const totalHoursLogged = Math.round(cohortReports.reduce((sum, r) => sum + (r.hoursSpent || 0), 0) * 10) / 10;
  const reviewRate = nonDraftReports.length > 0 ? Math.round((reviewedReports.length / nonDraftReports.length) * 100) : 0;

  const completedTasksCount = cohortTasks.filter((t) => t.status === "COMPLETED").length;
  const taskCompletionRate = cohortTasks.length > 0 ? Math.round((completedTasksCount / cohortTasks.length) * 100) : 0;
  const openBlockersCount = cohortBlockers.filter((b) => b.status !== "RESOLVED").length;

  const githubBreakdown = {
    commits: cohortActivities.filter((a) => a.activityType === "COMMIT").length,
    prsOpened: cohortActivities.filter((a) => a.activityType === "PULL_REQUEST_OPENED").length,
    prsMerged: cohortActivities.filter((a) => a.activityType === "PULL_REQUEST_MERGED").length,
    reviews: cohortActivities.filter((a) => a.activityType === "REVIEW_SUBMITTED").length,
    issues: cohortActivities.filter((a) => a.activityType === "ISSUE_OPENED" || a.activityType === "ISSUE_CLOSED").length,
    comments: cohortActivities.filter((a) => a.activityType === "COMMENT_CREATED").length,
  };

  // Build scoped GitHub contributor leaderboard
  const contribMap = new Map<
    string,
    { userId: string; name: string; email: string; username: string; avatarUrl: string | null; totalEvents: number; commits: number; prs: number; reviews: number }
  >();
  for (const act of cohortActivities) {
    const acc = act.githubAccount;
    if (!acc) continue;
    const existing = contribMap.get(acc.userId) || {
      userId: acc.user.id,
      name: acc.user.name,
      email: acc.user.email,
      username: acc.username,
      avatarUrl: acc.avatarUrl,
      totalEvents: 0,
      commits: 0,
      prs: 0,
      reviews: 0,
    };
    existing.totalEvents++;
    if (act.activityType === "COMMIT") existing.commits++;
    if (act.activityType.startsWith("PULL_REQUEST_")) existing.prs++;
    if (act.activityType === "REVIEW_SUBMITTED") existing.reviews++;
    contribMap.set(acc.userId, existing);
  }
  const menteeLeaderboard = Array.from(contribMap.values()).sort((a, b) => b.totalEvents - a.totalEvents);

  return {
    assignedMenteesCount: menteeIds.length,
    pendingReportReviews,
    pendingTasks,
    totalReports: nonDraftReports.length,
    reviewedReportsCount: reviewedReports.length,
    reviewRate,
    totalHoursLogged,
    totalTasksCount: cohortTasks.length,
    completedTasksCount,
    taskCompletionRate,
    openBlockersCount,
    totalGithubEvents: cohortActivities.length,
    githubBreakdown,
    menteeLeaderboard,
    cohorts: mentoredCohorts.map((item) => {
      const cReports = cohortReports.filter((r) => r.cohortId === item.cohort.id && r.status !== "DRAFT");
      const cReviewed = cReports.filter((r) => r.status === "REVIEWED" || r.status === "CHANGES_REQUESTED");
      const cHours = Math.round(cohortReports.filter((r) => r.cohortId === item.cohort.id).reduce((s, r) => s + (r.hoursSpent || 0), 0) * 10) / 10;
      const cTasks = cohortTasks.filter((t) => t.task.cohortId === item.cohort.id);
      const cCompleted = cTasks.filter((t) => t.status === "COMPLETED").length;
      const cBlockers = cohortBlockers.filter((b) => b.cohortId === item.cohort.id && b.status !== "RESOLVED").length;

      return {
        id: item.cohort.id,
        name: item.cohort.name,
        menteesCount: item.cohort.enrollments.length,
        reportsCount: cReports.length,
        reviewRate: cReports.length > 0 ? Math.round((cReviewed.length / cReports.length) * 100) : 0,
        hoursLogged: cHours,
        tasksTotal: cTasks.length,
        tasksCompleted: cCompleted,
        openBlockers: cBlockers,
      };
    }),
  };
}

export async function getMenteeAnalytics(userId: string, organizationId: string) {
  const activeEnrollments = await prisma.cohortEnrollment.findMany({
    where: { menteeId: userId, status: "ACTIVE", cohort: { organizationId, status: "ACTIVE" } },
    select: { cohortId: true },
  });
  const activeCohortIds = activeEnrollments.map((enrollment) => enrollment.cohortId);
  const visibleTaskScope = {
    organizationId,
    archivedAt: null,
    OR: [{ cohortId: null }, { cohortId: { in: activeCohortIds } }],
  };
  const visibleLearningPathScope = {
    organizationId,
    OR: [{ cohortId: null }, { cohortId: { in: activeCohortIds } }],
  };
  const [
    myReportsCount,
    myReviewedReports,
    myCompletedTasks,
    myTotalTasks,
    myActivitiesCount,
    milestonesApproved,
    milestonesTotal,
  ] = await Promise.all([
    prisma.dailyReport.count({
      where: { menteeId: userId, organizationId, status: { in: ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED", "RESUBMITTED", "REVIEWED"] } },
    }),
    prisma.dailyReport.count({
      where: { menteeId: userId, organizationId, status: "REVIEWED" },
    }),
    prisma.taskAssignment.count({
      where: { menteeId: userId, task: visibleTaskScope, status: "COMPLETED" },
    }),
    prisma.taskAssignment.count({
      where: { menteeId: userId, task: visibleTaskScope, status: { not: "CANCELLED" } },
    }),
    prisma.gitHubActivity.count({
      where: {
        organizationId,
        githubAccount: { userId },
        isFixture: false,
        repository: { memberRepositories: { some: { organizationId, userId } } },
      },
    }),
    prisma.menteeMilestone.count({
      where: { menteeId: userId, status: "APPROVED", milestone: { learningPath: visibleLearningPathScope } },
    }),
    prisma.learningMilestone.count({ where: { learningPath: visibleLearningPathScope } }),
  ]);

  return {
    myReportsCount,
    myReviewedReports,
    myCompletedTasks,
    myTotalTasks,
    myActivitiesCount,
    milestonesApproved,
    milestonesTotal,
  };
}

