import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { createSelfCohortBridge, listSelfBridgeItems } from "@/features/progress/self-bridge-service";
import { SelfBridgeCreateSchema } from "@/lib/schemas";
import { SelfBridgeSourceType, SelfBridgeTargetMode } from "@prisma/client";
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
    const items = await listSelfBridgeItems(session, organizationId);
    return NextResponse.json(items);
  } catch (err) {
    return progressErrorResponse(err, "Could not load self-tracking bridge items");
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  try {
    const body = await req.json();
    const parsed = SelfBridgeCreateSchema.safeParse({
      ...body,
      organizationId: body?.organizationId || session.activeOrgId,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "Invalid bridge request" } },
        { status: 400 }
      );
    }

    const bridge = await createSelfCohortBridge(session, {
      organizationId: parsed.data.organizationId,
      sourceType: parsed.data.sourceType as SelfBridgeSourceType,
      sourceId: parsed.data.sourceId,
      targetMode: parsed.data.targetMode as SelfBridgeTargetMode,
      cohortId: parsed.data.cohortId,
      targetDate: parsed.data.targetDate,
    });

    return NextResponse.json({ bridge }, { status: 201 });
  } catch (err) {
    return progressErrorResponse(err, "Could not bridge personal work");
  }
}

