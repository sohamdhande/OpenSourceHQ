import prisma from "@/lib/db";
import { canViewMenteeProgress, getActiveOrgAccess } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { GitHubActivityType } from "@prisma/client";
import type {
  ContributionMix,
  PrJourneyCard,
  PrLifecycleResponse,
  PrLifecycleState,
} from "./types";

const STALE_PR_DAYS = 5;

export function extractPrNumber(
  url: string | null | undefined,
  metadata: unknown,
  title?: string | null
): number | null {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const num = (metadata as Record<string, unknown>).number;
    if (typeof num === "number" && Number.isInteger(num) && num > 0) return num;
    if (typeof num === "string" && /^\d+$/.test(num)) return Number(num);
  }
  if (url) {
    const match = /\/pull\/(\d+)/i.exec(url);
    if (match) return Number(match[1]);
  }
  if (title) {
    const match = /\bPR\s*#(\d+)\b/i.exec(title);
    if (match) return Number(match[1]);
  }
  return null;
}

export function extractPrBaseUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /^(https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+)/i.exec(url.trim());
  return match ? match[1] : null;
}

export function computeContributionMix(
  activities: Array<{ activityType: GitHubActivityType | string }>
): ContributionMix {
  let codeAuthoredCount = 0;
  let communityCollaborationCount = 0;
  let rawCommitsCount = 0;

  for (const act of activities) {
    switch (act.activityType) {
      case "PULL_REQUEST_OPENED":
      case "PULL_REQUEST_MERGED":
      case "PULL_REQUEST_CLOSED":
      case "RELEASE_PUBLISHED":
        codeAuthoredCount++;
        break;
      case "REVIEW_SUBMITTED":
      case "ISSUE_OPENED":
      case "ISSUE_CLOSED":
      case "COMMENT_CREATED":
        communityCollaborationCount++;
        break;
      case "COMMIT":
        rawCommitsCount++;
        break;
    }
  }

  const totalCount = codeAuthoredCount + communityCollaborationCount + rawCommitsCount;
  const pct = (value: number) => (totalCount > 0 ? Math.round((value / totalCount) * 100) : 0);

  return {
    codeAuthoredCount,
    communityCollaborationCount,
    rawCommitsCount,
    totalCount,
    codeAuthoredPct: pct(codeAuthoredCount),
    collaborationPct: pct(communityCollaborationCount),
    rawCommitsPct: pct(rawCommitsCount),
  };
}

export function buildPrJourneys(params: {
  activities: Array<{
    id: string;
    repositoryId: string | null;
    activityType: GitHubActivityType;
    title: string;
    url: string | null;
    occurredAt: Date;
    metadata: unknown;
    repository: { id: string; fullName: string } | null;
  }>;
  assignments: Array<{
    id: string;
    status: string;
    task: { id: string; title: string; externalIssueUrl: string | null; repositoryId: string | null };
    submissions: Array<{ evidenceUrl: string | null }>;
  }>;
  milestones: Array<{
    status: string;
    evidenceUrl: string | null;
    milestone: { id: string; title: string };
  }>;
  now?: Date;
}): PrJourneyCard[] {
  const now = params.now ?? new Date();
  const grouped = new Map<
    string,
    {
      key: string;
      repositoryId: string | null;
      repositoryFullName: string;
      prNumber: number;
      baseUrl: string | null;
      events: typeof params.activities;
    }
  >();

  for (const act of params.activities) {
    const isPrEvent =
      act.activityType === "PULL_REQUEST_OPENED" ||
      act.activityType === "PULL_REQUEST_MERGED" ||
      act.activityType === "PULL_REQUEST_CLOSED" ||
      (act.activityType === "REVIEW_SUBMITTED" && Boolean(extractPrBaseUrl(act.url)));
    if (!isPrEvent) continue;

    const prNumber = extractPrNumber(act.url, act.metadata, act.title);
    if (!prNumber) continue;

    const repoKey = act.repositoryId || act.repository?.fullName || "unknown-repo";
    const key = `${repoKey}#${prNumber}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.events.push(act);
      if (!existing.baseUrl) existing.baseUrl = extractPrBaseUrl(act.url);
    } else {
      grouped.set(key, {
        key,
        repositoryId: act.repositoryId,
        repositoryFullName: act.repository?.fullName || "External Repository",
        prNumber,
        baseUrl: extractPrBaseUrl(act.url),
        events: [act],
      });
    }
  }

  const journeys: PrJourneyCard[] = [];
  for (const group of grouped.values()) {
    const sorted = [...group.events].sort(
      (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()
    );
    const openedEvent =
      sorted.find((e) => e.activityType === "PULL_REQUEST_OPENED") ?? sorted[0];
    const mergedEvent = sorted.find((e) => e.activityType === "PULL_REQUEST_MERGED");
    const closedEvent = sorted.find((e) => e.activityType === "PULL_REQUEST_CLOSED");
    const reviewEvents = sorted.filter((e) => e.activityType === "REVIEW_SUBMITTED");

    let state: PrLifecycleState = "OPENED";
    if (mergedEvent) {
      state = "MERGED";
    } else if (closedEvent) {
      state = "CLOSED";
    } else if (reviewEvents.length > 0) {
      state = "UNDER_REVIEW";
    }

    const openedAt = openedEvent.occurredAt;
    const lastEventAt = sorted[sorted.length - 1].occurredAt;
    const closedOrMergedAt = (mergedEvent ?? closedEvent)?.occurredAt ?? null;
    const ageEnd = closedOrMergedAt ?? now;
    const ageDays = Math.max(
      0,
      Math.floor((ageEnd.getTime() - openedAt.getTime()) / (24 * 60 * 60 * 1000))
    );
    const isStale = (state === "OPENED" || state === "UNDER_REVIEW") && ageDays > STALE_PR_DAYS;

    const cleanTitle = (openedEvent.title || `PR #${group.prNumber}`)
      .replace(/^PR\s*#\d+\s*(Merged|Closed)?\s*:\s*/i, "")
      .trim();

    const prUrlLower = group.baseUrl?.toLowerCase() ?? null;
    const linkedTasks = params.assignments
      .filter((a) => {
        if (!prUrlLower) return false;
        const subMatch = a.submissions.some(
          (s) => s.evidenceUrl && s.evidenceUrl.toLowerCase().includes(prUrlLower)
        );
        const extMatch =
          a.task.externalIssueUrl &&
          a.task.externalIssueUrl.toLowerCase().includes(prUrlLower);
        return subMatch || extMatch;
      })
      .map((a) => ({
        taskId: a.task.id,
        assignmentId: a.id,
        title: a.task.title,
        status: a.status,
      }));

    const linkedMilestones = params.milestones
      .filter((m) => prUrlLower && m.evidenceUrl?.toLowerCase().includes(prUrlLower))
      .map((m) => ({
        milestoneId: m.milestone.id,
        title: m.milestone.title,
        status: m.status,
      }));

    journeys.push({
      key: group.key,
      repositoryId: group.repositoryId,
      repositoryFullName: group.repositoryFullName,
      prNumber: group.prNumber,
      title: cleanTitle || `PR #${group.prNumber}`,
      url: group.baseUrl || openedEvent.url || sorted[sorted.length - 1].url,
      state,
      openedAt: openedAt.toISOString(),
      lastEventAt: lastEventAt.toISOString(),
      closedOrMergedAt: closedOrMergedAt ? closedOrMergedAt.toISOString() : null,
      ageDays,
      isStale,
      reviewInteractionsCount: reviewEvents.length,
      events: sorted.map((e) => ({
        id: e.id,
        activityType: e.activityType,
        title: e.title,
        occurredAt: e.occurredAt.toISOString(),
        url: e.url,
      })),
      linkedTasks,
      linkedMilestones,
    });
  }

  return journeys.sort(
    (a, b) => new Date(b.lastEventAt).getTime() - new Date(a.lastEventAt).getTime()
  );
}

export async function getMenteePrLifecycle(
  viewer: SessionUser,
  organizationId: string,
  menteeId: string
): Promise<PrLifecycleResponse> {
  const allowed = await canViewMenteeProgress(viewer, menteeId, organizationId);
  if (!allowed) {
    throw new Error("Unauthorized to view PR lifecycle for this mentee.");
  }

  const access = await getActiveOrgAccess(viewer, organizationId);
  const selfMode = viewer.id === menteeId && access.role !== "MENTEE";

  const [activities, assignments, milestones] = await Promise.all([
    prisma.gitHubActivity.findMany({
      where: {
        organizationId,
        isFixture: false,
        githubAccount: { userId: menteeId },
      },
      include: { repository: { select: { id: true, fullName: true } } },
      orderBy: { occurredAt: "desc" },
      take: 500,
    }),
    prisma.taskAssignment.findMany({
      where: {
        menteeId,
        task: { organizationId, isSelfTracked: selfMode, archivedAt: null },
      },
      include: {
        task: { select: { id: true, title: true, externalIssueUrl: true, repositoryId: true } },
        submissions: { select: { evidenceUrl: true } },
      },
    }),
    prisma.menteeMilestone.findMany({
      where: {
        menteeId,
        milestone: { learningPath: { organizationId } },
      },
      include: { milestone: { select: { id: true, title: true } } },
    }),
  ]);

  const journeys = buildPrJourneys({ activities, assignments, milestones });
  const mix = computeContributionMix(activities);

  return {
    menteeId,
    organizationId,
    journeys,
    mix,
    summary: {
      open: journeys.filter((j) => j.state === "OPENED").length,
      underReview: journeys.filter((j) => j.state === "UNDER_REVIEW").length,
      merged: journeys.filter((j) => j.state === "MERGED").length,
      closed: journeys.filter((j) => j.state === "CLOSED").length,
      staleOver5d: journeys.filter((j) => j.isStale).length,
    },
  };
}

