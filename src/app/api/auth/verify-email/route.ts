import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { consumeAuthToken, issueAuthToken } from "@/server/auth/tokens";
import { dispatchEmailVerificationEmail } from "@/lib/email/auth-mailer";
import { logAudit } from "@/lib/audit";

const VerifySchema = z.object({
  token: z.string().min(16).max(256).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = VerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Invalid request" } }, { status: 400 });
    }

    if (parsed.data.token) {
      const consumed = await consumeAuthToken(parsed.data.token, "EMAIL_VERIFICATION");
      if (!consumed) {
        return NextResponse.json(
          { error: { code: "INVALID_TOKEN", message: "Verification link is invalid or has expired." } },
          { status: 400 }
        );
      }

      await prisma.user.update({
        where: { id: consumed.userId },
        data: { emailVerifiedAt: new Date() },
      });

      await logAudit({
        actorId: consumed.userId,
        action: "EMAIL_VERIFIED",
        targetType: "User",
        targetId: consumed.userId,
      });

      return NextResponse.json({ success: true, verified: true, message: "Email address verified." });
    }

    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required to send verification email." } }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.id },
      select: { id: true, email: true, name: true, emailVerifiedAt: true },
    });

    if (!user) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "User not found." } }, { status: 404 });
    }
    if (user.emailVerifiedAt) {
      return NextResponse.json({ success: true, alreadyVerified: true, message: "Email is already verified." });
    }

    const token = await issueAuthToken(user.id, "EMAIL_VERIFICATION", 24 * 60);
    await dispatchEmailVerificationEmail({
      userId: user.id,
      email: user.email,
      name: user.name,
      token,
    });

    return NextResponse.json({ success: true, sent: true, message: "Verification email dispatched." });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: { code: "INTERNAL_ERROR", message: msg } }, { status: 500 });
  }
}

