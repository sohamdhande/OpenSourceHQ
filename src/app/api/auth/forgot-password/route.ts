import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import { issueAuthToken } from "@/server/auth/tokens";
import { dispatchPasswordResetEmail } from "@/lib/email/auth-mailer";
import { logAudit } from "@/lib/audit";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const FORGOT_PASSWORD_WINDOW_MS = 5 * 60 * 1000;
const MAX_FORGOT_PASSWORD_ATTEMPTS = 20;

const ForgotPasswordSchema = z.object({
  email: z.string().email().max(255),
});

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rateCheck = await checkRateLimit(`forgot-password:${clientIp}`, MAX_FORGOT_PASSWORD_ATTEMPTS, FORGOT_PASSWORD_WINDOW_MS);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: { code: "TOO_MANY_REQUESTS", message: "Too many password reset requests. Please wait and try again." } },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec ?? 60) } }
      );
    }

    const body = await req.json();
    const parsed = ForgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: "Please provide a valid email address." } },
        { status: 400 }
      );
    }

    const normalizedEmail = parsed.data.email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, name: true, status: true },
    });

    if (user && user.status === "ACTIVE") {
      const recentToken = await prisma.authToken.findFirst({
        where: {
          userId: user.id,
          type: "PASSWORD_RESET",
          usedAt: null,
          createdAt: { gt: new Date(Date.now() - 2 * 60 * 1000) },
        },
        select: { id: true },
      });
      if (!recentToken) {
        const token = await issueAuthToken(user.id, "PASSWORD_RESET", 60);
        await dispatchPasswordResetEmail({
          userId: user.id,
          email: user.email,
          name: user.name,
          token,
        });
        await logAudit({
          actorId: user.id,
          action: "PASSWORD_RESET_REQUESTED",
          targetType: "User",
          targetId: user.id,
        });
      }
    }

    // Always return generic success to prevent email enumeration
    return NextResponse.json({
      success: true,
      message: "If an active account exists for that email, a password reset link has been sent.",
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: { code: "INTERNAL_ERROR", message: msg } }, { status: 500 });
  }
}

