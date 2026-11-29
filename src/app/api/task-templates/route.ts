import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { TaskPriority } from "@prisma/client";
import { getSession } from "@/server/auth/session";
import { createTaskTemplate, listTaskTemplates } from "@/features/tasks/task-templates-service";

const CreateTemplateSchema = z.object({
  organizationId: z.string().min(1).optional(),
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(160),
        description: z.string().trim().min(2).max(2000),
        priority: z.nativeEnum(TaskPriority).optional(),
        category: z.string().trim().max(60).optional(),
        dueOffsetDays: z.number().int().min(0).max(365).optional().nullable(),
        acceptanceCriteria: z.string().trim().max(1000).optional().nullable(),
      })
    )
    .min(1)
    .max(25),
});

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }
  const orgId = req.nextUrl.searchParams.get("orgId") || session.activeOrgId;
  if (!orgId) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Organization ID required" } }, { status: 400 });
  }

  try {
    const templates = await listTaskTemplates(session, orgId);
    return NextResponse.json({ templates });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load templates";
    return NextResponse.json({ error: { code: "FORBIDDEN", message: msg } }, { status: 403 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = CreateTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid template data" } },
        { status: 400 }
      );
    }

    const orgId = parsed.data.organizationId || session.activeOrgId;
    if (!orgId) {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Organization ID required" } }, { status: 400 });
    }

    const template = await createTaskTemplate(session, orgId, parsed.data);
    return NextResponse.json({ template }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to create template";
    return NextResponse.json({ error: { code: "TEMPLATE_ERROR", message: msg } }, { status: 400 });
  }
}

