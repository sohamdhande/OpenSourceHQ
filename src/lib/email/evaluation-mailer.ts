import prisma from "@/lib/db";
import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { APP_TIMEZONE, formatDateTimeInTimeZone } from "@/lib/timezone";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isOrgGmailConnected(settings: unknown): boolean {
  const s = (settings as Record<string, unknown> | null) || {};
  const gmail = s.gmail as { connected?: boolean; needsReconnect?: boolean } | undefined;
  return Boolean(gmail?.connected && !gmail?.needsReconnect);
}

export function renderEmailCard(params: {
  heading: string;
  summaryLine?: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px 24px; background-color: #0b0f19; color: #f8fafc; border-radius: 12px; border: 1px solid #1e293b;">
      <h2 style="color: #38bdf8; margin: 0 0 8px 0;">${escapeHtml(params.heading)}</h2>
      ${params.summaryLine ? `<p style="color: #94a3b8; font-size: 13px; margin: 0 0 18px 0;">${escapeHtml(params.summaryLine)}</p>` : ""}
      <div style="background-color: #111827; border: 1px solid #1e293b; border-radius: 10px; padding: 16px; font-size: 13px; line-height: 1.6; color: #e2e8f0;">
        ${params.bodyHtml}
      </div>
      ${params.ctaLabel && params.ctaUrl
      ? `<div style="text-align: center; margin: 24px 0 8px 0;">
              <a href="${params.ctaUrl}" style="display: inline-block; background-color: #0284c7; color: #ffffff; text-decoration: none; padding: 11px 24px; border-radius: 8px; font-size: 13px; font-weight: 600;">
                ${escapeHtml(params.ctaLabel)}
              </a>
            </div>`
      : ""
    }
      ${params.footerNote ? `<p style="font-size: 12px; color: #64748b; margin-top: 16px;">${escapeHtml(params.footerNote)}</p>` : ""}
    </div>
  `;
}

async function sendEvaluationEmail(params: {
  organizationId: string;
  menteeId: string;
  preferenceKey: "emailOnFeedback" | "emailOnTaskAssignment" | "emailOnReportReview" | "emailOnAnnouncement";
  subjectPrefix: string;
  heading: string;
  summaryLine: string;
  bodyText: string;
  ctaLabel: string;
  ctaPath: string;
}): Promise<void> {
  const [org, mentee] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: params.organizationId },
      select: { name: true, slug: true, settings: true },
    }),
    prisma.user.findUnique({
      where: { id: params.menteeId },
      select: { id: true, name: true, email: true, status: true, notificationPref: true },
    }),
  ]);

  if (!org || !mentee || mentee.status !== "ACTIVE") return;

  const pref = mentee.notificationPref;
  if (pref && pref[params.preferenceKey] === false) return;

  if (!isOrgGmailConnected(org.settings)) {
    if (process.env.NODE_ENV !== "production") {
      console.log(
        `[Evaluation Mailer (Simulated)] To: ${mentee.email} | Subject: [${org.name}] ${params.subjectPrefix}`
      );
    }
    return;
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://org.nstsdc.org";
  const ctaUrl = `${appUrl}/org/${org.slug}${params.ctaPath}`;
  const html = renderEmailCard({
    heading: params.heading,
    summaryLine: params.summaryLine,
    bodyHtml: escapeHtml(params.bodyText).replace(/\n/g, "<br/>"),
    ctaLabel: params.ctaLabel,
    ctaUrl,
  });

  await sendGmailMessage({
    orgId: params.organizationId,
    to: mentee.email,
    subject: `[${org.name}] ${params.subjectPrefix}`,
    html,
  });
}

export async function notifyMenteeOfFeedbackEmail(params: {
  organizationId: string;
  menteeId: string;
  mentorName: string;
  category: string;
  content: string;
  recommendations?: string | null;
}) {
  const body = params.recommendations
    ? `${params.content}\n\nRecommendations:\n${params.recommendations}`
    : params.content;

  await sendEvaluationEmail({
    organizationId: params.organizationId,
    menteeId: params.menteeId,
    preferenceKey: "emailOnFeedback",
    subjectPrefix: `New ${params.category.toLowerCase()} evaluation from ${params.mentorName}`,
    heading: "Mentorship Evaluation Published",
    summaryLine: `${params.mentorName} published a ${params.category.toLowerCase()} evaluation for you.`,
    bodyText: body,
    ctaLabel: "View & Acknowledge Evaluation",
    ctaPath: "/student/feedback",
  });
}

export async function notifyMenteeOfTaskReviewEmail(params: {
  organizationId: string;
  menteeId: string;
  reviewerName: string;
  taskTitle: string;
  decision: "ACCEPTED" | "CHANGES_REQUESTED";
  comment: string;
}) {
  const isAccepted = params.decision === "ACCEPTED";
  await sendEvaluationEmail({
    organizationId: params.organizationId,
    menteeId: params.menteeId,
    preferenceKey: "emailOnTaskAssignment",
    subjectPrefix: isAccepted
      ? `Task accepted: ${params.taskTitle}`
      : `Changes requested on task: ${params.taskTitle}`,
    heading: isAccepted ? "Task Submission Accepted" : "Changes Requested on Task",
    summaryLine: `${params.reviewerName} evaluated your submission for "${params.taskTitle}".`,
    bodyText: params.comment,
    ctaLabel: "Open Task Workspace",
    ctaPath: "/student/tasks",
  });
}

export async function notifyMenteeOfReportReviewEmail(params: {
  organizationId: string;
  menteeId: string;
  reviewerName: string;
  reportDate: Date;
  decision: "REVIEWED" | "CHANGES_REQUESTED";
  comment: string;
}) {
  const dateLabel = formatDateTimeInTimeZone(params.reportDate, APP_TIMEZONE);
  const isReviewed = params.decision === "REVIEWED";
  await sendEvaluationEmail({
    organizationId: params.organizationId,
    menteeId: params.menteeId,
    preferenceKey: "emailOnReportReview",
    subjectPrefix: isReviewed
      ? `Daily report reviewed (${dateLabel})`
      : `Changes requested on daily report (${dateLabel})`,
    heading: isReviewed ? "Daily Report Reviewed" : "Changes Requested on Daily Report",
    summaryLine: `${params.reviewerName} reviewed your daily report for ${dateLabel}.`,
    bodyText: params.comment,
    ctaLabel: isReviewed ? "View Report History" : "Update Daily Report",
    ctaPath: isReviewed ? "/student/reports" : "/student/daily-log",
  });
}

export async function notifyMenteesOfTaskAssignedEmail(params: {
  organizationId: string;
  menteeIds: string[];
  assignerName: string;
  taskTitle: string;
  description: string;
  priority: string;
  dueAt?: Date | null;
}) {
  const dueLine = params.dueAt ? `\nDue: ${formatDateTimeInTimeZone(params.dueAt, APP_TIMEZONE)}` : "";
  await Promise.allSettled(
    params.menteeIds.map((menteeId) =>
      sendEvaluationEmail({
        organizationId: params.organizationId,
        menteeId,
        preferenceKey: "emailOnTaskAssignment",
        subjectPrefix: `New task assigned: ${params.taskTitle}`,
        heading: "New Mentorship Task Assigned",
        summaryLine: `${params.assignerName} assigned you a ${params.priority.toLowerCase()} priority task.${dueLine}`,
        bodyText: params.description,
        ctaLabel: "View Task in OpenSourceHQ",
        ctaPath: "/student/tasks",
      })
    )
  );
}

export async function notifyMenteesOfEventScheduledEmail(params: {
  organizationId: string;
  menteeIds: string[];
  organizerName: string;
  title: string;
  description?: string | null;
  startsAt: Date;
  endsAt: Date;
  location?: string | null;
  meetingUrl?: string | null;
}) {
  const details = [
    `When: ${formatDateTimeInTimeZone(params.startsAt, APP_TIMEZONE)} – ${formatDateTimeInTimeZone(params.endsAt, APP_TIMEZONE)}`,
    params.location ? `Location: ${params.location}` : null,
    params.meetingUrl ? `Meeting Link: ${params.meetingUrl}` : null,
    params.description ? `\n${params.description}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  await Promise.allSettled(
    params.menteeIds.map((menteeId) =>
      sendEvaluationEmail({
        organizationId: params.organizationId,
        menteeId,
        preferenceKey: "emailOnAnnouncement",
        subjectPrefix: `Event scheduled: ${params.title}`,
        heading: params.title,
        summaryLine: `Scheduled by ${params.organizerName}.`,
        bodyText: details,
        ctaLabel: params.meetingUrl ? "View Event & Join Link" : "View Event in OpenSourceHQ",
        ctaPath: "/student/events",
      })
    )
  );
}

export async function notifyRecipientsOfAnnouncementEmail(params: {
  organizationId: string;
  recipients: Array<{ userId: string; role: string }>;
  authorName: string;
  title: string;
  body: string;
  cohortName?: string | null;
}) {
  const scopeLabel = params.cohortName ? `Cohort: ${params.cohortName}` : "Organization-wide announcement";

  await Promise.allSettled(
    params.recipients.map((recipient) => {
      const rolePath =
        recipient.role === "ORG_ADMIN"
          ? "/admin"
          : recipient.role === "MENTOR"
            ? "/mentor"
            : recipient.role === "OBSERVER"
              ? "/observer"
              : "/student";

      return sendEvaluationEmail({
        organizationId: params.organizationId,
        menteeId: recipient.userId,
        preferenceKey: "emailOnAnnouncement",
        subjectPrefix: `Announcement: ${params.title}`,
        heading: params.title,
        summaryLine: `Posted by ${params.authorName} · ${scopeLabel}`,
        bodyText: params.body,
        ctaLabel: "Open OpenSourceHQ",
        ctaPath: rolePath,
      });
    })
  );
}

