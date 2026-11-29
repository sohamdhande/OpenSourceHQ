import prisma from "@/lib/db";
import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { escapeHtml, isOrgGmailConnected, renderEmailCard } from "./evaluation-mailer";

interface SendInviteParams {
  organizationId: string;
  email: string;
  role: string;
  token: string;
  inviterName?: string;
  cohortName?: string | null;
}

export async function dispatchInvitationEmail({
  organizationId,
  email,
  role,
  token,
  inviterName,
  cohortName,
}: SendInviteParams): Promise<boolean> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, settings: true },
    });
    if (!org) return false;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://org.nstsdc.org";
    const acceptUrl = `${appUrl}/invite/${encodeURIComponent(token)}`;

    if (!isOrgGmailConnected(org.settings)) {
      console.log(`[Invitation Mailer (Simulated)] Email to: ${email} | Accept Link: ${acceptUrl}`);
      return false;
    }

    const roleLabel = role.replace(/_/g, " ");
    const bodyHtml = [
      `<p style="margin: 0 0 10px 0;">You have been invited to join <strong>${escapeHtml(org.name)}</strong> as <strong>${escapeHtml(roleLabel)}</strong>.</p>`,
      cohortName ? `<p style="margin: 0 0 6px 0;">Assigned Cohort: <strong>${escapeHtml(cohortName)}</strong></p>` : "",
      inviterName ? `<p style="margin: 0;">Invited by: ${escapeHtml(inviterName)}</p>` : "",
    ].join("");

    await sendGmailMessage({
      orgId: organizationId,
      to: email,
      subject: `[OpenSourceHQ] You're invited to join ${org.name} as ${roleLabel}`,
      html: renderEmailCard({
        heading: `Join ${org.name} on OpenSourceHQ`,
        bodyHtml,
        ctaLabel: "Accept Invitation",
        ctaUrl: acceptUrl,
        footerNote: `This invitation was sent to ${email} and expires in 7 days.`,
      }),
    });

    return true;
  } catch (error) {
    console.error("Failed to dispatch invitation email via Gmail:", error);
    return false;
  }
}
