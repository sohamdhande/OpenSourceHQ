import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { deleteMeetingNote } from "@/features/meeting-notes/meeting-notes-service";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { noteId: string } }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  try {
    await deleteMeetingNote(session, params.noteId);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to delete meeting note";
    return NextResponse.json({ error: { code: "DELETE_ERROR", message: msg } }, { status: 403 });
  }
}

