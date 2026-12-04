import prisma from "@/lib/db";
import { canViewMenteeProgress, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { logAudit } from "@/lib/audit";
import { MeetingNoteStatus, TaskPriority } from "@prisma/client";
import { buildPrJourneys } from "./pr-lifecycle-service";
import type { CheckInBriefResponse, MeetingActionItemDto } from "./types";

function parseActionItems(
  actionItemsJson: unknown,
  actionItemsText: string | null | undefined,
  noteId: string
): MeetingActionItemDto[] {
  if (Array.isArray(actionItemsJson)) {
    return actionItemsJson
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item, idx) => ({
        id: typeof item.id === "string" && item.id ? item.id : `${noteId}_item_${idx + 1}`,
        text: typeof item.text === "string" ? item.text : String(item.text ?? ""),
        completed: Boolean(item.completed),
        convertedTaskId:
          typeof item.convertedTaskId === "string" && item.convertedTaskId
            ? item.convertedTaskId
            : null,
      }))
      .filter((item) => item.text.trim().length > 0);
  }
  if (!actionItemsText) return [];
  return actionItemsText
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s+/, "").trim())
    .filter(Boolean)
    .map((text, idx) => ({
      id: `${noteId}_line_${idx + 1}`,
      text,
      completed: false,
      convertedTaskId: null,
    }));
}

export async function getCheckInBrief(
  viewer: SessionUser,
  organizationId: string,
  menteeId: string
): Promise<CheckInBriefResponse> {
  const allowed = await canViewMenteeProgress(viewer, menteeId, organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to view 1:1 check-in brief for this mentee.");
  }

  const now = new Date();
  const [lastFinalized, upcomingNote] = await Promise.all([
    prisma.meetingNote.findFirst({
      where: { organizationId, menteeId, status: MeetingNoteStatus.FINALIZED },
      orderBy: { meetingDate: "desc" },
    }),
    prisma.meetingNote.findFirst({
      where: { organizationId, menteeId, status: MeetingNoteStatus.UPCOMING },
      include: { mentor: { select: { id: true, name: true } } },
      orderBy: { updatedAt: "desc" },
    }),
  ]);

  const since = lastFinalized
    ? lastFinalized.meetingDate
    : new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [
    completedTasks,
    assignments,
    activities,
    approvedMilestones,
    reports,
    activeBlockers,
    unacknowledgedFeedback,
  ] = await Promise.all([
    prisma.taskAssignment.findMany({
      where: {
        menteeId,
        status: "COMPLETED",
        completedAt: { gte: since, lte: now },
        task: { organizationId, isSelfTracked: false, archivedAt: null },
      },
      include: { task: { select: { id: true, title: true } } },
      orderBy: { completedAt: "desc" },
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId,
        task: { organizationId, isSelfTracked: false, archivedAt: null },
      },
      include: {
        task: { select: { id: true, title: true, externalIssueUrl: true, repositoryId: true } },
        submissions: { select: { evidenceUrl: true } },
      },
    }),
    prisma.gitHubActivity.findMany({
      where: {
        organizationId,
        isFixture: false,
        githubAccount: { userId: menteeId },
      },
      include: { repository: { select: { id: true, fullName: true } } },
      orderBy: { occurredAt: "desc" },
      take: 300,
    }),
    prisma.menteeMilestone.findMany({
      where: {
        menteeId,
        status: "APPROVED",
        reviewedAt: { gte: since, lte: now },
        milestone: { learningPath: { organizationId } },
      },
      include: { milestone: { select: { id: true, title: true } } },
      orderBy: { reviewedAt: "desc" },
    }),
    prisma.dailyReport.findMany({
      where: {
        organizationId,
        menteeId,
        isSelfTracked: false,
        status: { not: "DRAFT" },
        reportDate: { gte: since },
      },
      select: { id: true, reportDate: true, status: true, hoursSpent: true },
      orderBy: { reportDate: "desc" },
    }),
    prisma.blocker.findMany({
      where: {
        organizationId,
        menteeId,
        isSelfTracked: false,
        status: { in: ["OPEN", "IN_PROGRESS", "REOPENED"] },
      },
      orderBy: [{ urgency: "desc" }, { createdAt: "asc" }],
    }),
    prisma.feedback.findMany({
      where: {
        organizationId,
        menteeId,
        deletedAt: null,
        status: "PUBLISHED",
        acknowledgedAt: null,
        visibility: { in: ["PRIVATE_TO_MENTEE", "COHORT"] },
      },
      include: { author: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  const activitiesSince = activities.filter((a) => a.occurredAt >= since);
  const mergedPrs = activitiesSince
    .filter((a) => a.activityType === "PULL_REQUEST_MERGED")
    .map((a) => ({
      id: a.id,
      title: a.title,
      url: a.url,
      occurredAt: a.occurredAt.toISOString(),
    }));
  const openedPrs = activitiesSince
    .filter((a) => a.activityType === "PULL_REQUEST_OPENED")
    .map((a) => ({
      id: a.id,
      title: a.title,
      url: a.url,
      occurredAt: a.occurredAt.toISOString(),
    }));

  const journeys = buildPrJourneys({
    activities,
    assignments,
    milestones: [],
    now,
  });
  const staleOpenPrs = journeys
    .filter((j) => j.isStale)
    .map((j) => ({
      key: j.key,
      title: j.title,
      url: j.url,
      ageDays: j.ageDays,
    }));

  const blockedOrRevisionTasks = assignments
    .filter((a) => a.status === "BLOCKED" || a.status === "CHANGES_REQUESTED" || a.status === "OVERDUE")
    .map((a) => ({
      assignmentId: a.id,
      taskId: a.task.id,
      title: a.task.title,
      status: a.status,
    }));

  const changesRequestedReports = reports
    .filter((r) => r.status === "CHANGES_REQUESTED")
    .map((r) => ({
      id: r.id,
      reportDate: r.reportDate.toISOString().slice(0, 10),
    }));

  const totalHoursLogged =
    Math.round(reports.reduce((acc, r) => acc + (r.hoursSpent ?? 0), 0) * 10) / 10;

  const previousActionItems = lastFinalized
    ? parseActionItems(lastFinalized.actionItemsJson, lastFinalized.actionItems, lastFinalized.id)
    : [];

  return {
    menteeId,
    organizationId,
    since: since.toISOString(),
    until: now.toISOString(),
    shippedAndCompleted: {
      completedTasks: completedTasks.map((t) => ({
        assignmentId: t.id,
        taskId: t.task.id,
        title: t.task.title,
        completedAt: (t.completedAt ?? t.assignedAt).toISOString(),
      })),
      mergedPrs,
      openedPrs,
      approvedMilestones: approvedMilestones.map((m) => ({
        milestoneId: m.milestone.id,
        title: m.milestone.title,
        reviewedAt: (m.reviewedAt ?? m.updatedAt).toISOString(),
      })),
      nonDraftReportCount: reports.length,
      totalHoursLogged,
    },
    stuckAndNeedsHelp: {
      activeBlockers: activeBlockers.map((b) => ({
        id: b.id,
        title: b.title,
        urgency: b.urgency,
        status: b.status,
        ageHours: Math.max(0, Math.round((now.getTime() - b.createdAt.getTime()) / (60 * 60 * 1000))),
      })),
      blockedOrRevisionTasks,
      changesRequestedReports,
      staleOpenPrs,
    },
    unacknowledgedFeedback: unacknowledgedFeedback.map((fb) => ({
      id: fb.id,
      category: fb.category,
      content: fb.content,
      technicalStrengths: fb.technicalStrengths,
      areasForImprovement: fb.areasForImprovement,
      recommendations: fb.recommendations,
      createdAt: fb.createdAt.toISOString(),
      authorName: fb.author.name,
    })),
    previousActionItems,
    upcomingAgendaNote: upcomingNote
      ? {
          id: upcomingNote.id,
          meetingDate: upcomingNote.meetingDate.toISOString(),
          agenda: upcomingNote.agenda,
          actionItemsJson: parseActionItems(
            upcomingNote.actionItemsJson,
            upcomingNote.actionItems,
            upcomingNote.id
          ),
          nextMeetingAt: upcomingNote.nextMeetingAt
            ? upcomingNote.nextMeetingAt.toISOString()
            : null,
          agendaUpdatedAt: upcomingNote.agendaUpdatedAt
            ? upcomingNote.agendaUpdatedAt.toISOString()
            : null,
          mentor: upcomingNote.mentor,
        }
      : null,
  };
}

export async function updateCheckInAgenda(
  user: SessionUser,
  params: {
    organizationId: string;
    menteeId: string;
    cohortId?: string | null;
    agenda?: string | null;
    actionItems?: MeetingActionItemDto[];
    nextMeetingAt?: string | null;
    status?: "UPCOMING" | "FINALIZED";
    notes?: string;
  }
) {
  const allowed = await canViewMenteeProgress(user, params.menteeId, params.organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to update 1:1 agenda.");
  }

  const access = await getActiveOrgAccess(user, params.organizationId);
  const isMentorOrAdmin =
    access.isSuperAdmin || access.role === "MENTOR" || access.role === "ORG_ADMIN";

  if (!isMentorOrAdmin && params.status === "FINALIZED") {
    throw new Error("Only a mentor or organization admin can finalize a 1:1 meeting note.");
  }

  const upcoming = await prisma.meetingNote.findFirst({
    where: {
      organizationId: params.organizationId,
      menteeId: params.menteeId,
      status: MeetingNoteStatus.UPCOMING,
    },
    orderBy: { updatedAt: "desc" },
  });

  // Resolve a mentorId for newly created UPCOMING agenda notes when initiated by a mentee
  let mentorId = isMentorOrAdmin ? user.id : upcoming?.mentorId;
  let resolvedCohortId = params.cohortId ?? upcoming?.cohortId ?? null;
  if (!mentorId) {
    const enrollment = await prisma.cohortEnrollment.findFirst({
      where: {
        menteeId: params.menteeId,
        status: "ACTIVE",
        cohort: { organizationId: params.organizationId, status: "ACTIVE" },
      },
      include: {
        cohort: {
          include: {
            mentors: { take: 1, orderBy: { assignedAt: "asc" } },
          },
        },
      },
    });
    resolvedCohortId = resolvedCohortId ?? enrollment?.cohortId ?? null;
    mentorId = enrollment?.cohort.mentors[0]?.mentorId;
    if (!mentorId) {
      const orgAdmin = await prisma.organizationMembership.findFirst({
        where: { organizationId: params.organizationId, role: "ORG_ADMIN", status: "ACTIVE" },
        select: { userId: true },
      });
      mentorId = orgAdmin?.userId;
    }
    if (!mentorId) {
      throw new Error("No assigned mentor found for this mentee.");
    }
  }

  const actionItemsText = params.actionItems
    ? params.actionItems.map((i) => i.text).join("\n")
    : undefined;

  let saved;
  if (upcoming) {
    saved = await prisma.meetingNote.update({
      where: { id: upcoming.id },
      data: {
        ...(params.agenda !== undefined ? { agenda: params.agenda, agendaUpdatedById: user.id, agendaUpdatedAt: new Date() } : {}),
        ...(params.actionItems !== undefined
          ? { actionItemsJson: params.actionItems as unknown as object[], actionItems: actionItemsText }
          : {}),
        ...(isMentorOrAdmin && params.notes !== undefined ? { notes: params.notes } : {}),
        ...(isMentorOrAdmin && params.nextMeetingAt !== undefined
          ? { nextMeetingAt: params.nextMeetingAt ? new Date(params.nextMeetingAt) : null }
          : {}),
        ...(isMentorOrAdmin && params.status === "FINALIZED"
          ? {
              status: MeetingNoteStatus.FINALIZED,
              meetingDate: new Date(),
            }
          : {}),
      },
      include: { mentor: { select: { id: true, name: true } } },
    });
  } else {
    const nextStatus =
      isMentorOrAdmin && params.status === "FINALIZED"
        ? MeetingNoteStatus.FINALIZED
        : MeetingNoteStatus.UPCOMING;
    saved = await prisma.meetingNote.create({
      data: {
        organizationId: params.organizationId,
        cohortId: resolvedCohortId,
        menteeId: params.menteeId,
        mentorId,
        meetingDate: params.nextMeetingAt ? new Date(params.nextMeetingAt) : new Date(),
        status: nextStatus,
        agenda: params.agenda ?? null,
        notes: isMentorOrAdmin && params.notes ? params.notes : "",
        actionItems: actionItemsText ?? null,
        actionItemsJson: params.actionItems ? (params.actionItems as unknown as object[]) : undefined,
        agendaUpdatedById: user.id,
        agendaUpdatedAt: new Date(),
        nextMeetingAt: params.nextMeetingAt ? new Date(params.nextMeetingAt) : null,
      },
      include: { mentor: { select: { id: true, name: true } } },
    });
  }

  await logAudit({
    organizationId: params.organizationId,
    actorId: user.id,
    action: saved.status === "FINALIZED" ? "CHECKIN_NOTE_FINALIZED" : "CHECKIN_AGENDA_UPDATED",
    targetType: "MeetingNote",
    targetId: saved.id,
    metadata: { menteeId: params.menteeId },
  });

  return saved;
}

export async function convertMeetingActionItemToTask(
  user: SessionUser,
  noteId: string,
  input: {
    actionItemId: string;
    title?: string;
    priority?: TaskPriority;
    dueAt?: string | null;
    cohortId?: string | null;
  }
) {
  const note = await prisma.meetingNote.findUnique({ where: { id: noteId } });
  if (!note) throw new Error("Meeting note not found.");

  const access = await getActiveOrgAccess(user, note.organizationId);
  const isMentorOrAdmin =
    access.isSuperAdmin || access.role === "MENTOR" || access.role === "ORG_ADMIN";
  if (!isMentorOrAdmin) {
    throw new Error("Only mentors and organization admins can convert action items into tasks.");
  }

  const allowed = await canViewMenteeProgress(user, note.menteeId, note.organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to manage action items for this mentee.");
  }

  const items = parseActionItems(note.actionItemsJson, note.actionItems, note.id);
  const targetIndex = items.findIndex((item) => item.id === input.actionItemId);
  if (targetIndex === -1) {
    throw new Error("Action item not found on this meeting note.");
  }
  const targetItem = items[targetIndex];
  if (targetItem.convertedTaskId) {
    throw new Error("This action item has already been converted to a task.");
  }

  const resolvedTitle = (input.title?.trim() || targetItem.text).slice(0, 200);
  const resolvedCohortId = input.cohortId ?? note.cohortId ?? null;

  const result = await prisma.$transaction(async (tx) => {
    const task = await tx.task.create({
      data: {
        organizationId: note.organizationId,
        cohortId: resolvedCohortId,
        isSelfTracked: false,
        title: resolvedTitle,
        description: `Converted from 1:1 action item: ${targetItem.text}`,
        priority: input.priority ?? TaskPriority.NORMAL,
        category: "1:1 Action Item",
        createdById: user.id,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        assignments: {
          create: {
            menteeId: note.menteeId,
            assignedById: user.id,
          },
        },
      },
      include: { assignments: true },
    });

    const updatedItems = items.map((it, idx) =>
      idx === targetIndex ? { ...it, convertedTaskId: task.id } : it
    );

    await tx.meetingNote.update({
      where: { id: note.id },
      data: { actionItemsJson: updatedItems as unknown as object[] },
    });

    return { task, updatedItems };
  });

  await logAudit({
    organizationId: note.organizationId,
    actorId: user.id,
    action: "MEETING_ACTION_CONVERTED_TO_TASK",
    targetType: "Task",
    targetId: result.task.id,
    metadata: { noteId: note.id, menteeId: note.menteeId, actionItemId: input.actionItemId },
  });

  return result;
}

