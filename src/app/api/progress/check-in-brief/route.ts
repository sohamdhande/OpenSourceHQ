import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getCheckInBrief, updateCheckInAgenda } from "@/features/progress/checkin-brief-service";
import { MeetingAgendaUpdateSchema } from "@/lib/schemas";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const menteeId = searchParams.get("menteeId") || session.id;

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const brief = await getCheckInBrief(session, organizationId, menteeId);
    return NextResponse.json(brief);
  } catch (err) {
    return progressErrorResponse(err, "Could not load 1:1 check-in brief");
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  try {
    const body = await req.json();
    const parsed = MeetingAgendaUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid agenda update" } },
        { status: 400 }
      );
    }

    const organizationId = parsed.data.organizationId || session.activeOrgId;
    const menteeId = parsed.data.menteeId || session.id;
    if (!organizationId) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
        { status: 400 }
      );
    }

    const note = await updateCheckInAgenda(session, {
      ...parsed.data,
      actionItems: parsed.data.actionItems?.map((item) => ({
        ...item,
        convertedTaskId: item.convertedTaskId ?? null,
      })),
      organizationId,
      menteeId,
    });
    return NextResponse.json({ note });
  } catch (err) {
    return progressErrorResponse(err, "Could not update 1:1 agenda");
  }
}

