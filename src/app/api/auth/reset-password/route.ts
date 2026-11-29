import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import prisma from "@/lib/db";
import { consumeAuthToken } from "@/server/auth/tokens";
import { logAudit } from "@/lib/audit";

const ResetPasswordSchema = z.object({
  token: z.string().min(16).max(256),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = ResetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid input" } },
        { status: 400 }
      );
    }

    const consumed = await consumeAuthToken(parsed.data.token, "PASSWORD_RESET");
    if (!consumed) {
      return NextResponse.json(
        { error: { code: "INVALID_TOKEN", message: "This password reset link is invalid or has expired." } },
        { status: 400 }
      );
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await prisma.user.update({
      where: { id: consumed.userId },
      data: { passwordHash, emailVerifiedAt: new Date(), sessionRevokedAt: new Date() },
    });

    await logAudit({
      actorId: consumed.userId,
      action: "PASSWORD_RESET_COMPLETED",
      targetType: "User",
      targetId: consumed.userId,
    });

    return NextResponse.json({ success: true, message: "Password updated successfully. You can now sign in." });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: { code: "INTERNAL_ERROR", message: msg } }, { status: 500 });
  }
}

