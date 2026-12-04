import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { getMenteePrLifecycle } from "@/features/progress/pr-lifecycle-service";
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
    const lifecycle = await getMenteePrLifecycle(session, organizationId, menteeId);
    return NextResponse.json(lifecycle);
  } catch (err) {
    return progressErrorResponse(err, "Could not load PR lifecycle");
  }
}

