import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { createMeetingNote, listMeetingNotes } from "@/features/meeting-notes/meeting-notes-service";

const CreateNoteSchema = z.object({
  organizationId: z.string().min(1).optional(),
  menteeId: z.string().min(1),
  cohortId: z.string().min(1).optional().nullable(),
  meetingDate: z.string().optional(),
  agenda: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().min(2).max(5000),
  actionItems: z.string().trim().max(2000).optional().nullable(),
  nextMeetingAt: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  const orgId = req.nextUrl.searchParams.get("orgId") || session.activeOrgId;
  const menteeId = req.nextUrl.searchParams.get("menteeId");
  if (!orgId || !menteeId) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "orgId and menteeId are required" } }, { status: 400 });
  }

  try {
    const notes = await listMeetingNotes(session, orgId, menteeId);
    return NextResponse.json({ notes });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unauthorized";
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
    const parsed = CreateNoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid meeting note" } },
        { status: 400 }
      );
    }

    const orgId = parsed.data.organizationId || session.activeOrgId;
    if (!orgId) {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Organization ID required" } }, { status: 400 });
    }

    const note = await createMeetingNote(session, {
      ...parsed.data,
      organizationId: orgId,
    });
    return NextResponse.json({ note }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to save note";
    return NextResponse.json({ error: { code: "NOTE_ERROR", message: msg } }, { status: 400 });
  }
}

