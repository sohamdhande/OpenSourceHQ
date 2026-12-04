import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getDailyLogEvidencePicker } from "@/features/progress/timeline-service";
import { APP_TIMEZONE, getDateKeyInTimeZone } from "@/lib/timezone";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const dateKey =
    searchParams.get("date") || getDateKeyInTimeZone(new Date(), APP_TIMEZONE);
  const cohortId = searchParams.get("cohortId");

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "date must use YYYY-MM-DD format" } },
      { status: 400 }
    );
  }

  try {
    const picker = await getDailyLogEvidencePicker(session, organizationId, dateKey, cohortId);
    return NextResponse.json(picker);
  } catch (err) {
    return progressErrorResponse(err, "Could not load daily log evidence picker");
  }
}

