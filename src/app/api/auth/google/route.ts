import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import prisma from "@/lib/db";
import { canManageOrganization } from "@/server/authorization/policies";
import { generateGoogleOAuthUrl } from "@/features/integrations/gmail-service";
import { getAppRedirectUrl } from "@/features/github/github-auth-service";

function safeReturnTo(raw: string | null, orgSlug: string): string | undefined {
  if (!raw) return undefined;
  const prefix = `/org/${orgSlug}/`;
  if (raw.startsWith(prefix) && !raw.startsWith("//")) {
    return raw;
  }
  return undefined;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.redirect(getAppRedirectUrl("/login?error=auth_required"));
  }

  const { searchParams } = new URL(req.url);
  const orgSlug = searchParams.get("orgSlug");
  const orgId = searchParams.get("orgId");
  const mode = searchParams.get("mode");
  const isUserMode = mode === "user";

  if (!orgSlug && !orgId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "orgSlug or orgId query parameter is required." } },
      { status: 400 }
    );
  }

  const org = await prisma.organization.findFirst({
    where: orgId ? { id: orgId } : { slug: orgSlug! },
    select: { id: true, slug: true },
  });

  if (!org) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "Organization not found." } },
      { status: 404 }
    );
  }

  const returnTo = safeReturnTo(searchParams.get("returnTo"), org.slug);

  if (isUserMode) {
    const membership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
      select: { status: true },
    });
    if (membership?.status !== "ACTIVE") {
      return NextResponse.redirect(getAppRedirectUrl("/unauthorized"));
    }
  } else {
    // Security check: Must be an authenticated admin of this organization
    const isAllowed = await canManageOrganization(session, org.id);
    if (!isAllowed) {
      return NextResponse.redirect(
        getAppRedirectUrl(`/org/${org.slug}/admin?error=unauthorized_admin_required`)
      );
    }
  }

  try {
    const { url } = generateGoogleOAuthUrl({
      orgId: org.id,
      userId: session.id,
      purpose: isUserMode ? "USER_GMAIL" : "ORG_GMAIL",
      returnTo,
    });

    return NextResponse.redirect(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to initiate Google OAuth";
    const errorRedirect = isUserMode
      ? `${returnTo || `/org/${org.slug}/student`}?google=error&message=${encodeURIComponent(message)}`
      : `/org/${org.slug}/admin/integrations/gmail?status=error&message=${encodeURIComponent(message)}`;
    return NextResponse.redirect(getAppRedirectUrl(errorRedirect));
  }
}

