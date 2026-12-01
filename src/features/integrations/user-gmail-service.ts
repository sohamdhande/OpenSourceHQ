import prisma from "@/lib/db";
import { GoogleConnectionStatus } from "@prisma/client";
import { encryptToken, decryptToken } from "@/lib/encryption";
import { logAudit } from "@/lib/audit";
import { getGoogleOAuthClientConfig, sendRawGmailMessage } from "./gmail-service";

export class GoogleAccountRequiredError extends Error {
  readonly code = "GOOGLE_ACCOUNT_REQUIRED";
  constructor(message = "Connect your Google Mail account before accessing the mentee portal or submitting logs and blockers.") {
    super(message);
    this.name = "GoogleAccountRequiredError";
  }
}

export async function isUserGoogleConnected(userId: string): Promise<boolean> {
  const account = await prisma.googleAccount.findUnique({
    where: { userId },
    select: { status: true, refreshTokenCiphertext: true },
  });
  return Boolean(account && account.status === GoogleConnectionStatus.CONNECTED && account.refreshTokenCiphertext);
}

export async function requireUserGoogleConnected(userId: string): Promise<void> {
  const connected = await isUserGoogleConnected(userId);
  if (!connected) {
    throw new GoogleAccountRequiredError();
  }
}

export async function getUserGoogleStatus(userId: string) {
  const { clientId, clientSecret } = getGoogleOAuthClientConfig();
  const configured = Boolean(clientId && clientSecret);
  const account = await prisma.googleAccount.findUnique({
    where: { userId },
    select: {
      email: true,
      status: true,
      connectedAt: true,
      lastUsedAt: true,
      lastError: true,
    },
  });

  if (!account) {
    return { configured, connected: false as const };
  }

  return {
    configured,
    connected: account.status === GoogleConnectionStatus.CONNECTED,
    status: account.status,
    email: account.email,
    connectedAt: account.connectedAt.toISOString(),
    lastUsedAt: account.lastUsedAt?.toISOString() ?? null,
    lastError: account.lastError,
  };
}

export async function saveUserGoogleAccount({
  userId,
  orgId,
  email,
  googleSub,
  refreshToken,
  scope,
}: {
  userId: string;
  orgId: string;
  email: string;
  googleSub?: string;
  refreshToken?: string;
  scope?: string;
}) {
  const existing = await prisma.googleAccount.findUnique({
    where: { userId },
    select: { refreshTokenCiphertext: true, scope: true },
  });

  const refreshTokenCiphertext = refreshToken ? encryptToken(refreshToken) : existing?.refreshTokenCiphertext;
  if (!refreshTokenCiphertext) {
    throw new Error("No refresh token received from Google. Please try connecting again and grant offline access.");
  }

  const resolvedScope = scope || existing?.scope || "openid email https://www.googleapis.com/auth/gmail.send";

  const account = await prisma.googleAccount.upsert({
    where: { userId },
    create: {
      userId,
      googleSub: googleSub || null,
      email,
      refreshTokenCiphertext,
      scope: resolvedScope,
      status: GoogleConnectionStatus.CONNECTED,
      connectedAt: new Date(),
      lastError: null,
    },
    update: {
      googleSub: googleSub || undefined,
      email,
      refreshTokenCiphertext,
      scope: resolvedScope,
      status: GoogleConnectionStatus.CONNECTED,
      connectedAt: new Date(),
      lastError: null,
    },
    select: {
      id: true,
      userId: true,
      email: true,
      status: true,
      connectedAt: true,
    },
  });

  await logAudit({
    organizationId: orgId,
    actorId: userId,
    action: "USER_GOOGLE_CONNECTED",
    targetType: "GoogleAccount",
    targetId: account.id,
    metadata: { email },
  });

  return account;
}

const USER_TOKEN_CACHE_TTL_MS = 45 * 60 * 1000;
const userTokenCache = new Map<string, Promise<{ accessToken: string; fromEmail: string; expiresAt: number }>>();

export async function getUserGmailAccessToken(
  userId: string,
  forceRefresh = false
): Promise<{ accessToken: string; fromEmail: string }> {
  if (!forceRefresh) {
    const cached = userTokenCache.get(userId);
    if (cached) {
      try {
        const value = await cached;
        if (value.expiresAt > Date.now()) {
          return { accessToken: value.accessToken, fromEmail: value.fromEmail };
        }
      } catch {
        userTokenCache.delete(userId);
      }
    }
  }

  const pending = (async () => {
    const account = await prisma.googleAccount.findUnique({
      where: { userId },
      select: { email: true, status: true, refreshTokenCiphertext: true },
    });

    if (!account || account.status !== GoogleConnectionStatus.CONNECTED || !account.refreshTokenCiphertext) {
      throw new GoogleAccountRequiredError();
    }

    const refreshToken = decryptToken(account.refreshTokenCiphertext);
    if (!refreshToken) {
      await prisma.googleAccount.update({
        where: { userId },
        data: { status: GoogleConnectionStatus.ERROR, lastError: "Token decryption failed." },
      });
      throw new Error("GOOGLE_REFRESH_TOKEN_DECRYPTION_FAILED");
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
      const errText = await tokenRes.text();
      const isRevoked = errText.includes("invalid_grant");
      await prisma.googleAccount.update({
        where: { userId },
        data: {
          status: isRevoked ? GoogleConnectionStatus.REVOKED : GoogleConnectionStatus.ERROR,
          lastError: isRevoked ? "Google access was revoked or expired. Reconnect your Google Mail." : `Token refresh failed (${tokenRes.status})`,
        },
      });
      throw new Error(isRevoked ? "GOOGLE_TOKEN_REVOKED" : "GOOGLE_TOKEN_REFRESH_FAILED");
    }

    const tokenData = await tokenRes.json();
    return {
      accessToken: tokenData.access_token as string,
      fromEmail: account.email,
      expiresAt: Date.now() + USER_TOKEN_CACHE_TTL_MS,
    };
  })();

  userTokenCache.set(userId, pending);
  try {
    const value = await pending;
    return { accessToken: value.accessToken, fromEmail: value.fromEmail };
  } catch (err) {
    userTokenCache.delete(userId);
    throw err;
  }
}

function sanitizeHeaderName(name: string): string {
  return name.replace(/[\r\n<>"]/g, " ").trim() || "OpenSourceHQ Member";
}

export async function sendEmailAsUser({
  userId,
  to,
  subject,
  html,
  text,
}: {
  userId: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<{ id: string }> {
  const [user, { accessToken, fromEmail }] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    getUserGmailAccessToken(userId),
  ]);

  const safeName = sanitizeHeaderName(user?.name || "OpenSourceHQ Mentee");
  let result: { id: string };
  try {
    result = await sendRawGmailMessage({
      accessToken,
      fromHeader: `${safeName} <${fromEmail}>`,
      to,
      subject,
      html,
      text,
      replyTo: fromEmail,
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("401")) {
      userTokenCache.delete(userId);
      const refreshed = await getUserGmailAccessToken(userId, true);
      result = await sendRawGmailMessage({
        accessToken: refreshed.accessToken,
        fromHeader: `${safeName} <${refreshed.fromEmail}>`,
        to,
        subject,
        html,
        text,
        replyTo: refreshed.fromEmail,
      });
    } else {
      throw err;
    }
  }

  await prisma.googleAccount.update({
    where: { userId },
    data: { lastUsedAt: new Date(), lastError: null },
  });

  return result;
}

