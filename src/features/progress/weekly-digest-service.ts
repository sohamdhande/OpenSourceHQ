import prisma from "@/lib/db";
import { getAccessibleActiveCohortIds, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import { escapeHtml, renderEmailCard } from "@/lib/email/evaluation-mailer";
import { resolveWeeklyDigestAdapter } from "@/lib/email/weekly-digest-adapter";
import { logAudit } from "@/lib/audit";
import { DigestRoleScope } from "@prisma/client";
import type { WeeklyDigestPayload } from "./types";

export function resolveWeekWindow(weekStartKey?: string | null): {
  weekStartKey: string;
  weekEndKey: string;
  startUtc: Date;
  endUtc: Date;
} {
  const baseKey =
    weekStartKey && /^\d{4}-\d{2}-\d{2}$/.test(weekStartKey)
      ? weekStartKey
      : (() => {
          const todayKey = getDateKeyInTimeZone(new Date(), APP_TIMEZONE);
          const dt = new Date(`${todayKey}T00:00:00.000Z`);
          const day = dt.getUTCDay();
          const diff = day === 0 ? -6 : 1 - day;
          dt.setUTCDate(dt.getUTCDate() + diff);
          return dt.toISOString().slice(0, 10);
        })();

  const startUtc = new Date(`${baseKey}T00:00:00.000Z`);
  const endUtc = new Date(startUtc);
  endUtc.setUTCDate(endUtc.getUTCDate() + 6);
  endUtc.setUTCHours(23, 59, 59, 999);
  const weekEndKey = endUtc.toISOString().slice(0, 10);

  return { weekStartKey: baseKey, weekEndKey, startUtc, endUtc };
}

export async function buildWeeklyDigestPayload(
  user: SessionUser,
  organizationId: string,
  requestedRoleScope?: DigestRoleScope,
  weekStartKey?: string | null
): Promise<WeeklyDigestPayload> {
  const access = await getActiveOrgAccess(user, organizationId);
  if (!access.allowed || access.role === "OBSERVER") {
    throw new Error("Unauthorized to generate weekly digest.");
  }

  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true },
  });

  const roleScope: DigestRoleScope =
    requestedRoleScope ??
    (access.role === "MENTEE" ? DigestRoleScope.MENTEE : DigestRoleScope.MENTOR);

  if (access.role === "MENTEE" && roleScope !== DigestRoleScope.MENTEE) {
    throw new Error("Mentees can only generate mentee weekly digests.");
  }

  const window = resolveWeekWindow(weekStartKey);

  if (roleScope === DigestRoleScope.MENTEE) {
    const [reports, completedTasks, upcomingTasks, activities, resolvedBlockers, approvedMilestones] =
      await Promise.all([
        prisma.dailyReport.findMany({
          where: {
            organizationId,
            menteeId: user.id,
            isSelfTracked: false,
            status: { not: "DRAFT" },
            reportDate: { gte: window.startUtc, lte: window.endUtc },
          },
          select: { id: true, reportDate: true, hoursSpent: true, status: true },
        }),
        prisma.taskAssignment.findMany({
          where: {
            menteeId: user.id,
            status: "COMPLETED",
            completedAt: { gte: window.startUtc, lte: window.endUtc },
            task: { organizationId, isSelfTracked: false, archivedAt: null },
          },
          include: { task: { select: { title: true } } },
        }),
        prisma.taskAssignment.findMany({
          where: {
            menteeId: user.id,
            status: { in: ["TODO", "IN_PROGRESS", "CHANGES_REQUESTED", "OVERDUE"] },
            task: { organizationId, isSelfTracked: false, archivedAt: null },
          },
          include: { task: { select: { title: true, dueAt: true } } },
          take: 5,
        }),
        prisma.gitHubActivity.findMany({
          where: {
            organizationId,
            isFixture: false,
            githubAccount: { userId: user.id },
            occurredAt: { gte: window.startUtc, lte: window.endUtc },
          },
          select: { activityType: true, title: true },
        }),
        prisma.blocker.count({
          where: {
            organizationId,
            menteeId: user.id,
            isSelfTracked: false,
            status: "RESOLVED",
            resolvedAt: { gte: window.startUtc, lte: window.endUtc },
          },
        }),
        prisma.menteeMilestone.count({
          where: {
            menteeId: user.id,
            status: "APPROVED",
            reviewedAt: { gte: window.startUtc, lte: window.endUtc },
            milestone: { learningPath: { organizationId } },
          },
        }),
      ]);

    const prsMerged = activities.filter((a) => a.activityType === "PULL_REQUEST_MERGED").length;
    const prsOpened = activities.filter((a) => a.activityType === "PULL_REQUEST_OPENED").length;
    const reviewsGiven = activities.filter((a) => a.activityType === "REVIEW_SUBMITTED").length;
    const hoursLogged = Math.round(reports.reduce((s, r) => s + (r.hoursSpent ?? 0), 0) * 10) / 10;

    const highlights: string[] = [
      `Logged ${reports.length} daily report${reports.length === 1 ? "" : "s"} (${hoursLogged}h recorded).`,
      `Shipped ${prsMerged} merged PR${prsMerged === 1 ? "" : "s"}, opened ${prsOpened} PR${prsOpened === 1 ? "" : "s"}, and submitted ${reviewsGiven} peer review${reviewsGiven === 1 ? "" : "s"}.`,
      `Completed ${completedTasks.length} task${completedTasks.length === 1 ? "" : "s"}, cleared ${resolvedBlockers} blocker${resolvedBlockers === 1 ? "" : "s"}, and earned ${approvedMilestones} milestone approval${approvedMilestones === 1 ? "" : "s"}.`,
    ];

    const actionItems: string[] = [];
    const changesRequested = reports.filter((r) => r.status === "CHANGES_REQUESTED").length;
    if (changesRequested > 0) {
      actionItems.push(`Revise and resubmit ${changesRequested} report(s) flagged by your mentor.`);
    }
    for (const ut of upcomingTasks) {
      actionItems.push(
        `Continue task: ${ut.task.title}${ut.task.dueAt ? ` (due ${ut.task.dueAt.toISOString().slice(0, 10)})` : ""}`
      );
    }
    if (actionItems.length === 0) {
      actionItems.push("Keep your daily check-in cadence and pick up your next cohort milestone.");
    }

    return {
      roleScope: "MENTEE",
      weekStartKey: window.weekStartKey,
      weekEndKey: window.weekEndKey,
      organizationName: org.name,
      recipientName: user.name,
      metrics: {
        logsSubmitted: reports.length,
        hoursLogged,
        prsMerged,
        prsOpened,
        reviewsGiven,
        tasksCompleted: completedTasks.length,
        blockersResolved: resolvedBlockers,
        milestonesApproved: approvedMilestones,
      },
      highlights,
      actionItems,
    };
  }

  // MENTOR / ORG_ADMIN weekly cohort wrap-up
  const cohortIds = await getAccessibleActiveCohortIds(user, organizationId);
  const enrollments = cohortIds.length
    ? await prisma.cohortEnrollment.findMany({
        where: { cohortId: { in: cohortIds }, status: "ACTIVE" },
        select: { menteeId: true },
      })
    : [];
  const menteeIds = [...new Set(enrollments.map((e) => e.menteeId))];

  const [reports, pendingReports, openBlockers, prsMerged, completedTasks] = menteeIds.length
    ? await Promise.all([
        prisma.dailyReport.count({
          where: {
            organizationId,
            cohortId: { in: cohortIds },
            menteeId: { in: menteeIds },
            isSelfTracked: false,
            status: { not: "DRAFT" },
            reportDate: { gte: window.startUtc, lte: window.endUtc },
          },
        }),
        prisma.dailyReport.count({
          where: {
            organizationId,
            cohortId: { in: cohortIds },
            menteeId: { in: menteeIds },
            isSelfTracked: false,
            status: { in: ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW"] },
          },
        }),
        prisma.blocker.count({
          where: {
            organizationId,
            menteeId: { in: menteeIds },
            isSelfTracked: false,
            status: { in: ["OPEN", "IN_PROGRESS", "REOPENED"] },
          },
        }),
        prisma.gitHubActivity.count({
          where: {
            organizationId,
            isFixture: false,
            githubAccount: { userId: { in: menteeIds } },
            activityType: "PULL_REQUEST_MERGED",
            occurredAt: { gte: window.startUtc, lte: window.endUtc },
          },
        }),
        prisma.taskAssignment.count({
          where: {
            menteeId: { in: menteeIds },
            status: "COMPLETED",
            completedAt: { gte: window.startUtc, lte: window.endUtc },
            task: { organizationId, isSelfTracked: false },
          },
        }),
      ])
    : [0, 0, 0, 0, 0];

  const highlights = [
    `Supervised ${menteeIds.length} active mentee${menteeIds.length === 1 ? "" : "s"} across ${cohortIds.length} cohort${cohortIds.length === 1 ? "" : "s"}.`,
    `Cohort logged ${reports} daily reports, merged ${prsMerged} PRs, and completed ${completedTasks} tasks this week.`,
  ];
  const actionItems = [
    pendingReports > 0
      ? `Review ${pendingReports} pending daily report${pendingReports === 1 ? "" : "s"}.`
      : "All daily reports are currently reviewed.",
    openBlockers > 0
      ? `Follow up on ${openBlockers} open blocker${openBlockers === 1 ? "" : "s"}.`
      : "Zero open blockers across supervised cohorts.",
  ];

  return {
    roleScope: "MENTOR",
    weekStartKey: window.weekStartKey,
    weekEndKey: window.weekEndKey,
    organizationName: org.name,
    recipientName: user.name,
    metrics: {
      activeMentees: menteeIds.length,
      reportsSubmitted: reports,
      prsMerged,
      tasksCompleted: completedTasks,
      pendingReports,
      openBlockers,
    },
    highlights,
    actionItems,
  };
}

export function renderWeeklyDigestContent(
  payload: WeeklyDigestPayload,
  appBaseUrl: string,
  orgSlug: string
): { subject: string; text: string; html: string } {
  const subject = `[${payload.organizationName}] Weekly Progress Wrap-Up (${payload.weekStartKey} – ${payload.weekEndKey})`;
  const text = [
    `Hi ${payload.recipientName},`,
    "",
    `Weekly Progress Digest (${payload.weekStartKey} to ${payload.weekEndKey}) — ${payload.organizationName}`,
    "",
    "Highlights:",
    ...payload.highlights.map((h) => `- ${h}`),
    "",
    "Next Actions:",
    ...payload.actionItems.map((a) => `- ${a}`),
  ].join("\n");

  const bodyHtml = [
    `<p style="margin:0 0 10px 0;"><strong>Highlights</strong></p>`,
    `<ul style="margin:0 0 14px 18px;padding:0;">${payload.highlights
      .map((h) => `<li style="margin-bottom:4px;">${escapeHtml(h)}</li>`)
      .join("")}</ul>`,
    `<p style="margin:0 0 10px 0;"><strong>Next Actions</strong></p>`,
    `<ul style="margin:0 0 0 18px;padding:0;">${payload.actionItems
      .map((a) => `<li style="margin-bottom:4px;">${escapeHtml(a)}</li>`)
      .join("")}</ul>`,
  ].join("");

  const targetPath =
    payload.roleScope === "MENTEE"
      ? `/org/${orgSlug}/student/progress`
      : `/org/${orgSlug}/mentor/mentees`;

  const html = renderEmailCard({
    heading: "Weekly Progress Wrap-Up",
    summaryLine: `${payload.organizationName} · ${payload.weekStartKey} to ${payload.weekEndKey}`,
    bodyHtml,
    ctaLabel: "Open Progress Hub",
    ctaUrl: `${appBaseUrl}${targetPath}`,
  });

  return { subject, text, html };
}

export async function getWeeklyDigestOverview(
  user: SessionUser,
  organizationId: string,
  requestedRoleScope?: DigestRoleScope,
  weekStartKey?: string | null
) {
  const payload = await buildWeeklyDigestPayload(
    user,
    organizationId,
    requestedRoleScope,
    weekStartKey
  );
  const deliveries = await prisma.weeklyDigestDelivery.findMany({
    where: { organizationId, userId: user.id },
    orderBy: { weekStartKey: "desc" },
    take: 8,
  });
  return {
    payload,
    deliveries: deliveries.map((d) => ({
      id: d.id,
      roleScope: d.roleScope,
      weekStartKey: d.weekStartKey,
      weekEndKey: d.weekEndKey,
      status: d.status,
      provider: d.provider,
      subject: d.subject,
      renderedText: d.renderedText,
      errorMessage: d.errorMessage,
      sentAt: d.sentAt ? d.sentAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
    })),
  };
}

export async function dispatchWeeklyDigest(
  user: SessionUser,
  input: {
    organizationId: string;
    weekStartKey?: string | null;
    roleScope?: DigestRoleScope;
  }
) {
  const payload = await buildWeeklyDigestPayload(
    user,
    input.organizationId,
    input.roleScope,
    input.weekStartKey
  );

  const [org, pref] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: input.organizationId },
      select: { slug: true, settings: true },
    }),
    prisma.notificationPreference.findUnique({
      where: { userId: user.id },
      select: { emailOnWeeklyDigest: true },
    }),
  ]);

  const emailEnabled = pref?.emailOnWeeklyDigest !== false;
  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const rendered = renderWeeklyDigestContent(payload, appBaseUrl, org.slug);
  const adapter = resolveWeeklyDigestAdapter(org.settings, emailEnabled);
  const result = await adapter.send({
    organizationId: input.organizationId,
    to: user.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });

  const roleScopeEnum =
    payload.roleScope === "MENTEE" ? DigestRoleScope.MENTEE : DigestRoleScope.MENTOR;

  const saved = await prisma.weeklyDigestDelivery.upsert({
    where: {
      organizationId_userId_roleScope_weekStartKey: {
        organizationId: input.organizationId,
        userId: user.id,
        roleScope: roleScopeEnum,
        weekStartKey: payload.weekStartKey,
      },
    },
    update: {
      status: result.status,
      provider: result.provider,
      recipientEmail: user.email,
      subject: rendered.subject,
      renderedText: rendered.text,
      renderedHtml: rendered.html,
      payloadJson: payload as unknown as object,
      errorMessage: result.errorMessage,
      sentAt: result.sentAt,
    },
    create: {
      organizationId: input.organizationId,
      userId: user.id,
      roleScope: roleScopeEnum,
      weekStartKey: payload.weekStartKey,
      weekEndKey: payload.weekEndKey,
      status: result.status,
      provider: result.provider,
      recipientEmail: user.email,
      subject: rendered.subject,
      renderedText: rendered.text,
      renderedHtml: rendered.html,
      payloadJson: payload as unknown as object,
      errorMessage: result.errorMessage,
      sentAt: result.sentAt,
    },
  });

  await logAudit({
    organizationId: input.organizationId,
    actorId: user.id,
    action: "WEEKLY_DIGEST_DISPATCHED",
    targetType: "WeeklyDigestDelivery",
    targetId: saved.id,
    metadata: {
      roleScope: roleScopeEnum,
      weekStartKey: payload.weekStartKey,
      status: result.status,
      provider: result.provider,
    },
  });

  return {
    payload,
    delivery: {
      id: saved.id,
      roleScope: saved.roleScope,
      weekStartKey: saved.weekStartKey,
      weekEndKey: saved.weekEndKey,
      status: saved.status,
      provider: saved.provider,
      subject: saved.subject,
      renderedText: saved.renderedText,
      errorMessage: saved.errorMessage,
      sentAt: saved.sentAt ? saved.sentAt.toISOString() : null,
      createdAt: saved.createdAt.toISOString(),
    },
  };
}

