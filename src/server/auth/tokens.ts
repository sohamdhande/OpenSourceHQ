import crypto from "crypto";
import { AuthTokenType } from "@prisma/client";
import prisma from "@/lib/db";

export function hashAuthToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Generates a single-use cryptographic token, invalidates any prior unused
 * tokens of the same type for the user, and stores only its SHA-256 hash.
 */
export async function issueAuthToken(
  userId: string,
  type: AuthTokenType,
  ttlMinutes: number
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashAuthToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
  const now = new Date();

  await prisma.$transaction([
    prisma.authToken.updateMany({
      where: { userId, type, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.authToken.create({
      data: { userId, type, tokenHash, expiresAt },
    }),
  ]);

  return rawToken;
}

/**
 * Atomically validates and consumes a single-use token.
 * Returns the owning userId if valid, or null if invalid/expired/already used.
 */
export async function consumeAuthToken(
  rawToken: string,
  type: AuthTokenType
): Promise<{ userId: string } | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashAuthToken(rawToken);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const record = await tx.authToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, type: true, usedAt: true, expiresAt: true },
    });
    if (!record || record.type !== type || record.usedAt !== null || record.expiresAt <= now) {
      return null;
    }
    const updated = await tx.authToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (updated.count !== 1) return null;
    return { userId: record.userId };
  });
}

