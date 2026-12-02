import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockSendGmailMessage, mockPrisma } = vi.hoisted(() => ({
  mockSendGmailMessage: vi.fn(),
  mockPrisma: {
    organizationMembership: { findMany: vi.fn() },
    organization: { findMany: vi.fn() },
    cohortEnrollment: { findMany: vi.fn() },
    dailyReport: { findMany: vi.fn() },
    taskAssignment: { findMany: vi.fn() },
    event: { findMany: vi.fn() },
    notification: { findMany: vi.fn(), createMany: vi.fn() },
    $queryRaw: vi.fn(),
    rateLimitBucket: { deleteMany: vi.fn() },
  },
}));

vi.mock("@/lib/db", () => ({ default: mockPrisma }));
vi.mock("@/features/integrations/gmail-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/integrations/gmail-service")>();
  return {
    ...actual,
    sendGmailMessage: mockSendGmailMessage,
  };
});

import { dispatchPasswordResetEmail } from "@/lib/email/auth-mailer";
import { GET as getCronReminders } from "@/app/api/cron/reminders/route";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { filterActivitiesByDate } from "@/components/github/github-command-center";

describe("Audit Fixes Verification", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "super-secret-cron-token-32-chars-min";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("escapes HTML in user display name inside auth-mailer emails", async () => {
    mockPrisma.organizationMembership.findMany.mockResolvedValue([
      {
        organization: {
          id: "org-1",
          archivedAt: null,
          settings: { gmail: { connected: true } },
        },
      },
    ]);
    mockSendGmailMessage.mockResolvedValue({ id: "msg-1" });

    const sent = await dispatchPasswordResetEmail({
      userId: "user-1",
      email: "user@example.com",
      name: '<a href="https://evil.example">Click Me</a>',
      token: "reset-token-123456",
    });

    expect(sent).toBe(true);
    expect(mockSendGmailMessage).toHaveBeenCalledTimes(1);
    const html = mockSendGmailMessage.mock.calls[0][0].html as string;
    expect(html).not.toContain('<a href="https://evil.example">');
    expect(html).toContain("&lt;a href=&quot;https://evil.example&quot;&gt;Click Me&lt;/a&gt;");
  });

  it("rejects unauthorized cron/reminders requests and deduplicates notifications", async () => {
    const unauthReq = new NextRequest("http://localhost:3000/api/cron/reminders");
    const unauthRes = await getCronReminders(unauthReq);
    expect(unauthRes.status).toBe(401);

    mockPrisma.organization.findMany.mockResolvedValue([
      {
        id: "org-1",
        slug: "acme",
        name: "Acme",
        timezone: "UTC",
        settings: { gmail: { connected: false } },
      },
    ]);
    mockPrisma.cohortEnrollment.findMany.mockResolvedValue([
      {
        menteeId: "mentee-1",
        mentee: { id: "mentee-1", email: "m1@example.com", notificationPref: null },
      },
      {
        menteeId: "mentee-2",
        mentee: { id: "mentee-2", email: "m2@example.com", notificationPref: null },
      },
    ]);
    mockPrisma.dailyReport.findMany.mockResolvedValue([]);
    mockPrisma.taskAssignment.findMany.mockResolvedValue([]);
    mockPrisma.event.findMany.mockResolvedValue([]);
    // mentee-1 already received today's reminder
    mockPrisma.notification.findMany.mockImplementation(async ({ where }) => {
      const keys: string[] = where?.dedupeKey?.in || [];
      return keys.filter((k) => k.includes("mentee-1")).map((dedupeKey) => ({ dedupeKey }));
    });
    mockPrisma.notification.createMany.mockResolvedValue({ count: 1 });

    const authReq = new NextRequest("http://localhost:3000/api/cron/reminders", {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const authRes = await getCronReminders(authReq);
    const json = await authRes.json();

    expect(authRes.status).toBe(200);
    expect(json.notificationsCreated).toBe(1);
    expect(mockPrisma.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ userId: "mentee-2" })],
      })
    );
  });

  it("getClientIp prefers cf-connecting-ip, x-real-ip, and rightmost x-forwarded-for", () => {
    const spoofedReq = new NextRequest("http://localhost:3000/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.20" },
    });
    expect(getClientIp(spoofedReq)).toBe("198.51.100.20");

    const cfReq = new NextRequest("http://localhost:3000/api/auth/login", {
      headers: {
        "cf-connecting-ip": "203.0.113.5",
        "x-forwarded-for": "1.2.3.4, 198.51.100.20",
      },
    });
    expect(getClientIp(cfReq)).toBe("203.0.113.5");
  });

  it("checkRateLimit blocks when PostgreSQL bucket count exceeds maxAttempts", async () => {
    const future = new Date(Date.now() + 60_000);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ count: 15, resetAt: future }]);
    expect(await checkRateLimit("login:1.2.3.4:a@b.com", 15, 300_000)).toEqual({ allowed: true });

    mockPrisma.$queryRaw.mockResolvedValueOnce([{ count: 16, resetAt: future }]);
    const blocked = await checkRateLimit("login:1.2.3.4:a@b.com", 15, 300_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("filterActivitiesByDate matches exact UTC day and ignores invalid dates", () => {
    const items = [
      { id: "1", occurredAt: "2026-09-12T10:00:00.000Z" },
      { id: "2", occurredAt: "2026-09-13T00:15:00.000Z" },
      { id: "3", occurredAt: "not-a-date" },
    ];
    expect(filterActivitiesByDate(items, "2026-09-12").map((i) => i.id)).toEqual(["1"]);
    expect(filterActivitiesByDate(items, null)).toEqual([]);
  });
});

