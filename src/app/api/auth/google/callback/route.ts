import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import prisma from "@/lib/db";
import { canManageOrganization } from "@/server/authorization/policies";
import {
  verifyOAuthState,
  exchangeGoogleCodeForTokens,
  saveGmailIntegration,
} from "@/features/integrations/gmail-service";
import { saveUserGoogleAccount } from "@/features/integrations/user-gmail-service";
import { getAppRedirectUrl } from "@/features/github/github-auth-service";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.redirect(getAppRedirectUrl("/login?error=auth_required"));
  }

  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");

  if (error) {
    console.error("Google OAuth error callback:", error);
    return NextResponse.redirect(
      getAppRedirectUrl(`/platform?error=google_oauth_denied&details=${encodeURIComponent(error)}`)
    );
  }

  if (!code || !state) {
    return NextResponse.redirect(
      getAppRedirectUrl("/platform?error=invalid_oauth_response")
    );
  }

  let statePayload;
  try {
    // 1. Verify HMAC state and user identity to prevent CSRF
    statePayload = verifyOAuthState(state, session.id);
  } catch (stateErr) {
    const msg = stateErr instanceof Error ? stateErr.message : "Invalid OAuth state";
    console.error("Google OAuth state verification failed:", msg);
    return NextResponse.redirect(
      getAppRedirectUrl(`/platform?error=csrf_state_invalid&details=${encodeURIComponent(msg)}`)
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: statePayload.orgId },
    select: { id: true, slug: true },
  });

  if (!org) {
    return NextResponse.redirect(
      getAppRedirectUrl("/platform?error=organization_not_found")
    );
  }

  if (statePayload.purpose === "USER_GMAIL") {
    const membership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
      select: { status: true },
    });
    if (membership?.status !== "ACTIVE") {
      return NextResponse.redirect(getAppRedirectUrl("/unauthorized"));
    }

    const isAllowedReturnTo =
      statePayload.returnTo &&
      !statePayload.returnTo.startsWith("//") &&
      (statePayload.returnTo === "/select-org" || statePayload.returnTo.startsWith(`/org/${org.slug}/`));
    const safeTarget = isAllowedReturnTo ? statePayload.returnTo! : `/org/${org.slug}/student`;
    const sep = safeTarget.includes("?") ? "&" : "?";

    try {
      const tokens = await exchangeGoogleCodeForTokens(code);
      await saveUserGoogleAccount({
        userId: session.id,
        orgId: org.id,
        email: tokens.email,
        googleSub: tokens.googleSub,
        refreshToken: tokens.refreshToken,
        scope: tokens.scope,
      });

      return NextResponse.redirect(getAppRedirectUrl(`${safeTarget}${sep}google=connected`));
    } catch (exchangeErr) {
      const msg = exchangeErr instanceof Error ? exchangeErr.message : "Failed to connect Google Mail";
      console.error("Failed to complete user Google OAuth integration:", exchangeErr);
      return NextResponse.redirect(
        getAppRedirectUrl(`${safeTarget}${sep}google=error&message=${encodeURIComponent(msg)}`)
      );
    }
  }

  // 2. Authenticated Admin check for org-level Gmail integration
  const isAllowed = await canManageOrganization(session, org.id);
  if (!isAllowed) {
    return NextResponse.redirect(
      getAppRedirectUrl(`/org/${org.slug}/admin?error=unauthorized_admin_required`)
    );
  }

  try {
    // 3. Exchange authorization code for tokens
    const tokens = await exchangeGoogleCodeForTokens(code);

    // 4. Encrypt refresh token and save to organization settings
    await saveGmailIntegration({
      orgId: org.id,
      actorId: session.id,
      email: tokens.email,
      refreshToken: tokens.refreshToken,
      scope: tokens.scope,
    });

    return NextResponse.redirect(
      getAppRedirectUrl(`/org/${org.slug}/admin/integrations/gmail?status=connected`)
    );
  } catch (exchangeErr) {
    const msg = exchangeErr instanceof Error ? exchangeErr.message : "Failed to connect Gmail";
    console.error("Failed to complete Google OAuth integration:", exchangeErr);
    return NextResponse.redirect(
      getAppRedirectUrl(`/org/${org.slug}/admin/integrations/gmail?status=error&message=${encodeURIComponent(msg)}`)
    );
  }
}

