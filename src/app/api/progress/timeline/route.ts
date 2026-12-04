import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getMenteeProgressTimeline } from "@/features/progress/timeline-service";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const menteeId = searchParams.get("menteeId") || session.id;
  const modeParam = searchParams.get("mode");
  const mode =
    modeParam === "day" || modeParam === "week" || modeParam === "story" ? modeParam : "story";

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  const limitRaw = searchParams.get("limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;

  try {
    const timeline = await getMenteeProgressTimeline(session, {
      organizationId,
      menteeId,
      mode,
      repositoryId: searchParams.get("repositoryId"),
      taskId: searchParams.get("taskId"),
      blockerId: searchParams.get("blockerId"),
      milestoneId: searchParams.get("milestoneId"),
      cursor: searchParams.get("cursor"),
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return NextResponse.json(timeline);
  } catch (err) {
    return progressErrorResponse(err, "Could not load progress timeline");
  }
}

