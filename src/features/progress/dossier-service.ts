import prisma from "@/lib/db";
import { canViewMenteeProgress, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { buildPrJourneys } from "./pr-lifecycle-service";
import { syncBreakthroughsForMentee } from "./breakthroughs-service";
import type { ImpactDossier } from "./types";

export async function buildImpactDossier(
  viewer: SessionUser,
  organizationId: string,
  menteeId: string
): Promise<ImpactDossier> {
  const allowed = await canViewMenteeProgress(viewer, menteeId, organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to access impact dossier for this mentee.");
  }

  const access = await getActiveOrgAccess(viewer, organizationId);
  const isViewerMentee = viewer.id === menteeId && access.role === "MENTEE";
  const selfMode = viewer.id === menteeId && access.role !== "MENTEE";

  await syncBreakthroughsForMentee(organizationId, menteeId);

  const [org, mentee, activities, completedAssignments, approvedMilestones, cohortReports, breakthroughs, feedbacks] =
    await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { id: true, name: true, slug: true },
      }),
      prisma.user.findUniqueOrThrow({
        where: { id: menteeId },
        select: {
          id: true,
          name: true,
          imageUrl: true,
          githubAccounts: {
            where: { connectionStatus: "CONNECTED" },
            select: { username: true, profileUrl: true },
            take: 1,
          },
          cohortEnrollments: {
            where: { cohort: { organizationId } },
            include: {
              cohort: {
                select: { id: true, name: true, status: true, startDate: true, endDate: true },
              },
            },
            orderBy: { enrolledAt: "asc" },
          },
        },
      }),
      prisma.gitHubActivity.findMany({
        where: {
          organizationId,
          isFixture: false,
          githubAccount: { userId: menteeId },
        },
        include: { repository: { select: { id: true, fullName: true } } },
        orderBy: { occurredAt: "desc" },
        take: 400,
      }),
      prisma.taskAssignment.findMany({
        where: {
          menteeId,
          status: "COMPLETED",
          task: { organizationId, isSelfTracked: selfMode, archivedAt: null },
        },
        include: {
          task: { select: { title: true, category: true } },
          submissions: { orderBy: { submittedAt: "desc" }, take: 1, select: { evidenceUrl: true } },
        },
        orderBy: { completedAt: "desc" },
      }),
      prisma.menteeMilestone.findMany({
        where: {
          menteeId,
          status: "APPROVED",
          milestone: { learningPath: { organizationId } },
        },
        include: {
          milestone: {
            select: { title: true, skill: { select: { category: true, name: true } } },
          },
        },
        orderBy: { reviewedAt: "desc" },
      }),
      // Privacy rule: exportable Impact Dossier ONLY includes COHORT-visible non-draft reports, never MENTORS_ONLY or self-tracked
      prisma.dailyReport.findMany({
        where: {
          organizationId,
          menteeId,
          isSelfTracked: selfMode,
          ...(selfMode ? {} : { visibility: "COHORT" }),
          status: { in: ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED", "REVIEWED"] },
        },
        include: { links: { select: { label: true, url: true } } },
        orderBy: { reportDate: "desc" },
        take: 40,
      }),
      prisma.cohortBreakthrough.findMany({
        where: { organizationId, menteeId },
        orderBy: { achievedAt: "desc" },
      }),
      // Privacy rule: strictly exclude PRIVATE_TO_MENTORS and NEVER select privateNotes
      prisma.feedback.findMany({
        where: {
          organizationId,
          menteeId,
          deletedAt: null,
          status: "PUBLISHED",
          visibility: { in: ["COHORT", "PRIVATE_TO_MENTEE"] },
          ...(isViewerMentee ? {} : {}),
        },
        select: {
          category: true,
          content: true,
          technicalStrengths: true,
          createdAt: true,
          author: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);

  const journeys = buildPrJourneys({
    activities,
    assignments: [],
    milestones: [],
  });

  const prsOpened = activities.filter((a) => a.activityType === "PULL_REQUEST_OPENED").length;
  const prsMerged = activities.filter((a) => a.activityType === "PULL_REQUEST_MERGED").length;
  const reviewsSubmitted = activities.filter((a) => a.activityType === "REVIEW_SUBMITTED").length;

  let mentorImpact: ImpactDossier["mentorImpact"] | undefined;
  if (selfMode) {
    const [
      mentoredCohorts,
      reportsReviewedCount,
      taskReviewsCount,
      milestonesApprovedCount,
      blockersResolvedCount,
      feedbackGivenCount,
      userRepos,
    ] = await Promise.all([
      prisma.cohortMentor.findMany({
        where: { mentorId: menteeId, cohort: { organizationId } },
        include: {
          cohort: {
            select: {
              id: true,
              name: true,
              status: true,
              _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
            },
          },
        },
        orderBy: { assignedAt: "asc" },
      }),
      prisma.reportReview.count({
        where: { reviewerId: menteeId, report: { organizationId } },
      }),
      prisma.taskReview.count({
        where: { reviewerId: menteeId, assignment: { task: { organizationId } } },
      }),
      prisma.menteeMilestone.count({
        where: {
          reviewedById: menteeId,
          status: "APPROVED",
          milestone: { learningPath: { organizationId } },
        },
      }),
      prisma.blocker.count({
        where: { organizationId, mentorId: menteeId, status: "RESOLVED" },
      }),
      prisma.feedback.count({
        where: { organizationId, authorId: menteeId, deletedAt: null, status: "PUBLISHED" },
      }),
      prisma.userRepository.findMany({
        where: { organizationId, userId: menteeId },
        include: { repository: { select: { fullName: true, url: true } } },
        orderBy: [{ isPrimary: "desc" }, { assignedAt: "desc" }],
      }),
    ]);

    const menteesGuidedCount = mentoredCohorts.reduce(
      (sum, item) => sum + item.cohort._count.enrollments,
      0
    );

    mentorImpact = {
      cohortsMentoredCount: mentoredCohorts.length,
      menteesGuidedCount,
      reportsReviewedCount,
      taskReviewsCount,
      milestonesApprovedCount,
      blockersResolvedCount,
      feedbackGivenCount,
      personalRepositories: userRepos.map((ur) => ({
        fullName: ur.repository.fullName,
        url: ur.repository.url,
        isPrimary: ur.isPrimary,
      })),
      mentoredCohorts: mentoredCohorts.map((mc) => ({
        id: mc.cohort.id,
        name: mc.cohort.name,
        status: mc.cohort.status,
        menteeCount: mc.cohort._count.enrollments,
      })),
    };
  }

  return {
    kind: selfMode ? "mentor" : "mentee",
    generatedAt: new Date().toISOString(),
    organization: org,
    mentee: {
      id: mentee.id,
      name: mentee.name,
      imageUrl: mentee.imageUrl,
      githubUsername: mentee.githubAccounts[0]?.username ?? null,
      githubProfileUrl: mentee.githubAccounts[0]?.profileUrl ?? null,
    },
    cohorts: mentee.cohortEnrollments.map((enr) => ({
      id: enr.cohort.id,
      name: enr.cohort.name,
      status: enr.cohort.status,
      startDate: enr.cohort.startDate.toISOString(),
      endDate: enr.cohort.endDate.toISOString(),
    })),
    stats: {
      prsOpened,
      prsMerged,
      reviewsSubmitted,
      completedTasks: completedAssignments.length,
      approvedMilestones: approvedMilestones.length,
      cohortSharedReports: cohortReports.length,
      breakthroughsUnlocked: breakthroughs.length,
    },
    verifiedPrs: journeys.map((j) => ({
      title: `PR #${j.prNumber}: ${j.title}`,
      url: j.url,
      repositoryFullName: j.repositoryFullName,
      state: j.state,
      occurredAt: j.closedOrMergedAt ?? j.openedAt,
    })),
    completedTasks: completedAssignments.map((a) => ({
      title: a.task.title,
      category: a.task.category,
      completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      evidenceUrl: a.submissions[0]?.evidenceUrl ?? null,
    })),
    approvedMilestones: approvedMilestones.map((m) => ({
      title: m.milestone.title,
      skillCategory: m.milestone.skill?.category ?? "General",
      reviewedAt: m.reviewedAt ? m.reviewedAt.toISOString() : null,
      evidenceUrl: m.evidenceUrl,
    })),
    cohortReportHighlights: cohortReports.map((r) => ({
      reportDate: r.reportDate.toISOString().slice(0, 10),
      workDone: r.workDone,
      learning: r.learning,
      links: r.links.map((l) => ({ label: l.label, url: l.url })),
    })),
    breakthroughs: breakthroughs.map((b) => ({
      type: b.type,
      title: b.title,
      summary: b.summary,
      achievedAt: b.achievedAt.toISOString().slice(0, 10),
      evidenceUrl: b.evidenceUrl,
    })),
    feedbackHighlights: feedbacks.map((f) => ({
      category: f.category,
      content: f.content,
      technicalStrengths: f.technicalStrengths,
      createdAt: f.createdAt.toISOString().slice(0, 10),
      authorName: f.author.name,
    })),
    ...(mentorImpact ? { mentorImpact } : {}),
  };
}

export function renderImpactDossierMarkdown(dossier: ImpactDossier): string {
  const isMentor = dossier.kind === "mentor" && Boolean(dossier.mentorImpact);
  const lines: string[] = [];
  lines.push(
    `# ${dossier.mentee.name} — ${
      isMentor ? "Mentor & Open-Source Impact Dossier" : "Verified Open-Source Impact Dossier"
    }`
  );
  lines.push("");
  lines.push(`- **Organization:** ${dossier.organization.name}`);
  if (dossier.mentee.githubUsername) {
    lines.push(
      `- **GitHub:** [@${dossier.mentee.githubUsername}](${dossier.mentee.githubProfileUrl || `https://github.com/${dossier.mentee.githubUsername}`})`
    );
  }
  if (!isMentor && dossier.cohorts.length > 0) {
    lines.push(`- **Cohorts:** ${dossier.cohorts.map((c) => `${c.name} (${c.status})`).join(", ")}`);
  }
  if (isMentor && dossier.mentorImpact && dossier.mentorImpact.mentoredCohorts.length > 0) {
    lines.push(
      `- **Cohorts Mentored:** ${dossier.mentorImpact.mentoredCohorts
        .map((c) => `${c.name} (${c.menteeCount} active mentees)`)
        .join(", ")}`
    );
  }
  lines.push(`- **Generated:** ${dossier.generatedAt.slice(0, 10)}`);
  lines.push("");
  lines.push("## Summary Metrics");
  lines.push(`- **PRs Opened:** ${dossier.stats.prsOpened}`);
  lines.push(`- **PRs Merged:** ${dossier.stats.prsMerged}`);
  lines.push(`- **Code Reviews Submitted:** ${dossier.stats.reviewsSubmitted}`);
  lines.push(`- **Tasks Completed:** ${dossier.stats.completedTasks}`);
  if (isMentor && dossier.mentorImpact) {
    lines.push(`- **Reports Reviewed:** ${dossier.mentorImpact.reportsReviewedCount}`);
    lines.push(`- **Task Reviews Given:** ${dossier.mentorImpact.taskReviewsCount}`);
    lines.push(`- **Milestones Approved:** ${dossier.mentorImpact.milestonesApprovedCount}`);
    lines.push(`- **Blockers Resolved:** ${dossier.mentorImpact.blockersResolvedCount}`);
    lines.push(`- **Feedback Given:** ${dossier.mentorImpact.feedbackGivenCount}`);
  } else {
    lines.push(`- **Milestones Approved:** ${dossier.stats.approvedMilestones}`);
  }
  lines.push(`- **Breakthroughs Unlocked:** ${dossier.stats.breakthroughsUnlocked}`);
  lines.push("");

  if (isMentor && dossier.mentorImpact) {
    lines.push("## Tracked Open-Source Repositories");
    if (dossier.mentorImpact.personalRepositories.length === 0) {
      lines.push("_No personal repositories tracked yet._");
    } else {
      for (const repo of dossier.mentorImpact.personalRepositories) {
        lines.push(`- [${repo.fullName}](${repo.url})${repo.isPrimary ? " (Primary)" : ""}`);
      }
    }
    lines.push("");
  }

  lines.push("## Verified Pull Requests");
  if (dossier.verifiedPrs.length === 0) {
    lines.push("_No verified pull requests recorded._");
  } else {
    for (const pr of dossier.verifiedPrs) {
      const link = pr.url ? `[${pr.title}](${pr.url})` : pr.title;
      lines.push(`- **${pr.state}** · ${pr.repositoryFullName || "Repo"} — ${link} (${pr.occurredAt.slice(0, 10)})`);
    }
  }
  lines.push("");

  lines.push(isMentor ? "## Completed Personal Open-Source Tasks" : "## Completed Mentorship Tasks");
  if (dossier.completedTasks.length === 0) {
    lines.push("_No completed tasks recorded._");
  } else {
    for (const t of dossier.completedTasks) {
      const ev = t.evidenceUrl ? ` ([evidence](${t.evidenceUrl}))` : "";
      lines.push(`- **[${t.category}]** ${t.title}${ev}`);
    }
  }
  lines.push("");

  if (!isMentor) {
    lines.push("## Approved Learning Milestones");
    if (dossier.approvedMilestones.length === 0) {
      lines.push("_No approved milestones recorded._");
    } else {
      for (const m of dossier.approvedMilestones) {
        const ev = m.evidenceUrl ? ` ([evidence](${m.evidenceUrl}))` : "";
        lines.push(`- **[${m.skillCategory}]** ${m.title}${ev}`);
      }
    }
    lines.push("");
  }

  lines.push("## Open-Source Breakthroughs");
  if (dossier.breakthroughs.length === 0) {
    lines.push("_No breakthroughs unlocked yet._");
  } else {
    for (const b of dossier.breakthroughs) {
      lines.push(`- **${b.title}** (${b.achievedAt}) — ${b.summary}`);
    }
  }
  lines.push("");

  lines.push(isMentor ? "## Personal Open-Source Work Logs" : "## Cohort-Shared Progress Highlights");
  if (dossier.cohortReportHighlights.length === 0) {
    lines.push(isMentor ? "_No personal open-source work logs published._" : "_No cohort-shared reports published._");
  } else {
    for (const r of dossier.cohortReportHighlights) {
      lines.push(`### ${r.reportDate}`);
      lines.push(r.workDone);
      if (r.learning) {
        lines.push(`- _Learned:_ ${r.learning}`);
      }
      lines.push("");
    }
  }

  if (!isMentor) {
    lines.push("## Mentor Endorsements & Feedback");
    if (dossier.feedbackHighlights.length === 0) {
      lines.push("_No published feedback highlights._");
    } else {
      for (const f of dossier.feedbackHighlights) {
        lines.push(`- **${f.authorName}** (${f.category}, ${f.createdAt}): ${f.content}`);
        if (f.technicalStrengths) {
          lines.push(`  - _Technical strengths:_ ${f.technicalStrengths}`);
        }
      }
    }
  }

  return lines.join("\n");
}

