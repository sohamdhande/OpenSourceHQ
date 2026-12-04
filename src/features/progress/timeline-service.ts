import prisma from "@/lib/db";
import { canViewMenteeProgress, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import { resolvePrStatusMap } from "@/features/tasks/task-pr-sync";
import { extractPrNumber } from "./pr-lifecycle-service";
import type {
  DailyLogEvidencePickerResponse,
  EvidencePickerChip,
  ProgressEvent,
  ProgressTimelineGroup,
  ProgressTimelineResponse,
  VerifyContextResponse,
} from "./types";

export interface TimelineQueryParams {
  organizationId: string;
  menteeId: string;
  mode?: "story" | "day" | "week";
  repositoryId?: string | null;
  taskId?: string | null;
  blockerId?: string | null;
  milestoneId?: string | null;
  cursor?: string | null;
  limit?: number;
}

function getWeekStartKey(dateKey: string): string {
  const dt = new Date(`${dateKey}T00:00:00.000Z`);
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

export async function getMenteeProgressTimeline(
  viewer: SessionUser,
  params: TimelineQueryParams
): Promise<ProgressTimelineResponse> {
  const allowed = await canViewMenteeProgress(viewer, params.menteeId, params.organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to view progress timeline for this mentee.");
  }

  const access = await getActiveOrgAccess(viewer, params.organizationId);
  const isViewerMentee = viewer.id === params.menteeId && access.role === "MENTEE";
  const selfMode = viewer.id === params.menteeId && access.role !== "MENTEE";
  const mode = params.mode ?? "story";
  const limit = Math.min(Math.max(params.limit ?? 150, 10), 300);

  const [reports, assignments, blockers, activities, milestones, feedbacks] = await Promise.all([
    prisma.dailyReport.findMany({
      where: {
        organizationId: params.organizationId,
        menteeId: params.menteeId,
        isSelfTracked: selfMode,
        ...(viewer.id !== params.menteeId ? { status: { not: "DRAFT" } } : {}),
      },
      include: {
        links: true,
        reviews: {
          include: { reviewer: { select: { name: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { reportDate: "desc" },
      take: 100,
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId: params.menteeId,
        task: { organizationId: params.organizationId, isSelfTracked: selfMode, archivedAt: null },
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            priority: true,
            repositoryId: true,
            externalIssueUrl: true,
          },
        },
        assignedBy: { select: { name: true } },
        submissions: { orderBy: { submittedAt: "asc" } },
        reviews: {
          include: { reviewer: { select: { name: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { assignedAt: "desc" },
      take: 100,
    }),
    prisma.blocker.findMany({
      where: {
        organizationId: params.organizationId,
        menteeId: params.menteeId,
        isSelfTracked: selfMode,
      },
      include: { mentor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.gitHubActivity.findMany({
      where: {
        organizationId: params.organizationId,
        isFixture: false,
        githubAccount: { userId: params.menteeId },
      },
      include: { repository: { select: { id: true, fullName: true } } },
      orderBy: { occurredAt: "desc" },
      take: 200,
    }),
    prisma.menteeMilestone.findMany({
      where: {
        menteeId: params.menteeId,
        milestone: { learningPath: { organizationId: params.organizationId } },
      },
      include: {
        milestone: { select: { id: true, title: true } },
        reviewedBy: { select: { name: true } },
      },
    }),
    prisma.feedback.findMany({
      where: {
        organizationId: params.organizationId,
        menteeId: params.menteeId,
        deletedAt: null,
        status: "PUBLISHED",
        ...(isViewerMentee ? { visibility: { in: ["PRIVATE_TO_MENTEE", "COHORT"] } } : {}),
      },
      include: { author: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const rawEvents: ProgressEvent[] = [];
  const taskTitleMap = new Map<string, string>();
  const blockerTitleMap = new Map<string, string>();
  const milestoneTitleMap = new Map<string, string>();
  const repoTitleMap = new Map<string, string>();

  // Index tasks and build task events
  for (const asgn of assignments) {
    taskTitleMap.set(asgn.task.id, asgn.task.title);

    rawEvents.push({
      id: `task-assigned:${asgn.id}`,
      type: "TASK_ASSIGNED",
      occurredAt: asgn.assignedAt.toISOString(),
      title: `Task assigned: ${asgn.task.title}`,
      summary: `Priority ${asgn.task.priority}`,
      statusBadge: asgn.status,
      url: asgn.task.externalIssueUrl,
      actorName: asgn.assignedBy.name,
      entityRefs: {
        taskId: asgn.task.id,
        taskAssignmentId: asgn.id,
        repositoryId: asgn.task.repositoryId,
      },
    });

    for (const sub of asgn.submissions) {
      rawEvents.push({
        id: `task-sub:${sub.id}`,
        type: "TASK_SUBMITTED",
        occurredAt: sub.submittedAt.toISOString(),
        title: `Submitted deliverable for ${asgn.task.title}`,
        summary: sub.notes.slice(0, 180),
        statusBadge: "SUBMITTED",
        url: sub.evidenceUrl,
        actorName: null,
        entityRefs: {
          taskId: asgn.task.id,
          taskAssignmentId: asgn.id,
          repositoryId: asgn.task.repositoryId,
          prNumber: extractPrNumber(sub.evidenceUrl, null, sub.notes),
        },
      });
    }

    for (const rev of asgn.reviews) {
      rawEvents.push({
        id: `task-rev:${rev.id}`,
        type: "TASK_REVIEWED",
        occurredAt: rev.createdAt.toISOString(),
        title: `Task ${rev.decision === "ACCEPTED" ? "accepted" : "changes requested"}: ${asgn.task.title}`,
        summary: rev.comment.slice(0, 180),
        statusBadge: rev.decision,
        url: null,
        actorName: rev.reviewer.name,
        entityRefs: {
          taskId: asgn.task.id,
          taskAssignmentId: asgn.id,
          repositoryId: asgn.task.repositoryId,
        },
      });
    }
  }

  // Blocker events
  for (const b of blockers) {
    blockerTitleMap.set(b.id, b.title);
    const linkedTaskId = b.source === "TASK" ? b.sourceId : null;
    const linkedMilestoneId = b.source === "LEARNING_MILESTONE" ? b.sourceId : null;
    const linkedReportId = b.source === "DAILY_REPORT" ? b.sourceId : null;

    rawEvents.push({
      id: `blocker-open:${b.id}`,
      type: "BLOCKER_RAISED",
      occurredAt: b.createdAt.toISOString(),
      title: `Blocker raised: ${b.title}`,
      summary: b.description.slice(0, 180),
      statusBadge: b.urgency,
      url: null,
      actorName: null,
      entityRefs: {
        blockerId: b.id,
        taskId: linkedTaskId,
        milestoneId: linkedMilestoneId,
        reportId: linkedReportId,
      },
    });

    if (b.firstRespondedAt) {
      rawEvents.push({
        id: `blocker-resp:${b.id}`,
        type: "BLOCKER_RESPONDED",
        occurredAt: b.firstRespondedAt.toISOString(),
        title: `Mentor responded to blocker: ${b.title}`,
        summary: b.response?.slice(0, 180) ?? null,
        statusBadge: "IN_PROGRESS",
        url: null,
        actorName: b.mentor?.name ?? null,
        entityRefs: { blockerId: b.id, taskId: linkedTaskId, milestoneId: linkedMilestoneId },
      });
    }

    if (b.resolvedAt) {
      rawEvents.push({
        id: `blocker-res:${b.id}`,
        type: "BLOCKER_RESOLVED",
        occurredAt: b.resolvedAt.toISOString(),
        title: `Blocker resolved: ${b.title}`,
        summary: b.response?.slice(0, 180) ?? null,
        statusBadge: "RESOLVED",
        url: null,
        actorName: b.mentor?.name ?? null,
        entityRefs: { blockerId: b.id, taskId: linkedTaskId, milestoneId: linkedMilestoneId },
      });
    }
  }

  // Index all links on multi-linked daily reports so filters match secondary links too
  const multiLinkRefs = new Map<
    string,
    { taskIds: Set<string>; repoIds: Set<string>; blockerIds: Set<string>; milestoneIds: Set<string> }
  >();

  // Daily Reports & Reviews
  for (const r of reports) {
    const firstLink = r.links[0];
    const linkedTaskId = r.links.find((l) => l.taskId)?.taskId ?? null;
    const linkedBlockerId = r.links.find((l) => l.blockerId)?.blockerId ?? null;
    const linkedMilestoneId = r.links.find((l) => l.milestoneId)?.milestoneId ?? null;
    const linkedRepoId = r.links.find((l) => l.repositoryId)?.repositoryId ?? null;
    const allRefs = {
      taskIds: new Set(r.links.map((l) => l.taskId).filter((v): v is string => Boolean(v))),
      repoIds: new Set(r.links.map((l) => l.repositoryId).filter((v): v is string => Boolean(v))),
      blockerIds: new Set(r.links.map((l) => l.blockerId).filter((v): v is string => Boolean(v))),
      milestoneIds: new Set(r.links.map((l) => l.milestoneId).filter((v): v is string => Boolean(v))),
    };
    multiLinkRefs.set(`report:${r.id}`, allRefs);

    rawEvents.push({
      id: `report:${r.id}`,
      type: "DAILY_REPORT_SUBMITTED",
      occurredAt: (r.submittedAt ?? r.createdAt).toISOString(),
      title: `Daily report (${r.reportDate.toISOString().slice(0, 10)})`,
      summary: r.workDone.slice(0, 180),
      statusBadge: r.status,
      url: firstLink?.url ?? null,
      actorName: null,
      entityRefs: {
        reportId: r.id,
        taskId: linkedTaskId,
        blockerId: linkedBlockerId,
        milestoneId: linkedMilestoneId,
        repositoryId: linkedRepoId,
      },
    });

    for (const rev of r.reviews) {
      multiLinkRefs.set(`report-rev:${rev.id}`, allRefs);
      rawEvents.push({
        id: `report-rev:${rev.id}`,
        type: "REPORT_REVIEWED",
        occurredAt: rev.createdAt.toISOString(),
        title: `Report ${rev.status === "REVIEWED" ? "approved" : "returned"} (${r.reportDate.toISOString().slice(0, 10)})`,
        summary: rev.comment.slice(0, 180),
        statusBadge: rev.status,
        url: null,
        actorName: rev.reviewer.name,
        entityRefs: {
          reportId: r.id,
          taskId: linkedTaskId,
          blockerId: linkedBlockerId,
          milestoneId: linkedMilestoneId,
          repositoryId: linkedRepoId,
        },
      });
    }
  }

  // GitHub Activities (match linked tasks by PR URL or issue ref)
  for (const act of activities) {
    if (act.repository) {
      repoTitleMap.set(act.repository.id, act.repository.fullName);
    }
    const prNumber = extractPrNumber(act.url, act.metadata, act.title);
    const actUrlLower = act.url?.toLowerCase() ?? "";
    const matchingTask = assignments.find((a) =>
      a.submissions.some((s) => s.evidenceUrl && actUrlLower && s.evidenceUrl.toLowerCase() === actUrlLower)
    );

    const typeMap: Record<string, ProgressEvent["type"]> = {
      COMMIT: "GITHUB_COMMIT",
      PULL_REQUEST_OPENED: "GITHUB_PR_OPENED",
      PULL_REQUEST_MERGED: "GITHUB_PR_MERGED",
      PULL_REQUEST_CLOSED: "GITHUB_PR_CLOSED",
      REVIEW_SUBMITTED: "GITHUB_REVIEW_SUBMITTED",
      ISSUE_OPENED: "GITHUB_ISSUE",
      ISSUE_CLOSED: "GITHUB_ISSUE",
    };

    rawEvents.push({
      id: `gh:${act.id}`,
      type: typeMap[act.activityType] ?? "GITHUB_COMMIT",
      occurredAt: act.occurredAt.toISOString(),
      title: act.title,
      summary: act.summary,
      statusBadge: act.activityType.replace(/_/g, " "),
      url: act.url,
      actorName: act.repository?.fullName ?? null,
      entityRefs: {
        githubActivityId: act.id,
        repositoryId: act.repositoryId,
        taskId: matchingTask?.task.id ?? null,
        prNumber,
      },
    });
  }

  // Milestones
  for (const mm of milestones) {
    milestoneTitleMap.set(mm.milestone.id, mm.milestone.title);
    if (mm.status === "NOT_STARTED") continue;

    if (mm.status === "SUBMITTED" || mm.status === "RESUBMITTED") {
      rawEvents.push({
        id: `ms-sub:${mm.id}`,
        type: "MILESTONE_SUBMITTED",
        occurredAt: mm.updatedAt.toISOString(),
        title: `Milestone evidence submitted: ${mm.milestone.title}`,
        summary: mm.notes?.slice(0, 180) ?? null,
        statusBadge: mm.status,
        url: mm.evidenceUrl,
        actorName: null,
        entityRefs: { milestoneId: mm.milestone.id, menteeMilestoneId: mm.id },
      });
    } else if (mm.status === "APPROVED" || mm.status === "CHANGES_REQUESTED") {
      rawEvents.push({
        id: `ms-rev:${mm.id}`,
        type: mm.status === "APPROVED" ? "MILESTONE_APPROVED" : "MILESTONE_CHANGES_REQUESTED",
        occurredAt: (mm.reviewedAt ?? mm.updatedAt).toISOString(),
        title: `Milestone ${mm.status === "APPROVED" ? "approved" : "needs revision"}: ${mm.milestone.title}`,
        summary: mm.reviewComment?.slice(0, 180) ?? mm.notes?.slice(0, 180) ?? null,
        statusBadge: mm.status,
        url: mm.evidenceUrl,
        actorName: mm.reviewedBy?.name ?? null,
        entityRefs: { milestoneId: mm.milestone.id, menteeMilestoneId: mm.id },
      });
    }
  }

  // Feedback (already stripped of PRIVATE_TO_MENTORS for mentees; never include privateNotes)
  for (const fb of feedbacks) {
    rawEvents.push({
      id: `fb:${fb.id}`,
      type: "FEEDBACK_PUBLISHED",
      occurredAt: fb.createdAt.toISOString(),
      title: `Mentor evaluation (${fb.category})`,
      summary: fb.content.slice(0, 180),
      statusBadge: fb.visibility,
      url: null,
      actorName: fb.author.name,
      entityRefs: { feedbackId: fb.id },
    });
  }

  // Apply explicit entity filters
  let filtered = rawEvents.filter((ev) => {
    const extra = multiLinkRefs.get(ev.id);
    if (
      params.repositoryId &&
      ev.entityRefs.repositoryId !== params.repositoryId &&
      !extra?.repoIds.has(params.repositoryId)
    ) {
      return false;
    }
    if (
      params.taskId &&
      ev.entityRefs.taskId !== params.taskId &&
      !extra?.taskIds.has(params.taskId)
    ) {
      return false;
    }
    if (
      params.blockerId &&
      ev.entityRefs.blockerId !== params.blockerId &&
      !extra?.blockerIds.has(params.blockerId)
    ) {
      return false;
    }
    if (
      params.milestoneId &&
      ev.entityRefs.milestoneId !== params.milestoneId &&
      !extra?.milestoneIds.has(params.milestoneId)
    ) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

  // Cursor pagination (cursor = ISO timestamp)
  if (params.cursor) {
    const cursorTime = new Date(params.cursor).getTime();
    if (!Number.isNaN(cursorTime)) {
      filtered = filtered.filter((ev) => new Date(ev.occurredAt).getTime() < cursorTime);
    }
  }

  const totalEvents = filtered.length;
  const sliced = filtered.slice(0, limit);
  const hasMore = filtered.length > limit;
  const nextCursor = hasMore ? sliced[sliced.length - 1]?.occurredAt ?? null : null;

  // Group events
  const groupMap = new Map<string, ProgressTimelineGroup>();
  for (const ev of sliced) {
    const dayKey = getDateKeyInTimeZone(new Date(ev.occurredAt), APP_TIMEZONE);
    let key = `day:${dayKey}`;
    let kind: ProgressTimelineGroup["kind"] = "day";
    let title = dayKey;
    let subtitle: string | null = null;

    if (mode === "week") {
      const weekKey = getWeekStartKey(dayKey);
      key = `week:${weekKey}`;
      kind = "week";
      title = `Week of ${weekKey}`;
      subtitle = "Weekly execution & mentorship thread";
    } else if (mode === "story") {
      if (ev.entityRefs.taskId) {
        key = `task:${ev.entityRefs.taskId}`;
        kind = "task";
        title = taskTitleMap.get(ev.entityRefs.taskId) ?? "Task Story";
        subtitle = "Task -> Work -> Review story";
      } else if (ev.entityRefs.prNumber && ev.entityRefs.repositoryId) {
        key = `pr:${ev.entityRefs.repositoryId}#${ev.entityRefs.prNumber}`;
        kind = "pr";
        const repoName = repoTitleMap.get(ev.entityRefs.repositoryId) ?? "Repository";
        title = `${repoName} #${ev.entityRefs.prNumber}`;
        subtitle = "Pull request lifecycle";
      } else if (ev.entityRefs.milestoneId) {
        key = `milestone:${ev.entityRefs.milestoneId}`;
        kind = "milestone";
        title = milestoneTitleMap.get(ev.entityRefs.milestoneId) ?? "Learning Milestone";
        subtitle = "Skill milestone evidence";
      } else {
        key = `day:${dayKey}`;
        kind = "day";
        title = `Daily Stream · ${dayKey}`;
        subtitle = "Daily logs, blockers, and activity";
      }
    }

    const existing = groupMap.get(key);
    if (existing) {
      existing.events.push(ev);
      if (ev.occurredAt > existing.latestEventAt) existing.latestEventAt = ev.occurredAt;
      if (ev.occurredAt < existing.startedAt) existing.startedAt = ev.occurredAt;
    } else {
      groupMap.set(key, {
        key,
        kind,
        title,
        subtitle,
        status: ev.statusBadge,
        latestEventAt: ev.occurredAt,
        startedAt: ev.occurredAt,
        events: [ev],
      });
    }
  }

  const groups = Array.from(groupMap.values())
    .map((g) => ({
      ...g,
      // Inside a causal story, chronological order tells the cause-and-effect story clearly
      events:
        mode === "story"
          ? [...g.events].sort(
              (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()
            )
          : g.events,
    }))
    .sort((a, b) => new Date(b.latestEventAt).getTime() - new Date(a.latestEventAt).getTime());

  return {
    menteeId: params.menteeId,
    organizationId: params.organizationId,
    mode,
    groups,
    totalEvents,
    hasMore,
    nextCursor,
    filters: {
      repositories: Array.from(repoTitleMap.entries()).map(([id, fullName]) => ({ id, fullName })),
      tasks: Array.from(taskTitleMap.entries()).map(([id, title]) => ({ id, title })),
      blockers: Array.from(blockerTitleMap.entries()).map(([id, title]) => ({ id, title })),
      milestones: Array.from(milestoneTitleMap.entries()).map(([id, title]) => ({ id, title })),
    },
  };
}

export async function getDailyLogEvidencePicker(
  user: SessionUser,
  organizationId: string,
  dateKey: string,
  cohortId?: string | null
): Promise<DailyLogEvidencePickerResponse> {
  const access = await getActiveOrgAccess(user, organizationId);
  if (!access.allowed || access.role === "OBSERVER") {
    throw new Error("Unauthorized to access evidence picker.");
  }

  const baseDate = new Date(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(baseDate.getTime())) {
    throw new Error("Invalid date parameter.");
  }
  const windowStart = new Date(baseDate);
  windowStart.setUTCHours(windowStart.getUTCHours() - 12);
  const windowEnd = new Date(baseDate);
  windowEnd.setUTCHours(windowEnd.getUTCHours() + 36);

  const [ghAccount, selectedRepos] = await Promise.all([
    prisma.gitHubAccount.findFirst({
      where: { userId: user.id, connectionStatus: "CONNECTED" },
      select: { id: true },
    }),
    prisma.userRepository.findMany({
      where: { organizationId, userId: user.id },
      select: { repositoryId: true },
    }),
  ]);
  const selectedRepoIds = selectedRepos.map((r) => r.repositoryId);

  const [activities, assignments, blockers] = await Promise.all([
    ghAccount
      ? prisma.gitHubActivity.findMany({
          where: {
            organizationId,
            githubAccountId: ghAccount.id,
            isFixture: false,
            ...(selectedRepoIds.length > 0 ? { repositoryId: { in: selectedRepoIds } } : {}),
            occurredAt: { gte: windowStart, lte: windowEnd },
          },
          include: { repository: { select: { id: true, fullName: true } } },
          orderBy: { occurredAt: "desc" },
          take: 25,
        })
      : Promise.resolve([]),
    prisma.taskAssignment.findMany({
      where: {
        menteeId: user.id,
        task: {
          organizationId,
          isSelfTracked: false,
          archivedAt: null,
          ...(cohortId ? { OR: [{ cohortId: null }, { cohortId }] } : {}),
        },
        OR: [
          { status: { in: ["IN_PROGRESS", "SUBMITTED", "RESUBMITTED", "COMPLETED"] } },
          { completedAt: { gte: windowStart, lte: windowEnd } },
          { submissions: { some: { submittedAt: { gte: windowStart, lte: windowEnd } } } },
        ],
      },
      include: {
        task: { select: { id: true, title: true, repositoryId: true, externalIssueUrl: true } },
        submissions: { orderBy: { submittedAt: "desc" }, take: 1 },
      },
      orderBy: { assignedAt: "desc" },
      take: 15,
    }),
    prisma.blocker.findMany({
      where: {
        organizationId,
        menteeId: user.id,
        isSelfTracked: false,
        status: "RESOLVED",
        resolvedAt: { gte: windowStart, lte: windowEnd },
      },
      orderBy: { resolvedAt: "desc" },
      take: 15,
    }),
  ]);

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { slug: true },
  });
  const orgSlug = org?.slug || "";

  const githubChips: EvidencePickerChip[] = activities
    .filter((a) => Boolean(a.url))
    .map((a) => ({
      kind: "github",
      id: a.id,
      label: a.title.slice(0, 72),
      summaryLine: `- [${a.repository?.fullName || "GitHub"}] ${a.title}`,
      url: a.url as string,
      linkType: a.activityType.startsWith("PULL_REQUEST") ? "PR" : a.activityType,
      repositoryId: a.repositoryId,
      taskId: null,
      blockerId: null,
      milestoneId: null,
      githubActivityId: a.id,
      timestamp: a.occurredAt.toISOString(),
    }));

  const taskChips: EvidencePickerChip[] = assignments.map((asgn) => {
    const latestUrl =
      asgn.submissions[0]?.evidenceUrl ||
      asgn.task.externalIssueUrl ||
      `/org/${orgSlug}/student/tasks`;
    return {
      kind: "task",
      id: asgn.task.id,
      label: `Task: ${asgn.task.title.slice(0, 60)}`,
      summaryLine: `- [Task ${asgn.status}] ${asgn.task.title}`,
      url: latestUrl,
      linkType: "TASK",
      repositoryId: asgn.task.repositoryId,
      taskId: asgn.task.id,
      blockerId: null,
      milestoneId: null,
      githubActivityId: null,
      timestamp: (asgn.submissions[0]?.submittedAt ?? asgn.completedAt ?? asgn.assignedAt).toISOString(),
    };
  });

  const blockerChips: EvidencePickerChip[] = blockers.map((b) => ({
    kind: "blocker",
    id: b.id,
    label: `Resolved blocker: ${b.title.slice(0, 52)}`,
    summaryLine: `- [Unblocked] ${b.title}${b.response ? ` (${b.response.slice(0, 80)})` : ""}`,
    url: `/org/${orgSlug}/student/blockers`,
    linkType: "BLOCKER",
    repositoryId: null,
    taskId: b.source === "TASK" ? b.sourceId : null,
    blockerId: b.id,
    milestoneId: b.source === "LEARNING_MILESTONE" ? b.sourceId : null,
    githubActivityId: null,
    timestamp: (b.resolvedAt ?? b.updatedAt).toISOString(),
  }));

  return {
    date: dateKey,
    githubActivities: githubChips,
    tasksUpdated: taskChips,
    resolvedBlockers: blockerChips,
  };
}

export async function getVerifyContext(
  viewer: SessionUser,
  params: { organizationId: string; menteeId: string; dateKey: string }
): Promise<VerifyContextResponse> {
  const access = await getActiveOrgAccess(viewer, params.organizationId);
  if (
    !access.allowed ||
    (!access.isSuperAdmin && access.role !== "MENTOR" && access.role !== "ORG_ADMIN")
  ) {
    throw new Error("Only assigned mentors and organization admins can inspect verify context.");
  }

  const allowed = await canViewMenteeProgress(viewer, params.menteeId, params.organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to verify progress for this mentee.");
  }

  const targetDate = new Date(`${params.dateKey}T00:00:00.000Z`);
  if (Number.isNaN(targetDate.getTime())) {
    throw new Error("Invalid target date.");
  }
  const dayStart = new Date(targetDate);
  dayStart.setUTCHours(dayStart.getUTCHours() - 12);
  const dayEnd = new Date(targetDate);
  dayEnd.setUTCHours(dayEnd.getUTCHours() + 36);

  const weekStart = new Date(targetDate);
  weekStart.setUTCDate(weekStart.getUTCDate() - 6);

  const [activities, openBlockers, assignments] = await Promise.all([
    prisma.gitHubActivity.findMany({
      where: {
        organizationId: params.organizationId,
        isFixture: false,
        githubAccount: { userId: params.menteeId },
        occurredAt: { gte: weekStart, lte: dayEnd },
      },
      include: { repository: { select: { fullName: true } } },
      orderBy: { occurredAt: "desc" },
      take: 40,
    }),
    prisma.blocker.findMany({
      where: {
        organizationId: params.organizationId,
        menteeId: params.menteeId,
        isSelfTracked: false,
        status: { in: ["OPEN", "IN_PROGRESS", "REOPENED"] },
      },
      orderBy: [{ urgency: "desc" }, { createdAt: "asc" }],
      take: 15,
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId: params.menteeId,
        task: { organizationId: params.organizationId, isSelfTracked: false, archivedAt: null },
      },
      include: {
        task: { select: { id: true, title: true, externalIssueUrl: true } },
        submissions: { orderBy: { submittedAt: "desc" }, take: 1 },
      },
      orderBy: { assignedAt: "desc" },
      take: 15,
    }),
  ]);

  const candidatePrUrls = assignments.flatMap((a) => [
    a.task.externalIssueUrl,
    a.submissions[0]?.evidenceUrl ?? null,
  ]);
  const prStatusMap = await resolvePrStatusMap(params.organizationId, candidatePrUrls);

  const nowMs = Date.now();
  const dayActivities = activities
    .filter((a) => a.occurredAt >= dayStart && a.occurredAt <= dayEnd)
    .map((a) => ({
      id: a.id,
      activityType: a.activityType,
      title: a.title,
      url: a.url,
      occurredAt: a.occurredAt.toISOString(),
      repositoryFullName: a.repository?.fullName ?? null,
    }));

  const weekActivities = activities.map((a) => ({
    id: a.id,
    activityType: a.activityType,
    title: a.title,
    url: a.url,
    occurredAt: a.occurredAt.toISOString(),
    repositoryFullName: a.repository?.fullName ?? null,
  }));

  return {
    menteeId: params.menteeId,
    date: params.dateKey,
    dayActivities,
    weekActivities,
    openBlockers: openBlockers.map((b) => ({
      id: b.id,
      title: b.title,
      urgency: b.urgency,
      status: b.status,
      createdAt: b.createdAt.toISOString(),
      ageHours: Math.max(0, Math.round((nowMs - b.createdAt.getTime()) / (60 * 60 * 1000))),
    })),
    taskChanges: assignments.map((a) => {
      const subUrl = a.submissions[0]?.evidenceUrl ?? null;
      const prLiveStatus =
        (subUrl && prStatusMap[subUrl]) ||
        (a.task.externalIssueUrl && prStatusMap[a.task.externalIssueUrl]) ||
        null;
      return {
        assignmentId: a.id,
        taskId: a.task.id,
        title: a.task.title,
        status: a.status,
        externalIssueUrl: a.task.externalIssueUrl,
        prLiveStatus,
        latestSubmission: a.submissions[0]
          ? {
              id: a.submissions[0].id,
              notes: a.submissions[0].notes,
              evidenceUrl: a.submissions[0].evidenceUrl,
              submittedAt: a.submissions[0].submittedAt.toISOString(),
            }
          : null,
      };
    }),
  };
}

