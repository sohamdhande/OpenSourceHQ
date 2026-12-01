import { describe, it, expect, vi, beforeEach } from "vitest";
import { ReportStatus } from "@prisma/client";

const {
  mockPrisma,
  mockSendEmailAsUser,
  mockLogAudit,
} = vi.hoisted(() => ({
  mockPrisma: {
    googleAccount: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
    organizationMembership: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    cohort: {
      findUnique: vi.fn(),
    },
    cohortEnrollment: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    cohortMentor: {
      findMany: vi.fn(),
    },
    organization: {
      findUnique: vi.fn(),
    },
    notification: {
      createMany: vi.fn(),
    },
    dailyReport: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    blocker: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  mockSendEmailAsUser: vi.fn(),
  mockLogAudit: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ default: mockPrisma }));
vi.mock("@/lib/audit", () => ({ logAudit: mockLogAudit }));
vi.mock("@/features/integrations/user-gmail-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/integrations/user-gmail-service")>();
  return {
    ...actual,
    sendEmailAsUser: mockSendEmailAsUser,
  };
});

import { generateGoogleOAuthUrl, verifyOAuthState } from "@/features/integrations/gmail-service";
import { GoogleAccountRequiredError, isUserGoogleConnected } from "@/features/integrations/user-gmail-service";
import { submitDailyReport } from "@/features/reports/reports-service";
import { createBlocker } from "@/features/blockers/blockers-service";
import { notifyCohortMentorsOfDailyReport } from "@/lib/email/report-mailer";
import { notifyCohortMentorsOfBlocker } from "@/lib/email/blocker-mailer";
import type { SessionUser } from "@/server/auth/session";

const menteeUser: SessionUser = {
  id: "mentee-1",
  name: "Alice Mentee",
  email: "alice@example.com",
  status: "ACTIVE",
  timezone: "UTC",
  isPlatformSuperAdmin: false,
  activeOrgId: "org-1",
};

describe("Mentee Google Mail Enforcement & Mentor-Scoped Routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    process.env.APP_SECRET = "test-secret-with-at-least-32-characters";
  });

  it("generates and verifies USER_GMAIL OAuth state with returnTo", () => {
    const { url } = generateGoogleOAuthUrl({
      orgId: "org-1",
      userId: "mentee-1",
      purpose: "USER_GMAIL",
      returnTo: "/org/acme/student",
    });

    const parsed = new URL(url);
    const state = parsed.searchParams.get("state")!;
    const verified = verifyOAuthState(state, "mentee-1");

    expect(verified.purpose).toBe("USER_GMAIL");
    expect(verified.returnTo).toBe("/org/acme/student");
    expect(verified.orgId).toBe("org-1");
  });

  it("reports isUserGoogleConnected=false when missing or revoked, and true when CONNECTED", async () => {
    mockPrisma.googleAccount.findUnique.mockResolvedValueOnce(null);
    expect(await isUserGoogleConnected("mentee-1")).toBe(false);

    mockPrisma.googleAccount.findUnique.mockResolvedValueOnce({
      status: "REVOKED",
      refreshTokenCiphertext: "cipher",
    });
    expect(await isUserGoogleConnected("mentee-1")).toBe(false);

    mockPrisma.googleAccount.findUnique.mockResolvedValueOnce({
      status: "CONNECTED",
      refreshTokenCiphertext: "cipher",
    });
    expect(await isUserGoogleConnected("mentee-1")).toBe(true);
  });

  it("blocks submitDailyReport (SUBMITTED) when mentee has not connected Google Mail", async () => {
    mockPrisma.organizationMembership.findUnique.mockResolvedValue({ status: "ACTIVE", role: "MENTEE" });
    mockPrisma.cohort.findUnique.mockResolvedValue({ organizationId: "org-1", status: "ACTIVE" });
    mockPrisma.cohortEnrollment.findUnique.mockResolvedValue({ status: "ACTIVE" });
    mockPrisma.googleAccount.findUnique.mockResolvedValue(null);

    await expect(
      submitDailyReport(menteeUser, {
        organizationId: "org-1",
        cohortId: "cohort-a",
        menteeId: "mentee-1",
        reportDate: "2026-12-01",
        workDone: "Worked on tests",
        learning: "Learned Vitest",
        nextSteps: "Continue tomorrow",
        status: ReportStatus.SUBMITTED,
      })
    ).rejects.toThrow(GoogleAccountRequiredError);
  });

  it("blocks createBlocker when mentee has not connected Google Mail", async () => {
    mockPrisma.organizationMembership.findUnique.mockResolvedValue({ status: "ACTIVE", role: "MENTEE" });
    mockPrisma.googleAccount.findUnique.mockResolvedValue(null);

    await expect(
      createBlocker(menteeUser, {
        organizationId: "org-1",
        cohortId: "cohort-a",
        title: "Stuck on OAuth",
        description: "Cannot get token",
      })
    ).rejects.toThrow(GoogleAccountRequiredError);
  });

  it("routes daily report emails from mentee Gmail strictly to their cohort mentors", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      name: "Acme Org",
      slug: "acme",
      settings: {},
    });
    mockPrisma.cohort.findUnique.mockResolvedValue({ name: "Cohort Alpha" });
    mockPrisma.cohortMentor.findMany.mockResolvedValue([
      {
        mentor: {
          id: "mentor-a1",
          name: "Mentor Alpha 1",
          email: "mentor.alpha1@example.com",
          notificationPref: { inAppNotifications: true, emailOnReportReview: true },
        },
      },
      {
        mentor: {
          id: "mentor-a2",
          name: "Mentor Alpha 2",
          email: "mentor.alpha2@example.com",
          notificationPref: { inAppNotifications: true, emailOnReportReview: true },
        },
      },
    ]);
    mockSendEmailAsUser.mockResolvedValue({ id: "msg-1" });

    await notifyCohortMentorsOfDailyReport({
      organizationId: "org-1",
      cohortId: "cohort-alpha",
      reportId: "rep-1",
      menteeId: "mentee-1",
      menteeName: "Alice Mentee",
      menteeEmail: "alice@example.com",
      reportDate: new Date("2026-12-01T00:00:00.000Z"),
      status: "SUBMITTED",
      workDone: "Completed API endpoints",
      learning: "Learned Prisma transactions",
      nextSteps: "Write unit tests",
    });

    // Verify query is strictly scoped to cohort-alpha and org-1
    expect(mockPrisma.cohortMentor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          cohortId: "cohort-alpha",
          mentor: expect.objectContaining({
            status: "ACTIVE",
            memberships: expect.objectContaining({
              some: expect.objectContaining({
                organizationId: "org-1",
                status: "ACTIVE",
              }),
            }),
          }),
        }),
      })
    );

    // Sent from mentee-1's Gmail ONLY to Cohort Alpha's mentors
    expect(mockSendEmailAsUser).toHaveBeenCalledTimes(2);
    expect(mockSendEmailAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "mentee-1", to: "mentor.alpha1@example.com" })
    );
    expect(mockSendEmailAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "mentee-1", to: "mentor.alpha2@example.com" })
    );
  });

  it("routes blocker emails from mentee Gmail strictly to all CohortMentors of that cohort", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      name: "Acme Org",
      slug: "acme",
    });
    mockPrisma.cohort.findUnique.mockResolvedValue({ name: "Cohort Alpha" });
    mockPrisma.cohortMentor.findMany.mockResolvedValue([
      { mentor: { id: "mentor-a1", name: "Mentor Alpha 1", email: "mentor.alpha1@example.com" } },
      { mentor: { id: "mentor-a2", name: "Mentor Alpha 2", email: "mentor.alpha2@example.com" } },
    ]);
    mockSendEmailAsUser.mockResolvedValue({ id: "msg-2" });

    await notifyCohortMentorsOfBlocker({
      organizationId: "org-1",
      cohortId: "cohort-alpha",
      blockerId: "blk-1",
      menteeId: "mentee-1",
      menteeName: "Alice Mentee",
      menteeEmail: "alice@example.com",
      title: "DB migration error",
      description: "Shadow DB fails on migration",
      category: "Infrastructure",
      urgency: "HIGH",
    });

    expect(mockPrisma.cohortMentor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ cohortId: "cohort-alpha" }),
      })
    );
    expect(mockSendEmailAsUser).toHaveBeenCalledTimes(2);
    expect(mockSendEmailAsUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "mentee-1",
        to: "mentor.alpha1@example.com",
        subject: expect.stringContaining("Blocker raised by Alice Mentee"),
      })
    );
    expect(mockSendEmailAsUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "mentee-1",
        to: "mentor.alpha2@example.com",
      })
    );
  });
});
