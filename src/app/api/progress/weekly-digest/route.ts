import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { dispatchWeeklyDigest, getWeeklyDigestOverview } from "@/features/progress/weekly-digest-service";
import { WeeklyDigestDispatchSchema } from "@/lib/schemas";
import { DigestRoleScope } from "@prisma/client";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const roleParam = searchParams.get("roleScope");
  const roleScope =
    roleParam === "MENTOR"
      ? DigestRoleScope.MENTOR
      : roleParam === "MENTEE"
      ? DigestRoleScope.MENTEE
      : undefined;

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const data = await getWeeklyDigestOverview(
      session,
      organizationId,
      roleScope,
      searchParams.get("weekStartKey")
    );
    return NextResponse.json(data);
  } catch (err) {
    return progressErrorResponse(err, "Could not load weekly digest");
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  try {
    const body = await req.json();
    const parsed = WeeklyDigestDispatchSchema.safeParse({
      ...body,
      organizationId: body?.organizationId || session.activeOrgId,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid digest request" } },
        { status: 400 }
      );
    }

    const result = await dispatchWeeklyDigest(session, {
      organizationId: parsed.data.organizationId,
      weekStartKey: parsed.data.weekStartKey,
      roleScope: parsed.data.roleScope as DigestRoleScope | undefined,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return progressErrorResponse(err, "Could not dispatch weekly digest");
  }
}

