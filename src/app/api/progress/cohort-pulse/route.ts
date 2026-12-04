import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getCohortPulseMatrix } from "@/features/progress/cohort-pulse-service";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const cohortId = searchParams.get("cohortId");

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const pulse = await getCohortPulseMatrix(session, organizationId, cohortId);
    return NextResponse.json(pulse);
  } catch (err) {
    return progressErrorResponse(err, "Could not load cohort pulse matrix");
  }
}

