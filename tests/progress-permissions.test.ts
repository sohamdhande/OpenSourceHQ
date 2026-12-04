import { describe, it, expect, beforeAll, afterAll } from "vitest";
import prisma from "@/lib/db";
import { OrgRole, UserStatus } from "@prisma/client";
import type { SessionUser } from "@/server/auth/session";
import {
  getMenteeProgressTimeline,
  getVerifyContext,
} from "@/features/progress/timeline-service";
import { getCohortPulseMatrix } from "@/features/progress/cohort-pulse-service";
import { getMenteePrLifecycle } from "@/features/progress/pr-lifecycle-service";
import {
  listBreakthroughs,
  toggleBreakthroughPublish,
} from "@/features/progress/breakthroughs-service";
import {
  getCheckInBrief,
  updateCheckInAgenda,
} from "@/features/progress/checkin-brief-service";
import {
  getCohortTrajectory,
  getSkillCompetencyMap,
} from "@/features/progress/trajectory-competency-service";
import { buildImpactDossier } from "@/features/progress/dossier-service";
import { createSelfCohortBridge } from "@/features/progress/self-bridge-service";
import { dispatchWeeklyDigest } from "@/features/progress/weekly-digest-service";

describe("OpenSourceHQ Progress Engine — Multi-Tenant & Privacy Isolation", () => {
  let orgAId: string;
  let orgBId: string;
  let cohort1Id: string;

  let devonSession: SessionUser;
  let kavitaSession: SessionUser;
  let jordanSession: SessionUser;
  let cohort1MentorSession: SessionUser;
  let observerSession: SessionUser;
  let orgBUserSession: SessionUser;

  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  beforeAll(async () => {
    const orgA = await prisma.organization.findUniqueOrThrow({
      where: { slug: "nstsdc" },
      include: { cohorts: { orderBy: { createdAt: "asc" } } },
    });
    orgAId = orgA.id;
    cohort1Id = orgA.cohorts[0].id;

    const [devon, kavita, jordan, maria] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "devon.mentee@nstsdc.org" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "kavita.mentee@nstsdc.org" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "jordan.mentee@nstsdc.org" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "maria.mentor@nstsdc.org" } }),
    ]);

    const makeSession = (
      u: { id: string; name: string; email: string; timezone: string },
      orgId: string,
      orgSlug: string,
      orgName: string,
      role: OrgRole
    ): SessionUser => ({
      id: u.id,
      name: u.name,
      email: u.email,
      timezone: u.timezone,
      status: UserStatus.ACTIVE,
      isPlatformSuperAdmin: false,
      activeOrgId: orgId,
      activeOrgRole: role,
      activeOrgSlug: orgSlug,
      activeOrgName: orgName,
    });

    devonSession = makeSession(devon, orgAId, orgA.slug, orgA.name, OrgRole.MENTEE);
    kavitaSession = makeSession(kavita, orgAId, orgA.slug, orgA.name, OrgRole.MENTEE);
    jordanSession = makeSession(jordan, orgAId, orgA.slug, orgA.name, OrgRole.MENTEE);
    cohort1MentorSession = makeSession(maria, orgAId, orgA.slug, orgA.name, OrgRole.MENTOR);

    // Ephemeral Observer in Org A
    const obsUser = await prisma.user.create({
      data: {
        name: "Ephemeral Observer",
        email: `observer-${Date.now()}@nstsdc.local`,
        status: UserStatus.ACTIVE,
        memberships: {
          create: {
            organizationId: orgAId,
            role: OrgRole.OBSERVER,
            status: "ACTIVE",
          },
        },
      },
    });
    createdUserIds.push(obsUser.id);
    observerSession = makeSession(obsUser, orgAId, orgA.slug, orgA.name, OrgRole.OBSERVER);

    // Ephemeral Org B + user
    const orgB = await prisma.organization.create({
      data: {
        name: "Isolated Org B",
        slug: `isolated-org-b-${Date.now()}`,
      },
    });
    createdOrgIds.push(orgB.id);
    orgBId = orgB.id;

    const orgBUser = await prisma.user.create({
      data: {
        name: "Org B Admin",
        email: `admin-b-${Date.now()}@orgb.local`,
        status: UserStatus.ACTIVE,
        memberships: {
          create: {
            organizationId: orgBId,
            role: OrgRole.ORG_ADMIN,
            status: "ACTIVE",
          },
        },
      },
    });
    createdUserIds.push(orgBUser.id);
    orgBUserSession = makeSession(orgBUser, orgBId, orgB.slug, orgB.name, OrgRole.ORG_ADMIN);
  });

  afterAll(async () => {
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdOrgIds.length) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
  });

  it("blocks peer mentees from reading another mentee's individual Progress Engine views", async () => {
    await expect(
      getMenteeProgressTimeline(kavitaSession, {
        organizationId: orgAId,
        menteeId: devonSession.id,
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      getMenteePrLifecycle(kavitaSession, orgAId, devonSession.id)
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      getCheckInBrief(kavitaSession, orgAId, devonSession.id)
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      getSkillCompetencyMap(kavitaSession, orgAId, devonSession.id)
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      buildImpactDossier(kavitaSession, orgAId, devonSession.id)
    ).rejects.toThrow(/Unauthorized/i);

    const devonBreakthroughs = await listBreakthroughs(devonSession, {
      organizationId: orgAId,
      menteeId: devonSession.id,
    });
    if (devonBreakthroughs.length > 0) {
      await expect(
        toggleBreakthroughPublish(kavitaSession, {
          organizationId: orgAId,
          breakthroughId: devonBreakthroughs[0].id,
          publishedToCohort: true,
        })
      ).rejects.toThrow(/Only the owning mentee/i);
    }
  });

  it("blocks mentees from mentor-only endpoints, finalizing 1:1 notes, and /self bridging", async () => {
    await expect(getCohortPulseMatrix(devonSession, orgAId)).rejects.toThrow(/Only mentors/i);
    await expect(
      getVerifyContext(devonSession, {
        organizationId: orgAId,
        menteeId: devonSession.id,
        dateKey: "2026-12-04",
      })
    ).rejects.toThrow(/Only assigned mentors/i);
    await expect(
      getCohortTrajectory(devonSession, {
        organizationId: orgAId,
        scope: "cohort",
        cohortId: cohort1Id,
      })
    ).rejects.toThrow(/restricted/i);
    await expect(
      updateCheckInAgenda(devonSession, {
        organizationId: orgAId,
        menteeId: devonSession.id,
        status: "FINALIZED",
      })
    ).rejects.toThrow(/Only a mentor/i);
    await expect(
      createSelfCohortBridge(devonSession, {
        organizationId: orgAId,
        sourceType: "SELF_REPORT",
        sourceId: "fake_id",
        targetMode: "COHORT_FEED",
        cohortId: cohort1Id,
      })
    ).rejects.toThrow(/Self-tracking must be enabled/i);
  });

  it("blocks assigned mentors from inspecting mentees in unassigned cohorts (e.g. Cohort 2)", async () => {
    await expect(
      getMenteeProgressTimeline(cohort1MentorSession, {
        organizationId: orgAId,
        menteeId: jordanSession.id,
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      buildImpactDossier(cohort1MentorSession, orgAId, jordanSession.id)
    ).rejects.toThrow(/Unauthorized/i);
  });

  it("blocks observers from all individual progress endpoints and digests", async () => {
    await expect(
      getMenteeProgressTimeline(observerSession, {
        organizationId: orgAId,
        menteeId: devonSession.id,
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(getCohortPulseMatrix(observerSession, orgAId)).rejects.toThrow(
      /Only mentors/i
    );

    await expect(
      dispatchWeeklyDigest(observerSession, { organizationId: orgAId })
    ).rejects.toThrow(/Unauthorized/i);
  });

  it("blocks cross-tenant access from Org B into Org A", async () => {
    await expect(getCohortPulseMatrix(orgBUserSession, orgAId)).rejects.toThrow(
      /Only mentors/i
    );

    await expect(
      getMenteeProgressTimeline(orgBUserSession, {
        organizationId: orgAId,
        menteeId: devonSession.id,
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      buildImpactDossier(orgBUserSession, orgAId, devonSession.id)
    ).rejects.toThrow(/Unauthorized/i);
  });
});
