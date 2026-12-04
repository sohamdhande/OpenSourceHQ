import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockGetSession, mockPrisma } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockPrisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    notificationPreference: { upsert: vi.fn() },
    webhookDelivery: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    gitHubInstallation: { findUnique: vi.fn() },
    repository: { findFirst: vi.fn() },
    gitHubAccount: { findFirst: vi.fn() },
    gitHubActivity: { upsert: vi.fn() },
  },
}));

vi.mock("@/lib/db", () => ({ default: mockPrisma }));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return { ...actual, getSession: mockGetSession };
});

import { PATCH as patchProfile } from "@/app/api/settings/profile/route";
import { PATCH as patchNotifications } from "@/app/api/settings/notifications/route";
import { GET as getCronGithubSync } from "@/app/api/cron/github-sync/route";
import { processWebhookDelivery } from "@/features/github/github-service";

describe("Settings, Cron Auth, and Webhook Activity Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      id: "user-1",
      email: "user@example.com",
      name: "User One",
      role: "MENTEE",
    });
  });

  it("PATCH /api/settings/profile persists timezone and rejects bad JSON or partial password", async () => {
    const badJsonReq = new NextRequest("http://localhost:3000/api/settings/profile", {
      method: "PATCH",
      body: "{not-json",
    });
    expect((await patchProfile(badJsonReq)).status).toBe(400);

    const partialPwReq = new NextRequest("http://localhost:3000/api/settings/profile", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword: "", newPassword: "new-password-123" }),
    });
    expect((await patchProfile(partialPwReq)).status).toBe(400);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();

    mockPrisma.user.update.mockResolvedValue({
      id: "user-1",
      name: "User One",
      email: "user@example.com",
      timezone: "America/New_York",
    });
    const okReq = new NextRequest("http://localhost:3000/api/settings/profile", {
      method: "PATCH",
      body: JSON.stringify({ name: "User One", timezone: "America/New_York" }),
    });
    const res = await patchProfile(okReq);
    expect(res.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: "User One", timezone: "America/New_York" },
      })
    );
  });

  it("PATCH /api/settings/notifications validates JSON and field types", async () => {
    const badJsonReq = new NextRequest("http://localhost:3000/api/settings/notifications", {
      method: "PATCH",
      body: "{bad",
    });
    expect((await patchNotifications(badJsonReq)).status).toBe(400);

    const badTypeReq = new NextRequest("http://localhost:3000/api/settings/notifications", {
      method: "PATCH",
      body: JSON.stringify({ emailOnTaskAssignment: "yes" }),
    });
    expect((await patchNotifications(badTypeReq)).status).toBe(400);
    expect(mockPrisma.notificationPreference.upsert).not.toHaveBeenCalled();
  });

  it("GET /api/cron/github-sync rejects unauthorized requests", async () => {
    const res = await getCronGithubSync(new NextRequest("http://localhost:3000/api/cron/github-sync"));
    expect(res.status).toBe(401);
  });

  it("webhook scopes commit IDs by repository and marks merged PRs separately from closed PRs", async () => {
    mockPrisma.webhookDelivery.findUnique.mockResolvedValue(null);
    mockPrisma.webhookDelivery.upsert.mockResolvedValue({ id: "wd-1" });
    mockPrisma.webhookDelivery.update.mockResolvedValue({});
    mockPrisma.gitHubInstallation.findUnique.mockResolvedValue({
      organizationId: "org-1",
      suspendedAt: null,
    });
    mockPrisma.repository.findFirst.mockResolvedValue({
      id: "repo-99",
      organizationId: "org-1",
      fullName: "acme/app",
    });
    mockPrisma.gitHubAccount.findFirst.mockResolvedValue({ id: "gha-1", userId: "user-1" });
    mockPrisma.gitHubActivity.upsert.mockResolvedValue({});

    await processWebhookDelivery({
      deliveryId: "deliv-push-1",
      eventType: "push",
      action: null,
      rawPayload: {
        installation: { id: 555 },
        repository: { id: 123, full_name: "acme/app" },
        sender: { id: 7, login: "octocat" },
        commits: [{ id: "abc123", message: "Fix bug", timestamp: "2026-12-04T10:00:00Z" }],
      },
    });
    expect(mockPrisma.gitHubActivity.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId_providerEventId: {
            organizationId: "org-1",
            providerEventId: "commit_repo-99_abc123",
          },
        },
      })
    );

    await processWebhookDelivery({
      deliveryId: "deliv-pr-merge-1",
      eventType: "pull_request",
      action: "closed",
      rawPayload: {
        installation: { id: 555 },
        repository: { id: 123, full_name: "acme/app" },
        sender: { id: 7, login: "octocat" },
        pull_request: {
          number: 42,
          title: "Add feature",
          body: "",
          merged: true,
          closed_at: "2026-12-04T10:05:00Z",
        },
      },
    });
    expect(mockPrisma.gitHubActivity.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId_providerEventId: {
            organizationId: "org-1",
            providerEventId: "pr_repo-99_42_merged",
          },
        },
        create: expect.objectContaining({ activityType: "PULL_REQUEST_MERGED" }),
      })
    );
  });
});
