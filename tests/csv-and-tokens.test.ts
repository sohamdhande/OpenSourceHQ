import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/csv";
import { hashAuthToken, issueAuthToken, consumeAuthToken } from "@/server/auth/tokens";
import { isAuthorizedCronRequest } from "@/server/auth/session";
import { httpUrlSchema } from "@/lib/schemas";
import prisma from "@/lib/db";

describe("CSV serialization & formula injection protection", () => {
  it("escapes formula-like leading characters", () => {
    expect(escapeCsvCell("=cmd|'/C calc'!A0")).toBe("'=cmd|'/C calc'!A0");
    expect(escapeCsvCell("+1234")).toBe("'+1234");
    expect(escapeCsvCell("-1+1")).toBe("'-1+1");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
  });

  it("quotes cells containing commas, quotes, or newlines", () => {
    expect(escapeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
    const csv = toCsv(["Name", "Notes"], [["Ada", "Line 1\nLine 2"]]);
    expect(csv).toBe('Name,Notes\r\nAda,"Line 1\nLine 2"\r\n');
  });
});

describe("Auth token hashing & single-use lifecycle", () => {
  it("produces deterministic SHA-256 hex digests", () => {
    const a = hashAuthToken("sample-raw-token-1234567890");
    const b = hashAuthToken("sample-raw-token-1234567890");
    const c = hashAuthToken("different-token-1234567890");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });

  it("enforces single-use and type matching for AuthToken", async () => {
    const user = await prisma.user.create({
      data: {
        name: "Token Test User",
        email: `token-test-${Date.now()}@example.org`,
        status: "ACTIVE",
      },
    });
    try {
      const raw = await issueAuthToken(user.id, "PASSWORD_RESET", 15);
      expect(await consumeAuthToken(raw, "EMAIL_VERIFICATION")).toBeNull();
      const first = await consumeAuthToken(raw, "PASSWORD_RESET");
      expect(first?.userId).toBe(user.id);
      expect(await consumeAuthToken(raw, "PASSWORD_RESET")).toBeNull();
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});

describe("Cron bearer authorization", () => {
  it("validates CRON_SECRET with timing-safe equality", () => {
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "super-secret-cron-token";
    try {
      expect(isAuthorizedCronRequest("Bearer super-secret-cron-token")).toBe(true);
      expect(isAuthorizedCronRequest("Bearer wrong-token")).toBe(false);
      expect(isAuthorizedCronRequest(null)).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prev;
    }
  });
});

describe("httpUrlSchema", () => {
  it("rejects javascript: and data: URLs while allowing http/https", () => {
    expect(httpUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);
    expect(httpUrlSchema.safeParse("data:text/html,<script>alert(1)</script>").success).toBe(false);
    expect(httpUrlSchema.safeParse("https://github.com/nstsdc/opensourcehq").success).toBe(true);
  });
});
