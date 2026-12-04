import prisma from "@/lib/db";
import {
  canAccessActiveCohort,
  canUseSelfTracking,
  getAccessibleActiveCohortIds,
} from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { logAudit } from "@/lib/audit";
import { SelfBridgeSourceType, SelfBridgeTargetMode } from "@prisma/client";

export async function listSelfBridgeItems(user: SessionUser, organizationId: string) {
  const allowed = await canUseSelfTracking(user, organizationId);
  if (!allowed) {
    throw new Error("Self-tracking is not enabled for your membership.");
  }

  const [reports, tasks, ghAccount, existingBridges, cohortIds] = await Promise.all([
    prisma.dailyReport.findMany({
      where: {
        organizationId,
        menteeId: user.id,
        cohortId: null,
        isSelfTracked: true,
        status: { not: "DRAFT" },
      },
      select: { id: true, reportDate: true, workDone: true, learning: true },
      orderBy: { reportDate: "desc" },
      take: 25,
    }),
    prisma.task.findMany({
      where: {
        organizationId,
        createdById: user.id,
        isSelfTracked: true,
        archivedAt: null,
      },
      include: { repository: { select: { fullName: true } } },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.gitHubAccount.findFirst({
      where: { userId: user.id, connectionStatus: "CONNECTED" },
      select: { id: true },
    }),
    prisma.selfCohortBridge.findMany({
      where: { organizationId, userId: user.id },
      include: { cohort: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    getAccessibleActiveCohortIds(user, organizationId),
  ]);

  const activities = ghAccount
    ? await prisma.gitHubActivity.findMany({
        where: {
          organizationId,
          githubAccountId: ghAccount.id,
          isFixture: false,
        },
        include: { repository: { select: { fullName: true } } },
        orderBy: { occurredAt: "desc" },
        take: 30,
      })
    : [];

  const cohorts = cohortIds.length
    ? await prisma.cohort.findMany({
        where: { id: { in: cohortIds }, organizationId, status: "ACTIVE" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];

  return {
    cohorts,
    reports: reports.map((r) => ({
      id: r.id,
      reportDate: r.reportDate.toISOString().slice(0, 10),
      workDone: r.workDone,
      learning: r.learning,
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      repositoryFullName: t.repository?.fullName ?? null,
    })),
    activities: activities.map((a) => ({
      id: a.id,
      activityType: a.activityType,
      title: a.title,
      url: a.url,
      occurredAt: a.occurredAt.toISOString(),
      repositoryFullName: a.repository?.fullName ?? null,
    })),
    bridges: existingBridges.map((b) => ({
      id: b.id,
      sourceType: b.sourceType,
      sourceId: b.sourceId,
      targetMode: b.targetMode,
      cohortName: b.cohort?.name ?? null,
      title: b.title,
      summary: b.summary,
      externalUrl: b.externalUrl,
      discussionPostId: b.discussionPostId,
      targetReportId: b.targetReportId,
      createdAt: b.createdAt.toISOString(),
    })),
  };
}

export async function createSelfCohortBridge(
  user: SessionUser,
  input: {
    organizationId: string;
    sourceType: SelfBridgeSourceType;
    sourceId: string;
    targetMode: SelfBridgeTargetMode;
    cohortId?: string | null;
    targetDate?: string;
  }
) {
  const allowed = await canUseSelfTracking(user, input.organizationId);
  if (!allowed) {
    throw new Error("Self-tracking must be enabled to bridge personal work.");
  }

  let resolvedCohortId = input.cohortId ?? null;
  if (!resolvedCohortId) {
    const accessible = await getAccessibleActiveCohortIds(user, input.organizationId);
    resolvedCohortId = accessible[0] ?? null;
  }
  if (!resolvedCohortId) {
    throw new Error("Select an active cohort to bridge your personal work into.");
  }

  const cohortAllowed = await canAccessActiveCohort(user, input.organizationId, resolvedCohortId);
  if (!cohortAllowed) {
    throw new Error("Unauthorized to bridge into the selected cohort.");
  }

  // Verify ownership of the private /self item
  let title = "";
  let summary = "";
  let externalUrl: string | null = null;
  let githubActivityId: string | null = null;
  let repositoryId: string | null = null;

  if (input.sourceType === SelfBridgeSourceType.SELF_REPORT) {
    const report = await prisma.dailyReport.findUnique({
      where: { id: input.sourceId },
      include: { links: { take: 1 } },
    });
    if (
      !report ||
      report.organizationId !== input.organizationId ||
      report.menteeId !== user.id ||
      !report.isSelfTracked
    ) {
      throw new Error("Personal daily report not found or owned by you.");
    }
    title = `Personal Open-Source Log (${report.reportDate.toISOString().slice(0, 10)})`;
    summary = `${report.workDone}\n\nLearnings: ${report.learning}`.slice(0, 1500);
    externalUrl = report.links[0]?.url ?? null;
  } else if (input.sourceType === SelfBridgeSourceType.SELF_TASK) {
    const task = await prisma.task.findUnique({
      where: { id: input.sourceId },
      include: { repository: { select: { id: true, fullName: true } } },
    });
    if (
      !task ||
      task.organizationId !== input.organizationId ||
      task.createdById !== user.id ||
      !task.isSelfTracked
    ) {
      throw new Error("Personal task not found or owned by you.");
    }
    title = task.title;
    summary = task.description.slice(0, 1500);
    externalUrl = task.externalIssueUrl ?? null;
    repositoryId = task.repository?.id ?? null;
  } else {
    const activity = await prisma.gitHubActivity.findUnique({
      where: { id: input.sourceId },
      include: {
        githubAccount: { select: { userId: true } },
        repository: { select: { id: true, fullName: true } },
      },
    });
    if (
      !activity ||
      activity.organizationId !== input.organizationId ||
      activity.isFixture ||
      activity.githubAccount?.userId !== user.id
    ) {
      throw new Error("Verified GitHub activity not found or owned by you.");
    }
    title = activity.title;
    summary =
      activity.summary ||
      `${activity.activityType.replace(/_/g, " ")} in ${activity.repository?.fullName || "GitHub"}`;
    externalUrl = activity.url ?? null;
    githubActivityId = activity.id;
    repositoryId = activity.repositoryId;
  }

  const targetKey =
    input.targetMode === SelfBridgeTargetMode.DAILY_LOG
      ? `${resolvedCohortId}:${input.targetDate || new Date().toISOString().slice(0, 10)}`
      : resolvedCohortId;

  const existing = await prisma.selfCohortBridge.findUnique({
    where: {
      organizationId_userId_sourceType_sourceId_targetMode_targetKey: {
        organizationId: input.organizationId,
        userId: user.id,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        targetMode: input.targetMode,
        targetKey,
      },
    },
  });
  if (existing) {
    return existing;
  }

  const created = await prisma.$transaction(async (tx) => {
    let discussionPostId: string | null = null;
    let targetReportId: string | null = null;

    if (input.targetMode === SelfBridgeTargetMode.COHORT_FEED) {
      const post = await tx.discussionPost.create({
        data: {
          organizationId: input.organizationId,
          cohortId: resolvedCohortId,
          authorId: user.id,
          title: `[Shared from Personal Workspace] ${title}`,
          content: `${summary}${externalUrl ? `\n\nReference: ${externalUrl}` : ""}`,
        },
      });
      discussionPostId = post.id;
    } else {
      const dateStr = input.targetDate || new Date().toISOString().slice(0, 10);
      const reportDate = new Date(`${dateStr}T00:00:00.000Z`);
      const existingReport = await tx.dailyReport.findUnique({
        where: {
          cohortId_menteeId_reportDate: {
            cohortId: resolvedCohortId,
            menteeId: user.id,
            reportDate,
          },
        },
      });
      if (!existingReport) {
        throw new Error(
          `No cohort daily report found on ${dateStr} to attach this item to. Save a draft daily log first or share to the Cohort Community Feed.`
        );
      }
      if (!["DRAFT", "CHANGES_REQUESTED"].includes(existingReport.status)) {
        throw new Error("Target daily report is already submitted and cannot be modified.");
      }
      targetReportId = existingReport.id;
      if (externalUrl) {
        await tx.reportLink.create({
          data: {
            reportId: existingReport.id,
            url: externalUrl,
            label: title.slice(0, 100),
            type: "SELF_BRIDGE",
            repositoryId,
            githubActivityId,
          },
        });
      }
    }

    return tx.selfCohortBridge.create({
      data: {
        organizationId: input.organizationId,
        userId: user.id,
        cohortId: resolvedCohortId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        targetMode: input.targetMode,
        targetKey,
        targetReportId,
        discussionPostId,
        title,
        summary,
        externalUrl,
      },
    });
  });

  await logAudit({
    organizationId: input.organizationId,
    actorId: user.id,
    action: "SELF_WORK_BRIDGED_TO_COHORT",
    targetType: "SelfCohortBridge",
    targetId: created.id,
    metadata: {
      sourceType: input.sourceType,
      targetMode: input.targetMode,
      cohortId: resolvedCohortId,
    },
  });

  return created;
}

