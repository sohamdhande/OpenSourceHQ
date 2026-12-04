import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import prisma from "@/lib/db";
import {
  DigestDeliveryStatus,
  DigestRoleScope,
  GitHubActivityType,
  MeetingNoteStatus,
  SelfBridgeSourceType,
  SelfBridgeTargetMode,
  UserStatus,
} from "@prisma/client";
import type { SessionUser } from "@/server/auth/session";
import {
  getDailyLogEvidencePicker,
  getMenteeProgressTimeline,
  getVerifyContext,
} from "@/features/progress/timeline-service";
import {
  evaluateMenteeHealthFlags,
  getCohortPulseMatrix,
} from "@/features/progress/cohort-pulse-service";
import {
  buildPrJourneys,
  computeContributionMix,
  getMenteePrLifecycle,
} from "@/features/progress/pr-lifecycle-service";
import {
  listBreakthroughs,
  toggleBreakthroughPublish,
} from "@/features/progress/breakthroughs-service";
import {
  convertMeetingActionItemToTask,
  getCheckInBrief,
  updateCheckInAgenda,
} from "@/features/progress/checkin-brief-service";
import {
  getCohortTrajectory,
  getSkillCompetencyMap,
} from "@/features/progress/trajectory-competency-service";
import {
  buildImpactDossier,
  renderImpactDossierMarkdown,
} from "@/features/progress/dossier-service";
import { createSelfCohortBridge } from "@/features/progress/self-bridge-service";
import { dispatchWeeklyDigest } from "@/features/progress/weekly-digest-service";
import { ConfiguredProviderDigestAdapter } from "@/lib/email/weekly-digest-adapter";

describe("OpenSourceHQ Progress Engine — Unit & Integration Suite", () => {
  let orgId: string;
  let orgSlug: string;
  let cohort1Id: string;
  let adminSession: SessionUser;
  let mentorSession: SessionUser;
  let menteeSession: SessionUser;
  let adminMembershipId: string;

  const createdTaskIds: string[] = [];
  const createdPostIds: string[] = [];
  const createdBridgeIds: string[] = [];
  const createdReportIds: string[] = [];
  const createdMeetingNoteIds: string[] = [];
  const createdDigestIds: string[] = [];
  let originalAdminSelfTracking = false;

  beforeAll(async () => {
    const org = await prisma.organization.findUniqueOrThrow({
      where: { slug: "nstsdc" },
      include: { cohorts: { orderBy: { createdAt: "asc" } } },
    });
    orgId = org.id;
    orgSlug = org.slug;
    cohort1Id = org.cohorts[0].id;

    const [adminUser, mentorUser, menteeUser] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "sarah.admin@nstsdc.org" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "alex.mentor@nstsdc.org" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "devon.mentee@nstsdc.org" } }),
    ]);

    const adminMem = await prisma.organizationMembership.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: orgId, userId: adminUser.id } },
    });
    adminMembershipId = adminMem.id;
    originalAdminSelfTracking = adminMem.selfTrackingEnabled;

    const toSession = (
      u: typeof adminUser,
      role: "ORG_ADMIN" | "MENTOR" | "MENTEE"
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
      activeOrgName: org.name,
    });

    adminSession = toSession(adminUser, "ORG_ADMIN");
    mentorSession = toSession(mentorUser, "MENTOR");
    menteeSession = toSession(menteeUser, "MENTEE");
  });

  afterAll(async () => {
    if (createdBridgeIds.length) {
      await prisma.selfCohortBridge.deleteMany({ where: { id: { in: createdBridgeIds } } });
    }
    if (createdPostIds.length) {
      await prisma.discussionPost.deleteMany({ where: { id: { in: createdPostIds } } });
    }
    if (createdReportIds.length) {
      await prisma.dailyReport.deleteMany({ where: { id: { in: createdReportIds } } });
    }
    if (createdTaskIds.length) {
      await prisma.task.deleteMany({ where: { id: { in: createdTaskIds } } });
    }
    if (createdMeetingNoteIds.length) {
      await prisma.meetingNote.deleteMany({ where: { id: { in: createdMeetingNoteIds } } });
    }
    if (createdDigestIds.length) {
      await prisma.weeklyDigestDelivery.deleteMany({ where: { id: { in: createdDigestIds } } });
    }
    await prisma.organizationMembership.update({
      where: { id: adminMembershipId },
      data: { selfTrackingEnabled: originalAdminSelfTracking },
    });
  });

  it("R1: builds unified Story timeline with entity filters and cursor pagination", async () => {
    const timeline = await getMenteeProgressTimeline(menteeSession, {
      organizationId: orgId,
      menteeId: menteeSession.id,
      mode: "story",
      limit: 5,
    });

    expect(timeline.totalEvents).toBeGreaterThan(0);
    expect(timeline.groups.length).toBeGreaterThan(0);
    expect(timeline.filters.tasks.length).toBeGreaterThan(0);

    // Filter by a specific task
    const firstTask = timeline.filters.tasks[0];
    const filtered = await getMenteeProgressTimeline(menteeSession, {
      organizationId: orgId,
      menteeId: menteeSession.id,
      mode: "story",
      taskId: firstTask.id,
    });
    expect(
      filtered.groups.every((g) => g.events.every((e) => e.entityRefs.taskId === firstTask.id))
    ).toBe(true);

    // Pagination check when hasMore is true
    if (timeline.hasMore && timeline.nextCursor) {
      const page2 = await getMenteeProgressTimeline(menteeSession, {
        organizationId: orgId,
        menteeId: menteeSession.id,
        mode: "day",
        cursor: timeline.nextCursor,
        limit: 5,
      });
      expect(page2.groups.length).toBeGreaterThanOrEqual(0);
    }
  });

  it("R1: returns Daily Log Evidence Picker chips and Mentor Verify Context split data", async () => {
    const todayKey = new Date().toISOString().slice(0, 10);
    const picker = await getDailyLogEvidencePicker(menteeSession, orgId, todayKey, cohort1Id);
    expect(picker.date).toBe(todayKey);
    expect(Array.isArray(picker.githubActivities)).toBe(true);
    expect(Array.isArray(picker.tasksUpdated)).toBe(true);

    const verify = await getVerifyContext(mentorSession, {
      organizationId: orgId,
      menteeId: menteeSession.id,
      dateKey: todayKey,
    });
    expect(verify.menteeId).toBe(menteeSession.id);
    expect(verify.weekActivities.length).toBeGreaterThan(0);
    expect(verify.openBlockers.length).toBeGreaterThan(0);
  });

  it("R2: computes deterministic Cohort Pulse health flags and Mentor SLA summary", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    const silentFlags = evaluateMenteeHealthFlags({
      lastActiveTouchpoint: new Date("2026-11-28T12:00:00.000Z"),
      stalePrCount: 1,
      oldestUnansweredBlockerHours: 30,
      revisionLoopCount: 2,
      mergedPrsLast14d: 0,
      submittedReports7d: 0,
      now,
    });
    expect(silentFlags.map((f) => f.code)).toEqual([
      "SILENT_4D",
      "STALE_PR",
      "BLOCKER_WAITING_24H",
      "REVISION_LOOP",
    ]);

    const steadyFlags = evaluateMenteeHealthFlags({
      lastActiveTouchpoint: new Date("2026-12-04T10:00:00.000Z"),
      stalePrCount: 0,
      oldestUnansweredBlockerHours: null,
      revisionLoopCount: 0,
      mergedPrsLast14d: 2,
      submittedReports7d: 5,
      now,
    });
    expect(steadyFlags.map((f) => f.code)).toEqual(["SHIPPING_STEADILY"]);

    const pulse = await getCohortPulseMatrix(mentorSession, orgId);
    expect(pulse.rows.length).toBeGreaterThan(0);
    expect(pulse.sla.pendingReportsCount).toBeGreaterThanOrEqual(0);
    const devonRow = pulse.rows.find((r) => r.menteeId === menteeSession.id);
    expect(devonRow).toBeDefined();
    expect(devonRow!.prPipeline.merged).toBeGreaterThanOrEqual(1);
  });

  it("R2: groups GitHub activities into PR Journeys, computes Anti-Vanity Mix & Breakthrough publish toggle", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    const journeys = buildPrJourneys({
      activities: [
        {
          id: "a1",
          repositoryId: "r1",
          activityType: GitHubActivityType.PULL_REQUEST_OPENED,
          title: "PR #55: Implement ring buffer",
          url: "https://github.com/org/repo/pull/55",
          occurredAt: new Date("2026-11-25T10:00:00.000Z"),
          metadata: { number: 55 },
          repository: { id: "r1", fullName: "org/repo" },
        },
        {
          id: "a2",
          repositoryId: "r1",
          activityType: GitHubActivityType.REVIEW_SUBMITTED,
          title: "Review on PR #55",
          url: "https://github.com/org/repo/pull/55",
          occurredAt: new Date("2026-11-26T10:00:00.000Z"),
          metadata: { number: 55 },
          repository: { id: "r1", fullName: "org/repo" },
        },
        {
          id: "a3",
          repositoryId: "r1",
          activityType: GitHubActivityType.PULL_REQUEST_MERGED,
          title: "PR #55 Merged",
          url: "https://github.com/org/repo/pull/55",
          occurredAt: new Date("2026-11-27T10:00:00.000Z"),
          metadata: { number: 55 },
          repository: { id: "r1", fullName: "org/repo" },
        },
        {
          id: "a4",
          repositoryId: "r1",
          activityType: GitHubActivityType.PULL_REQUEST_OPENED,
          title: "PR #99: Stale PR",
          url: "https://github.com/org/repo/pull/99",
          occurredAt: new Date("2026-11-20T10:00:00.000Z"),
          metadata: { number: 99 },
          repository: { id: "r1", fullName: "org/repo" },
        },
      ],
      assignments: [],
      milestones: [],
      now,
    });

    const pr55 = journeys.find((j) => j.prNumber === 55);
    const pr99 = journeys.find((j) => j.prNumber === 99);
    expect(pr55?.state).toBe("MERGED");
    expect(pr55?.reviewInteractionsCount).toBe(1);
    expect(pr99?.isStale).toBe(true);

    const mix = computeContributionMix([
      { activityType: GitHubActivityType.PULL_REQUEST_MERGED },
      { activityType: GitHubActivityType.REVIEW_SUBMITTED },
      { activityType: GitHubActivityType.COMMIT },
      { activityType: GitHubActivityType.COMMIT },
    ]);
    expect(mix.codeAuthoredCount).toBe(1);
    expect(mix.communityCollaborationCount).toBe(1);
    expect(mix.rawCommitsCount).toBe(2);

    const livePr = await getMenteePrLifecycle(menteeSession, orgId, menteeSession.id);
    expect(livePr.journeys.length).toBeGreaterThan(0);

    const breakthroughs = await listBreakthroughs(menteeSession, {
      organizationId: orgId,
      menteeId: menteeSession.id,
    });
    expect(breakthroughs.length).toBeGreaterThanOrEqual(3);

    const target = breakthroughs[0];
    const origState = target.publishedToCohort;
    const toggled = await toggleBreakthroughPublish(menteeSession, {
      organizationId: orgId,
      breakthroughId: target.id,
      publishedToCohort: !origState,
    });
    expect(toggled.publishedToCohort).toBe(!origState);

    // Restore original state
    await toggleBreakthroughPublish(menteeSession, {
      organizationId: orgId,
      breakthroughId: target.id,
      publishedToCohort: origState,
    });
  });

  it("R3: assembles 1:1 Check-In Brief, supports shared agenda, and converts action item to Task", async () => {
    const brief = await getCheckInBrief(mentorSession, orgId, menteeSession.id);
    expect(brief.shippedAndCompleted.mergedPrs.length).toBeGreaterThanOrEqual(1);
    expect(brief.stuckAndNeedsHelp.activeBlockers.length).toBeGreaterThanOrEqual(1);
    expect(brief.unacknowledgedFeedback.length).toBeGreaterThanOrEqual(1);

    // Mentee co-authors agenda on a dedicated UPCOMING test note (cleaned up after)
    const testNote = await prisma.meetingNote.create({
      data: {
        organizationId: orgId,
        cohortId: cohort1Id,
        menteeId: menteeSession.id,
        mentorId: mentorSession.id,
        status: MeetingNoteStatus.UPCOMING,
        agenda: "Initial test agenda",
        notes: "",
        actionItemsJson: [
          {
            id: "act_conv_test",
            text: "Write regression test for ring buffer fence",
            completed: false,
            convertedTaskId: null,
          },
        ],
      },
    });
    createdMeetingNoteIds.push(testNote.id);

    const updated = await updateCheckInAgenda(menteeSession, {
      organizationId: orgId,
      menteeId: menteeSession.id,
      agenda: "Updated by mentee before 1:1",
    });
    expect(updated.agenda).toBe("Updated by mentee before 1:1");

    const converted = await convertMeetingActionItemToTask(mentorSession, testNote.id, {
      actionItemId: "act_conv_test",
    });
    createdTaskIds.push(converted.task.id);
    expect(converted.task.title).toContain("Write regression test for ring buffer fence");
    expect(converted.updatedItems[0].convertedTaskId).toBe(converted.task.id);
  });

  it("R3: computes Week-by-Week Trajectory with anonymized cohort median band & Skill Competency Map", async () => {
    const trajectory = await getCohortTrajectory(menteeSession, {
      organizationId: orgId,
      scope: "mentee",
      menteeId: menteeSession.id,
    });
    expect(trajectory.weeks.length).toBeGreaterThanOrEqual(4);
    expect(trajectory.medianBand).not.toBeNull();
    // Ensure zero peer PII or IDs in medianBand
    expect(JSON.stringify(trajectory.medianBand)).not.toContain("kavita");

    const competency = await getSkillCompetencyMap(menteeSession, orgId, menteeSession.id);
    expect(competency.groups.length).toBeGreaterThan(0);
    expect(competency.overallMasteryPct).toBeGreaterThan(0);
    expect(JSON.stringify(competency)).not.toContain("Strictly internal calibration note");
  });

  it("R4: builds privacy-safe Impact Dossier (JSON & Markdown), bridges /self work, and dispatches Weekly Digest", async () => {
    const dossier = await buildImpactDossier(menteeSession, orgId, menteeSession.id);
    const md = renderImpactDossierMarkdown(dossier);
    expect(md).toContain(menteeSession.name);
    expect(md).toContain("Verified Pull Requests");
    // Must NEVER leak mentor-only private notes or mentor-only feedback
    expect(md).not.toContain("Strictly internal calibration note");
    expect(md).not.toContain("Mentor-only note: Keep monitoring pacing");

    // Opt-in /self -> Cohort Bridge
    await prisma.organizationMembership.update({
      where: { id: adminMembershipId },
      data: { selfTrackingEnabled: true, selfTrackingEnabledAt: new Date() },
    });

    const selfReport = await prisma.dailyReport.create({
      data: {
        organizationId: orgId,
        menteeId: adminSession.id,
        cohortId: null,
        isSelfTracked: true,
        reportDate: new Date("2026-12-01T00:00:00.000Z"),
        workDone: "Reviewed upstream PR triage workflow for Cohort 1.",
        learning: "Learned GitHub GraphQL batching limits.",
        nextSteps: "Share checklist with mentors.",
        status: "SUBMITTED",
      },
    });
    createdReportIds.push(selfReport.id);

    const bridge = await createSelfCohortBridge(adminSession, {
      organizationId: orgId,
      sourceType: SelfBridgeSourceType.SELF_REPORT,
      sourceId: selfReport.id,
      targetMode: SelfBridgeTargetMode.COHORT_FEED,
      cohortId: cohort1Id,
    });
    createdBridgeIds.push(bridge.id);
    if (bridge.discussionPostId) createdPostIds.push(bridge.discussionPostId);
    expect(bridge.discussionPostId).toBeTruthy();

    // Weekly Digest local preview when email credentials absent
    const prevKey = process.env.EMAIL_PROVIDER_API_KEY;
    delete process.env.EMAIL_PROVIDER_API_KEY;
    const digestRes = await dispatchWeeklyDigest(menteeSession, {
      organizationId: orgId,
      weekStartKey: "2026-11-30",
      roleScope: DigestRoleScope.MENTEE,
    });
    createdDigestIds.push(digestRes.delivery.id);
    expect(digestRes.delivery.status).toBe(DigestDeliveryStatus.PREVIEWED);
    expect(digestRes.delivery.provider).toBe("LOCAL_PREVIEW");
    if (prevKey) process.env.EMAIL_PROVIDER_API_KEY = prevKey;

    // Configured provider adapter test with mocked fetch
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));
    const adapter = new ConfiguredProviderDigestAdapter("test_key", "no-reply@opensourcehq.local");
    const sent = await adapter.send({
      organizationId: orgId,
      to: menteeSession.email,
      subject: "Test Digest",
      html: "<p>Test</p>",
      text: "Test",
    });
    expect(sent.status).toBe(DigestDeliveryStatus.SENT);
    expect(sent.provider).toBe("RESEND_API");
    fetchSpy.mockRestore();
  });
});

