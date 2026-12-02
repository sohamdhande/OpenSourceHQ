import crypto from "crypto";
import prisma from "@/lib/db";
import { Prisma } from "@prisma/client";
import { encryptToken, decryptToken } from "@/lib/encryption";
import { logAudit } from "@/lib/audit";

export interface GmailSettings {
  connected: boolean;
  email?: string;
  refreshTokenCiphertext?: string;
  scope?: string;
  connectedAt?: string;
  connectedByUserId?: string;
  needsReconnect?: boolean;
  lastError?: string | null;
}

export function getGoogleOAuthClientConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ||
    `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/auth/google/callback`;

  return { clientId, clientSecret, redirectUri };
}

function getSecretKey(): string {
  const secret =
    process.env.APP_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.APP_ENCRYPTION_KEY;
  if (process.env.NODE_ENV === "production" && (!secret || secret.length < 32)) {
    throw new Error("APP_SECRET, AUTH_SECRET, or APP_ENCRYPTION_KEY (32+ chars) must be configured in production.");
  }
  return secret || "development-oauth-state-signing-key-minimum-32-chars";
}

export interface GoogleOAuthState {
  orgId: string;
  userId: string;
  purpose?: "ORG_GMAIL" | "USER_GMAIL";
  returnTo?: string;
  timestamp: number;
  nonce: string;
}

/**
 * Generates an HMAC-signed state parameter to prevent CSRF during Google OAuth.
 */
export function signOAuthState(payload: GoogleOAuthState): string {
  const serialized = JSON.stringify(payload);
  const hmac = crypto.createHmac("sha256", getSecretKey());
  hmac.update(serialized);
  const signature = hmac.digest("base64url");
  const data = Buffer.from(serialized).toString("base64url");
  return `${data}.${signature}`;
}

/**
 * Validates and decodes the HMAC-signed state parameter.
 * Enforces 10-minute expiry and matching user id.
 */
export function verifyOAuthState(state: string, currentUserId: string): GoogleOAuthState {
  if (!state || !state.includes(".")) {
    throw new Error("INVALID_STATE_FORMAT");
  }

  const [dataPart, signaturePart] = state.split(".");
  const serialized = Buffer.from(dataPart, "base64url").toString("utf8");

  const hmac = crypto.createHmac("sha256", getSecretKey());
  hmac.update(serialized);
  const expectedSignature = hmac.digest("base64url");

  const sigBuf = Buffer.from(signaturePart || "", "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new Error("STATE_SIGNATURE_MISMATCH");
  }

  const payload: GoogleOAuthState = JSON.parse(serialized);

  // Enforce 10-minute TTL
  const TEN_MINUTES_MS = 10 * 60 * 1000;
  if (Date.now() - payload.timestamp > TEN_MINUTES_MS) {
    throw new Error("STATE_EXPIRED");
  }

  // Enforce that the user initiating the OAuth flow is the one completing it
  if (payload.userId !== currentUserId) {
    throw new Error("STATE_USER_MISMATCH");
  }

  return payload;
}

/**
 * Builds the Google OAuth 2.0 authorization URL with requested scopes and offline access.
 */
export function generateGoogleOAuthUrl({
  orgId,
  userId,
  purpose = "ORG_GMAIL",
  returnTo,
}: {
  orgId: string;
  userId: string;
  purpose?: "ORG_GMAIL" | "USER_GMAIL";
  returnTo?: string;
}): { url: string; state: string } {
  const { clientId, redirectUri } = getGoogleOAuthClientConfig();
  if (!clientId) {
    throw new Error("GOOGLE_CLIENT_ID environment variable is missing.");
  }

  const statePayload: GoogleOAuthState = {
    orgId,
    userId,
    purpose,
    ...(returnTo ? { returnTo } : {}),
    timestamp: Date.now(),
    nonce: crypto.randomBytes(16).toString("hex"),
  };

  const state = signOAuthState(statePayload);

  // Scopes: openid, userinfo.email, and gmail.send
  const scopes = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/gmail.send",
  ].join(" ");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes,
    access_type: "offline", // Required to receive a refresh token
    prompt: "consent", // Forces consent screen to ensure refresh token is returned
    include_granted_scopes: "true",
    state,
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
  };
}

/**
 * Exchanges Google authorization code for access and refresh tokens.
 */
export async function exchangeGoogleCodeForTokens(code: string) {
  const { clientId, clientSecret, redirectUri } = getGoogleOAuthClientConfig();
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) not configured.");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    const errorBody = await tokenRes.text();
    console.error("Google token exchange error:", errorBody);
    throw new Error(`Google token exchange failed: ${tokenRes.status}`);
  }

  const tokenData = await tokenRes.json();
  const accessToken = tokenData.access_token as string;
  const refreshToken = tokenData.refresh_token as string | undefined;
  const scope = tokenData.scope as string;

  // Retrieve user email to know which Gmail address was connected
  const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  let email = "unknown@gmail.com";
  let googleSub: string | undefined;
  if (userRes.ok) {
    const userData = await userRes.json();
    email = userData.email || email;
    googleSub = typeof userData.id === "string" ? userData.id : undefined;
  }

  return {
    accessToken,
    refreshToken,
    scope,
    email,
    googleSub,
  };
}

/**
 * Stores the connected Gmail configuration in the organization settings with encrypted refresh token.
 */
export async function saveGmailIntegration({
  orgId,
  actorId,
  email,
  refreshToken,
  scope,
}: {
  orgId: string;
  actorId: string;
  email: string;
  refreshToken?: string;
  scope?: string;
}) {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { id: true, settings: true },
  });

  if (!org) throw new Error("Organization not found.");

  const currentSettings = (org.settings as Record<string, unknown>) || {};
  const currentGmail = (currentSettings.gmail as GmailSettings) || {};

  // If Google did not return a new refresh token (e.g. re-auth), retain the previous encrypted one
  let refreshTokenCiphertext = currentGmail.refreshTokenCiphertext;
  if (refreshToken) {
    refreshTokenCiphertext = encryptToken(refreshToken);
  }

  if (!refreshTokenCiphertext) {
    throw new Error("No refresh token received from Google. Disconnect and re-authorize with consent prompt.");
  }

  const updatedGmail: GmailSettings = {
    connected: true,
    email,
    refreshTokenCiphertext,
    scope: scope || currentGmail.scope || "openid email https://www.googleapis.com/auth/gmail.send",
    connectedAt: new Date().toISOString(),
    connectedByUserId: actorId,
    needsReconnect: false,
    lastError: null,
  };

  await prisma.organization.update({
    where: { id: orgId },
    data: {
      settings: {
        ...currentSettings,
        gmail: updatedGmail as unknown as Prisma.InputJsonValue,
      } as Prisma.InputJsonObject,
    },
  });

  await logAudit({
    organizationId: orgId,
    actorId,
    action: "GMAIL_INTEGRATION_CONNECTED",
    targetType: "Organization",
    targetId: orgId,
    metadata: { email, scope },
  });

  return updatedGmail;
}

/**
 * Disconnects the Gmail integration for an organization.
 */
export async function disconnectGmail(orgId: string, actorId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { id: true, settings: true },
  });

  if (!org) throw new Error("Organization not found.");

  const currentSettings = (org.settings as Record<string, unknown>) || {};
  const { gmail, ...remainingSettings } = currentSettings;

  await prisma.organization.update({
    where: { id: orgId },
    data: { settings: remainingSettings as unknown as Prisma.InputJsonValue },
  });

  await logAudit({
    organizationId: orgId,
    actorId,
    action: "GMAIL_INTEGRATION_DISCONNECTED",
    targetType: "Organization",
    targetId: orgId,
  });

  orgTokenCache.delete(orgId);
  return { success: true };
}

const TOKEN_CACHE_TTL_MS = 45 * 60 * 1000;
const orgTokenCache = new Map<string, Promise<{ accessToken: string; fromEmail: string; expiresAt: number }>>();

/**
 * Fetches a valid access token using the encrypted refresh token (cached for 45m, coalescing concurrent calls).
 */
export async function getGmailAccessToken(orgId: string, forceRefresh = false): Promise<{ accessToken: string; fromEmail: string }> {
  if (!forceRefresh) {
    const cached = orgTokenCache.get(orgId);
    if (cached) {
      try {
        const value = await cached;
        if (value.expiresAt > Date.now()) {
          return { accessToken: value.accessToken, fromEmail: value.fromEmail };
        }
      } catch {
        orgTokenCache.delete(orgId);
      }
    }
  }

  const pending = (async () => {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { settings: true },
    });

    const settings = (org?.settings as Record<string, unknown>) || {};
    const gmail = settings.gmail as GmailSettings | undefined;

    if (!gmail?.connected || !gmail.refreshTokenCiphertext) {
      throw new Error("GMAIL_NOT_CONNECTED");
    }

    const refreshToken = decryptToken(gmail.refreshTokenCiphertext);
    if (!refreshToken) {
      throw new Error("GMAIL_REFRESH_TOKEN_DECRYPTION_FAILED");
    }

    const { clientId, clientSecret } = getGoogleOAuthClientConfig();
    if (!clientId || !clientSecret) {
      throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing");
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });

    if (!tokenRes.ok) {
      const err = await tokenRes.text();
      console.error("Failed to refresh Gmail access token:", err);
      const isRevoked = err.includes("invalid_grant");
      const lastError = isRevoked
        ? "Google OAuth refresh token expired or was revoked (apps in Testing mode expire tokens every 7 days). Reconnect Gmail and publish your Google OAuth consent screen to Production."
        : `Google token refresh failed (${tokenRes.status}). Reconnect Gmail to continue sending emails.`;
      await prisma.organization.update({
        where: { id: orgId },
        data: {
          settings: {
            ...settings,
            gmail: {
              ...gmail,
              needsReconnect: true,
              lastError,
            },
          } as unknown as Prisma.InputJsonObject,
        },
      }).catch(() => {});
      throw new Error(lastError);
    }

    const tokenData = await tokenRes.json();
    return {
      accessToken: tokenData.access_token as string,
      fromEmail: gmail.email || "notifications@opensourcehq.local",
      expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
    };
  })();

  orgTokenCache.set(orgId, pending);
  try {
    const value = await pending;
    return { accessToken: value.accessToken, fromEmail: value.fromEmail };
  } catch (err) {
    orgTokenCache.delete(orgId);
    throw err;
  }
}

/**
 * Encodes an email into RFC 2822 format and sends it via Gmail API users.messages.send.
 */
export async function sendRawGmailMessage({
  accessToken,
  fromHeader,
  to,
  subject,
  html,
  text,
  replyTo,
}: {
  accessToken: string;
  fromHeader: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}): Promise<{ id: string }> {
  const boundary = `__boundary_${crypto.randomBytes(12).toString("hex")}__`;
  const plainTextBody = text || html.replace(/<[^>]+>/g, " ").trim();

  const messageParts = [
    `From: ${fromHeader}`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(plainTextBody).toString("base64"),
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(html).toString("base64"),
    ``,
    `--${boundary}--`,
  ];

  const rawMessage = messageParts.join("\r\n");
  const encodedMessage = Buffer.from(rawMessage).toString("base64url");

  const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw: encodedMessage }),
  });

  if (!sendRes.ok) {
    const errorBody = await sendRes.text();
    console.error("Gmail API users.messages.send failed:", errorBody);
    throw new Error(`Gmail API send failed: ${sendRes.status}`);
  }

  const result = await sendRes.json();
  return { id: result.id };
}

/**
 * Encodes an email into RFC 2822 format and sends it via the organization's Gmail API account.
 */
export async function sendGmailMessage({
  orgId,
  to,
  subject,
  html,
  text,
}: {
  orgId: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<{ id: string }> {
  const { accessToken, fromEmail } = await getGmailAccessToken(orgId);
  try {
    return await sendRawGmailMessage({
      accessToken,
      fromHeader: `OpenSourceHQ <${fromEmail}>`,
      to,
      subject,
      html,
      text,
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("401")) {
      orgTokenCache.delete(orgId);
      const refreshed = await getGmailAccessToken(orgId, true);
      return sendRawGmailMessage({
        accessToken: refreshed.accessToken,
        fromHeader: `OpenSourceHQ <${refreshed.fromEmail}>`,
        to,
        subject,
        html,
        text,
      });
    }
    throw err;
  }
}

/**
 * Returns the current Gmail integration status for an organization (safe for client inspection).
 */
export async function getGmailIntegrationStatus(orgId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });

  const settings = (org?.settings as Record<string, unknown>) || {};
  const gmail = (settings.gmail as GmailSettings) || null;

  const { clientId, clientSecret, redirectUri } = getGoogleOAuthClientConfig();
  const configured = Boolean(clientId && clientSecret);

  if (!gmail?.connected) {
    return {
      configured,
      connected: false,
      redirectUri,
    };
  }

  return {
    configured,
    connected: true,
    needsReconnect: Boolean(gmail.needsReconnect),
    lastError: gmail.lastError ?? null,
    email: gmail.email,
    connectedAt: gmail.connectedAt,
    scope: gmail.scope,
    redirectUri,
  };
}
