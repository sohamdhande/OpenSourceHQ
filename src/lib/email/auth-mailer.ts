import prisma from "@/lib/db";
import { sendGmailMessage } from "@/features/integrations/gmail-service";
import { escapeHtml, isOrgGmailConnected, renderEmailCard } from "./evaluation-mailer";

async function findGmailOrgIdForUser(userId: string): Promise<string | null> {
  const memberships = await prisma.organizationMembership.findMany({
    where: { userId, status: "ACTIVE" },
    include: { organization: { select: { id: true, settings: true, archivedAt: true } } },
  });
  for (const m of memberships) {
    if (!m.organization.archivedAt && isOrgGmailConnected(m.organization.settings)) return m.organization.id;
  }
  const orgs = await prisma.organization.findMany({
    where: { archivedAt: null },
    select: { id: true, settings: true },
    take: 10,
  });
  return orgs.find((o) => isOrgGmailConnected(o.settings))?.id ?? null;
}

async function dispatchAuthEmail(params: {
  userId: string;
  email: string;
  name: string;
  path: string;
  subject: string;
  heading: string;
  bodyText: string;
  ctaLabel: string;
  footerNote?: string;
}): Promise<boolean> {
  const url = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}${params.path}`;
  const orgId = await findGmailOrgIdForUser(params.userId);
  if (!orgId) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[Auth Mailer (Simulated)] ${params.subject} for ${params.email}: ${url}`);
    }
    return false;
  }
  try {
    await sendGmailMessage({
      orgId,
      to: params.email,
      subject: `[OpenSourceHQ] ${params.subject}`,
      html: renderEmailCard({
        heading: params.heading,
        bodyHtml: `Hi ${escapeHtml(params.name || "there")}, ${params.bodyText}`,
        ctaLabel: params.ctaLabel,
        ctaUrl: url,
        footerNote: params.footerNote,
      }),
    });
    return true;
  } catch (err) {
    console.error(`Failed to send ${params.subject}:`, err);
    return false;
  }
}

export const dispatchPasswordResetEmail = (p: { userId: string; email: string; name: string; token: string }) =>
  dispatchAuthEmail({
    ...p,
    path: `/reset-password?token=${encodeURIComponent(p.token)}`,
    subject: "Password reset request",
    heading: "Reset your OpenSourceHQ password",
    bodyText: "we received a request to reset your password. This link expires in 60 minutes.",
    ctaLabel: "Reset Password",
    footerNote: "If you didn't request this, you can safely ignore this email.",
  });

export const dispatchEmailVerificationEmail = (p: { userId: string; email: string; name: string; token: string }) =>
  dispatchAuthEmail({
    ...p,
    path: `/verify-email?token=${encodeURIComponent(p.token)}`,
    subject: "Verify your email address",
    heading: "Verify your email address",
    bodyText: "please confirm your email address for OpenSourceHQ. This link expires in 24 hours.",
    ctaLabel: "Verify Email Address",
  });
