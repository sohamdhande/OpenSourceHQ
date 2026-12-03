import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { isOrgGmailConnected } from "@/lib/email/evaluation-mailer";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import { isAuthorizedCronRequest } from "@/server/auth/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface PendingReminder {
  organizationId: string;
  userId: string;
  userEmail: string;
  type: string;
  title: string;
  body: string;
  targetUrl: string;
  dedupeKey: string;
  sendEmail: boolean;
}

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (!isAuthorizedCronRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const now = new Date();
  await prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } });
  const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const organizations = await prisma.organization.findMany({
    where: { archivedAt: null },
    select: { id: true, slug: true, name: true, timezone: true, settings: true },
  });

  let notificationsCreated = 0;
  let emailsSent = 0;

  for (const org of organizations) {
    const gmailConnected = isOrgGmailConnected(org.settings);
    const todayKey = getDateKeyInTimeZone(now, APP_TIMEZONE);
    const pending: PendingReminder[] = [];

    const [enrollments, todayReports, dueAssignments, upcomingEvents] = await Promise.all([
      prisma.cohortEnrollment.findMany({
        where: { status: "ACTIVE", cohort: { organizationId: org.id, status: "ACTIVE" }, mentee: { status: "ACTIVE" } },
        include: { mentee: { select: { id: true, email: true, notificationPref: true } } },
      }),
      prisma.dailyReport.findMany({
        where: { organizationId: org.id, isSelfTracked: false, reportDate: new Date(`${todayKey}T00:00:00.000Z`) },
        select: { menteeId: true },
      }),
      prisma.taskAssignment.findMany({
        where: {
          status: { in: ["TODO", "IN_PROGRESS", "CHANGES_REQUESTED"] },
          task: { organizationId: org.id, isSelfTracked: false, archivedAt: null, dueAt: { gte: now, lte: next24h } },
        },
        include: {
          task: { select: { title: true } },
          mentee: { select: { id: true, email: true, notificationPref: true } },
        },
      }),
      prisma.event.findMany({
        where: { organizationId: org.id, startsAt: { gte: now, lte: next24h } },
        select: { id: true, title: true, cohortId: true },
      }),
    ]);

    const reportedIds = new Set(todayReports.map((r) => r.menteeId));
    const seenMenteeIds = new Set<string>();
    for (const enrollment of enrollments) {
      if (seenMenteeIds.has(enrollment.menteeId) || reportedIds.has(enrollment.menteeId)) continue;
      seenMenteeIds.add(enrollment.menteeId);
      const prefs = enrollment.mentee.notificationPref;
      if (prefs && !prefs.inAppNotifications) continue;
      pending.push({
        organizationId: org.id,
        userId: enrollment.menteeId,
        userEmail: enrollment.mentee.email,
        type: "DAILY_REPORT_REMINDER",
        title: "Daily report reminder",
        body: `Don't forget to log your daily progress report for ${todayKey} in ${org.name}.`,
        targetUrl: `/org/${org.slug}/student/daily-log`,
        dedupeKey: `reminder:report:${org.id}:${enrollment.menteeId}:${todayKey}`,
        sendEmail: prefs?.emailOnReportReview ?? true,
      });
    }

    for (const assignment of dueAssignments) {
      const prefs = assignment.mentee.notificationPref;
      if (prefs && !prefs.inAppNotifications) continue;
      pending.push({
        organizationId: org.id,
        userId: assignment.menteeId,
        userEmail: assignment.mentee.email,
        type: "TASK_DEADLINE_REMINDER",
        title: `Task due soon: ${assignment.task.title}`,
        body: `"${assignment.task.title}" is due within the next 24 hours.`,
        targetUrl: `/org/${org.slug}/student/tasks`,
        dedupeKey: `reminder:task:${assignment.id}:${todayKey}`,
        sendEmail: prefs?.emailOnTaskAssignment ?? true,
      });
    }

    if (upcomingEvents.length > 0) {
      const orgMentees = await prisma.organizationMembership.findMany({
        where: { organizationId: org.id, status: "ACTIVE", role: "MENTEE" },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              notificationPref: true,
              cohortEnrollments: { where: { status: "ACTIVE" }, select: { cohortId: true } },
            },
          },
        },
      });
      for (const event of upcomingEvents) {
        for (const m of orgMentees) {
          if (event.cohortId && !m.user.cohortEnrollments.some((e) => e.cohortId === event.cohortId)) continue;
          const prefs = m.user.notificationPref;
          if (prefs && !prefs.inAppNotifications) continue;
          pending.push({
            organizationId: org.id,
            userId: m.userId,
            userEmail: m.user.email,
            type: "EVENT_REMINDER",
            title: `Upcoming event: ${event.title}`,
            body: `"${event.title}" starts within the next 24 hours.`,
            targetUrl: `/org/${org.slug}/student/events`,
            dedupeKey: `reminder:event:${event.id}:${m.userId}`,
            sendEmail: prefs?.emailOnAnnouncement ?? true,
          });
        }
      }
    }

    if (pending.length === 0) continue;

    const existingKeys = new Set(
      (
        await prisma.notification.findMany({
          where: { dedupeKey: { in: pending.map((p) => p.dedupeKey) } },
          select: { dedupeKey: true },
        })
      ).map((n) => n.dedupeKey)
    );
    const fresh = pending.filter((p) => !existingKeys.has(p.dedupeKey));
    if (fresh.length === 0) continue;

    const inserted = await prisma.notification.createMany({
      data: fresh.map((p) => ({
        organizationId: p.organizationId,
        userId: p.userId,
        type: p.type,
        title: p.title,
        body: p.body,
        targetUrl: p.targetUrl,
        dedupeKey: p.dedupeKey,
      })),
      skipDuplicates: true,
    });
    notificationsCreated += inserted.count;

    if (gmailConnected) {
      const results = await Promise.allSettled(
        fresh
          .filter((p) => p.sendEmail)
          .map((p) =>
            sendGmailMessage({
              orgId: org.id,
              to: p.userEmail,
              subject: `[OpenSourceHQ] ${p.title}`,
              html: `<p>${p.body}</p>`,
            })
          )
      );
      emailsSent += results.filter((r) => r.status === "fulfilled").length;
    }
  }

  return NextResponse.json({
    success: true,
    organizationsChecked: organizations.length,
    notificationsCreated,
    emailsSent,
  });
}
