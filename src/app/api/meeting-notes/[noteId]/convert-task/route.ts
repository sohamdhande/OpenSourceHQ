import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { convertMeetingActionItemToTask } from "@/features/progress/checkin-brief-service";
import { MeetingActionConvertTaskSchema } from "@/lib/schemas";
import { TaskPriority } from "@prisma/client";
import { progressErrorResponse, unauthorizedResponse } from "@/app/api/progress/_shared";

export async function POST(
  req: NextRequest,
  { params }: { params: { noteId: string } }
) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  try {
    const body = await req.json();
    const parsed = MeetingActionConvertTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid action item conversion" } },
        { status: 400 }
      );
    }

    const result = await convertMeetingActionItemToTask(session, params.noteId, {
      actionItemId: parsed.data.actionItemId,
      title: parsed.data.title,
      priority: parsed.data.priority as TaskPriority | undefined,
      dueAt: parsed.data.dueAt,
      cohortId: parsed.data.cohortId,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return progressErrorResponse(err, "Could not convert action item to task");
  }
}

