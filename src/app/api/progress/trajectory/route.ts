import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getCohortTrajectory } from "@/features/progress/trajectory-competency-service";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const scopeParam = searchParams.get("scope");
  const scope = scopeParam === "cohort" ? "cohort" : "mentee";

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const trajectory = await getCohortTrajectory(session, {
      organizationId,
      scope,
      menteeId: searchParams.get("menteeId"),
      cohortId: searchParams.get("cohortId"),
    });
    return NextResponse.json(trajectory);
  } catch (err) {
    return progressErrorResponse(err, "Could not load cohort trajectory");
  }
}

