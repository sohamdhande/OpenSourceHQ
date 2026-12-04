import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { buildImpactDossier, renderImpactDossierMarkdown } from "@/features/progress/dossier-service";
import { progressErrorResponse, unauthorizedResponse } from "../_shared";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId") || session.activeOrgId;
  const menteeId = searchParams.get("menteeId") || session.id;
  const format = searchParams.get("format") || "json";

  if (!organizationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "organizationId is required" } },
      { status: 400 }
    );
  }

  try {
    const dossier = await buildImpactDossier(session, organizationId, menteeId);
    if (format === "markdown" || format === "md") {
      const markdown = renderImpactDossierMarkdown(dossier);
      const safeName = dossier.mentee.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      return new NextResponse(markdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeName || "mentee"}-impact-dossier.md"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({ dossier });
  } catch (err) {
    return progressErrorResponse(err, "Could not build impact dossier");
  }
}

