import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { listBreakthroughs, toggleBreakthroughPublish } from "@/features/progress/breakthroughs-service";
import { BreakthroughToggleSchema } from "@/lib/schemas";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const breakthroughs = await listBreakthroughs(session, {
      organizationId,
      menteeId: searchParams.get("menteeId"),
      cohortId: searchParams.get("cohortId"),
      onlyPublished: searchParams.get("onlyPublished") === "true",
    });
    return NextResponse.json({ breakthroughs });
  } catch (err) {
    return progressErrorResponse(err, "Could not load breakthroughs");
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  try {
    const body = await req.json();
    const parsed = BreakthroughToggleSchema.safeParse({
      organizationId: body?.organizationId || session.activeOrgId,
      breakthroughId: body?.breakthroughId,
      publishedToCohort: body?.publishedToCohort,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid request" } },
        { status: 400 }
      );
    }

    const breakthrough = await toggleBreakthroughPublish(session, parsed.data);
    return NextResponse.json({ breakthrough });
  } catch (err) {
    return progressErrorResponse(err, "Could not update breakthrough visibility");
  }
}

