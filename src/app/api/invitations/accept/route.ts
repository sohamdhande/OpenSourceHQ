import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import prisma from "@/lib/db";
import { createSessionCookie, getSession } from "@/server/auth/session";
import { acceptInvitation } from "@/features/organizations/orgs-service";

const AcceptInviteSchema = z.object({
  token: z.string().min(8).max(256),
  name: z.string().trim().min(2).max(120).optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(8).max(128).optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();

  try {
    const body = await req.json();
    const parsed = AcceptInviteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: parsed.error.issues[0]?.message || "Invalid invitation payload" } },
        { status: 400 }
      );
    }

    const { token, name, timezone, password } = parsed.data;

    if (session) {
      const membership = await acceptInvitation(token, session.id);
      const org = await prisma.organization.findUnique({
        where: { id: membership.organizationId },
        select: { slug: true },
      });
      return NextResponse.json({
        success: true,
        membership,
        organizationSlug: org?.slug,
        role: membership.role,
      });
    }

    // Unauthenticated onboarding flow from /invite/[token]
    const invitation = await prisma.invitation.findUnique({
      where: { token },
      include: { organization: true },
    });
    if (!invitation) {
      return NextResponse.json({ error: { code: "INVITE_ERROR", message: "Invalid or expired invitation token." } }, { status: 400 });
    }
    if (invitation.acceptedAt || invitation.expiresAt <= new Date()) {
      return NextResponse.json({ error: { code: "INVITE_ERROR", message: "Invitation has expired or was already accepted." } }, { status: 400 });
    }

    const normalizedEmail = invitation.email.trim().toLowerCase();
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, passwordHash: true, status: true },
    });

    if (!user) {
      if (!name || !password) {
        return NextResponse.json(
          { error: { code: "ONBOARDING_REQUIRED", message: "Display name and password (8+ chars) are required to create your account." } },
          { status: 400 }
        );
      }
      const passwordHash = await bcrypt.hash(password, 12);
      user = await prisma.user.create({
        data: {
          email: normalizedEmail,
          name,
          timezone: timezone || invitation.organization.timezone || "UTC",
          passwordHash,
          emailVerifiedAt: new Date(),
          status: "ACTIVE",
        },
        select: { id: true, email: true, passwordHash: true, status: true },
      });
    } else {
      if (user.status !== "ACTIVE") {
        return NextResponse.json(
          { error: { code: "ACCOUNT_SUSPENDED", message: "This account is suspended." } },
          { status: 403 }
        );
      }
      // If user already existed (e.g. invited without password), require password verification or set password if none
      if (user.passwordHash) {
        if (!password) {
          return NextResponse.json(
            { error: { code: "PASSWORD_REQUIRED", message: "Enter your existing password or sign in first to accept this invitation." } },
            { status: 401 }
          );
        }
        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) {
          return NextResponse.json(
            { error: { code: "INVALID_CREDENTIALS", message: "Incorrect password for the invited email address." } },
            { status: 401 }
          );
        }
      } else if (password) {
        const passwordHash = await bcrypt.hash(password, 12);
        await prisma.user.update({
          where: { id: user.id },
          data: {
            passwordHash,
            ...(name ? { name } : {}),
            ...(timezone ? { timezone } : {}),
            emailVerifiedAt: new Date(),
          },
        });
      }
    }

    const membership = await acceptInvitation(token, user.id);
    const sessionCookie = createSessionCookie({
      userId: user.id,
      email: user.email,
      activeOrgId: membership.organizationId,
      createdAt: Date.now(),
    });

    const res = NextResponse.json({
      success: true,
      membership,
      organizationSlug: invitation.organization.slug,
      role: membership.role,
    });
    res.cookies.set(sessionCookie.name, sessionCookie.value, sessionCookie.options);
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to accept invite";
    return NextResponse.json({ error: { code: "INVITE_ERROR", message: msg } }, { status: 400 });
  }
}
