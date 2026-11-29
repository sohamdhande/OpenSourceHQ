import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { applyTaskTemplate } from "@/features/tasks/task-templates-service";

const ApplySchema = z.object({
  organizationId: z.string().min(1).optional(),
  cohortId: z.string().min(1).optional().nullable(),
  assigneeIds: z.array(z.string().min(1)).optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { templateId: string } }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = ApplySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Invalid apply payload" } }, { status: 400 });
    }

    const orgId = parsed.data.organizationId || session.activeOrgId;
    if (!orgId) {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Organization ID required" } }, { status: 400 });
    }

    const createdTasks = await applyTaskTemplate(session, orgId, params.templateId, {
      cohortId: parsed.data.cohortId,
      assigneeIds: parsed.data.assigneeIds,
    });

    return NextResponse.json({ success: true, tasksCreated: createdTasks.length });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to apply template";
    return NextResponse.json({ error: { code: "APPLY_ERROR", message: msg } }, { status: 400 });
  }
}

