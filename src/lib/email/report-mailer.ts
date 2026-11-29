import prisma from "@/lib/db";
import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { formatDate } from "@/lib/date";
import { escapeHtml, isOrgGmailConnected, renderEmailCard } from "./evaluation-mailer";

export async function notifyCohortMentorsOfDailyReport(params: {
  organizationId: string;
  cohortId: string;
  reportId: string;
  menteeName: string;
  menteeEmail: string;
  reportDate: Date;
  status: string;
  workDone: string;
  learning: string;
  blockers?: string | null;
  nextSteps: string;
  hoursSpent?: number | null;
}): Promise<void> {
  const [org, cohort, cohortMentors] = await Promise.all([
    prisma.organization.findUnique({ where: { id: params.organizationId }, select: { name: true, slug: true, settings: true } }),
    prisma.cohort.findUnique({ where: { id: params.cohortId }, select: { name: true } }),
    prisma.cohortMentor.findMany({
      where: {
        cohortId: params.cohortId,
        mentor: {
          status: "ACTIVE",
          memberships: { some: { organizationId: params.organizationId, status: "ACTIVE", role: { in: ["MENTOR", "ORG_ADMIN"] } } },
        },
      },
      include: { mentor: { select: { id: true, name: true, email: true, notificationPref: true } } },
    }),
  ]);
  if (!org || cohortMentors.length === 0) return;

  const dateLabel = formatDate(params.reportDate);
  const actionLabel = params.status === "RESUBMITTED" ? "resubmitted" : "submitted";
  const targetUrl = `/org/${org.slug}/mentor/reports`;

  const inAppRecipients = cohortMentors.filter((cm) => cm.mentor.notificationPref?.inAppNotifications !== false);
  if (inAppRecipients.length > 0) {
    await prisma.notification.createMany({
      data: inAppRecipients.map((cm) => ({
        organizationId: params.organizationId,
        userId: cm.mentor.id,
        type: "REPORT_SUBMITTED",
        title: `${params.menteeName} ${actionLabel} a daily report`,
        body: `${cohort?.name || "Cohort"} · ${dateLabel}: ${params.workDone.slice(0, 120)}`,
        targetUrl,
        dedupeKey: `report:${params.reportId}:${params.status}:${cm.mentor.id}`,
      })),
      skipDuplicates: true,
    });
  }

  const emailRecipients = cohortMentors.filter((cm) => cm.mentor.notificationPref?.emailOnReportReview !== false);
  if (emailRecipients.length === 0) return;

  if (!isOrgGmailConnected(org.settings)) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[Report Mailer (Simulated)] ${params.menteeName} ${actionLabel} (${dateLabel}) -> ${emailRecipients.map((m) => m.mentor.email).join(", ")}`);
    }
    return;
  }

  const bodyHtml = [
    `<p style="margin: 0 0 10px 0;"><strong>Work Completed:</strong><br/>${escapeHtml(params.workDone).replace(/\n/g, "<br/>")}</p>`,
    `<p style="margin: 0 0 10px 0;"><strong>What I Learned:</strong><br/>${escapeHtml(params.learning).replace(/\n/g, "<br/>")}</p>`,
    params.blockers ? `<p style="margin: 0 0 10px 0; color: #fca5a5;"><strong>Blockers:</strong><br/>${escapeHtml(params.blockers).replace(/\n/g, "<br/>")}</p>` : "",
    `<p style="margin: 0;"><strong>Next Steps:</strong><br/>${escapeHtml(params.nextSteps).replace(/\n/g, "<br/>")}</p>`,
  ].join("");

  const html = renderEmailCard({
    heading: `Daily Progress Report ${params.status === "RESUBMITTED" ? "Resubmitted" : "Submitted"}`,
    summaryLine: `${params.menteeName} (${params.menteeEmail}) · ${cohort?.name || "Cohort"} · ${dateLabel}${params.hoursSpent != null ? ` · ${params.hoursSpent}h` : ""}`,
    bodyHtml,
    ctaLabel: "Review Report in OpenSourceHQ",
    ctaUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://org.nstsdc.org"}${targetUrl}`,
  });

  await Promise.allSettled(
    emailRecipients.map((cm) =>
      sendGmailMessage({
        orgId: params.organizationId,
        to: cm.mentor.email,
        subject: `[${org.name}] ${params.menteeName} ${actionLabel} daily report (${dateLabel})`,
        html,
      })
    )
  );
}
