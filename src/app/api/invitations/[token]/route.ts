import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";

export async function GET(
  _req: NextRequest,
  { params }: { params: { token: string } }
) {
  const token = params.token?.trim();
  if (!token) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Invitation token required" } }, { status: 400 });
  }

  const invitation = await prisma.invitation.findUnique({
    where: { token },
    include: {
      organization: { select: { name: true, slug: true, timezone: true, archivedAt: true } },
    },
  });

  if (!invitation) {
    return NextResponse.json({ valid: false, reason: "Invitation not found." }, { status: 404 });
  }
  if (invitation.acceptedAt) {
    return NextResponse.json({ valid: false, reason: "This invitation has already been accepted." }, { status: 410 });
  }
  if (invitation.expiresAt <= new Date()) {
    return NextResponse.json({ valid: false, reason: "This invitation has expired." }, { status: 410 });
  }
  if (invitation.organization.archivedAt) {
    return NextResponse.json({ valid: false, reason: "This organization is no longer accepting invitations." }, { status: 410 });
  }

  const [cohort, existingUser] = await Promise.all([
    invitation.cohortId
      ? prisma.cohort.findUnique({ where: { id: invitation.cohortId }, select: { name: true } })
      : null,
    prisma.user.findUnique({
      where: { email: invitation.email.toLowerCase() },
      select: { id: true, name: true },
    }),
  ]);

  return NextResponse.json({
    valid: true,
    email: invitation.email,
    role: invitation.role,
    organizationName: invitation.organization.name,
    organizationSlug: invitation.organization.slug,
    organizationTimezone: invitation.organization.timezone,
    cohortName: cohort?.name ?? null,
    expiresAt: invitation.expiresAt.toISOString(),
    existingAccount: Boolean(existingUser),
    existingName: existingUser?.name ?? null,
  });
}

