import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { canManageOrganization } from "@/server/authorization/policies";
import { logAudit } from "@/lib/audit";

const UpdateMenteeNameSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: { orgId: string; menteeId: string } }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  const { orgId, menteeId } = params;

  const allowed = await canManageOrganization(session, orgId);
  if (!allowed) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Only organization admins can edit member names." } },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = UpdateMenteeNameSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid name" } },
        { status: 400 }
      );
    }

    const targetMembership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: menteeId } },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    if (!targetMembership || targetMembership.status !== "ACTIVE") {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Active member not found in this organization." } },
        { status: 404 }
      );
    }

    const updated = await prisma.user.update({
      where: { id: menteeId },
      data: { name: parsed.data.name },
      select: { id: true, name: true, email: true },
    });

    await logAudit({
      organizationId: orgId,
      actorId: session.id,
      action: "MENTEE_NAME_UPDATED",
      targetType: "User",
      targetId: menteeId,
      metadata: {
        previousName: targetMembership.user.name,
        newName: updated.name,
      },
    });

    return NextResponse.json({ success: true, user: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update mentee name";
    return NextResponse.json({ error: { code: "UPDATE_FAILED", message: msg } }, { status: 400 });
  }
}

