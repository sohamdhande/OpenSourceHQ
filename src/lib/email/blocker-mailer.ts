import prisma from "@/lib/db";
import { sendEmailAsUser } from "@/features/integrations/user-gmail-service";
import { escapeHtml, renderEmailCard } from "./evaluation-mailer";

export async function notifyCohortMentorsOfBlocker(params: {
  organizationId: string;
  cohortId: string;
  blockerId: string;
  menteeId: string;
  menteeName: string;
  menteeEmail: string;
  title: string;
  description: string;
  category: string;
  urgency: string;
  reopened?: boolean;
}): Promise<void> {
  const [org, cohort, cohortMentors] = await Promise.all([
    prisma.organization.findUnique({ where: { id: params.organizationId }, select: { name: true, slug: true } }),
    prisma.cohort.findUnique({ where: { id: params.cohortId }, select: { name: true } }),
    prisma.cohortMentor.findMany({
      where: {
        cohortId: params.cohortId,
        mentor: {
          status: "ACTIVE",
          memberships: {
            some: {
              organizationId: params.organizationId,
              status: "ACTIVE",
              role: { in: ["MENTOR", "ORG_ADMIN"] },
            },
          },
        },
      },
      include: { mentor: { select: { id: true, name: true, email: true } } },
    }),
  ]);

  if (!org || cohortMentors.length === 0) return;

  const targetUrl = `/org/${org.slug}/mentor/blockers`;
  const actionLabel = params.reopened ? "reopened" : "raised";

  const bodyHtml = [
    `<p style="margin: 0 0 10px 0;"><strong>Title:</strong> ${escapeHtml(params.title)}</p>`,
    `<p style="margin: 0 0 10px 0;"><strong>Category:</strong> ${escapeHtml(params.category)} &middot; <strong>Urgency:</strong> ${escapeHtml(params.urgency)}</p>`,
    `<p style="margin: 0;"><strong>Description:</strong><br/>${escapeHtml(params.description).replace(/\n/g, "<br/>")}</p>`,
  ].join("");

  const html = renderEmailCard({
    heading: `Blocker ${params.reopened ? "Reopened" : "Raised"} (${params.urgency})`,
    summaryLine: `${params.menteeName} (${params.menteeEmail}) · ${cohort?.name || "Cohort"}`,
    bodyHtml,
    ctaLabel: "View Blocker in OpenSourceHQ",
    ctaUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://org.nstsdc.org"}${targetUrl}`,
  });

  await Promise.allSettled(
    cohortMentors.map((cm) =>
      sendEmailAsUser({
        userId: params.menteeId,
        to: cm.mentor.email,
        subject: `[${org.name}] Blocker ${actionLabel} by ${params.menteeName}: ${params.title}`,
        html,
      })
    )
  );
}

