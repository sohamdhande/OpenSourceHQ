import prisma from "@/lib/db";
import { GitHubActivityType, TaskAssignmentStatus } from "@prisma/client";

export type PullRequestLiveStatus = "OPEN" | "MERGED" | "CLOSED";

/**
 * Extracts referenced issue numbers (#123, fixes #123, closes #123) and full URLs
 * from a PR title and body.
 */
export function extractReferencedIssues(prTitle: string, prBody?: string | null): {
  issueNumbers: number[];
  urls: string[];
} {
  const combined = `${prTitle}\n${prBody || ""}`;
  const issueNumbers = new Set<number>();
  const numRegex = /(?:^|[\s(])#(\d+)\b/g;
  let match: RegExpExecArray | null;
  while ((match = numRegex.exec(combined)) !== null) {
    const n = Number(match[1]);
    if (Number.isInteger(n) && n > 0) issueNumbers.add(n);
  }

  const urls = new Set<string>();
  const urlRegex = /https:\/\/github\.com\/[^\s)\]>]+/gi;
  while ((match = urlRegex.exec(combined)) !== null) {
    urls.add(match[0].replace(/[.,;!?]+$/, ""));
  }

  return { issueNumbers: [...issueNumbers], urls: [...urls] };
}

/**
 * Auto-links a GitHub PR to matching TaskAssignments (by externalIssueUrl or issue #N)
 * and transitions TODO / IN_PROGRESS / CHANGES_REQUESTED assignments to SUBMITTED / RESUBMITTED.
 */
export async function syncPullRequestToTasks(params: {
  organizationId: string;
  repositoryId: string;
  menteeUserId?: string | null;
  prUrl: string;
  prTitle: string;
  prBody?: string | null;
  prNumber: number;
}): Promise<number> {
  if (!params.prUrl || !params.menteeUserId) return 0;

  const { issueNumbers, urls } = extractReferencedIssues(params.prTitle, params.prBody);
  if (issueNumbers.length === 0 && urls.length === 0) return 0;

  const assignments = await prisma.taskAssignment.findMany({
    where: {
      menteeId: params.menteeUserId,
      status: { in: [TaskAssignmentStatus.TODO, TaskAssignmentStatus.IN_PROGRESS, TaskAssignmentStatus.CHANGES_REQUESTED] },
      task: {
        organizationId: params.organizationId,
        isSelfTracked: false,
        archivedAt: null,
        externalIssueUrl: { not: null },
      },
    },
    include: {
      task: { select: { id: true, title: true, repositoryId: true, externalIssueUrl: true } },
      submissions: { select: { evidenceUrl: true } },
    },
  });

  let linkedCount = 0;
  for (const assignment of assignments) {
    const issueUrl = assignment.task.externalIssueUrl?.trim();
    if (!issueUrl) continue;

    const alreadyLinked = assignment.submissions.some(
      (s) => s.evidenceUrl === params.prUrl
    );
    if (alreadyLinked) continue;

    const matchesUrl = urls.some((u) => u.toLowerCase() === issueUrl.toLowerCase());
    const matchesNumber =
      (!assignment.task.repositoryId || assignment.task.repositoryId === params.repositoryId) &&
      issueNumbers.some((n) => issueUrl.endsWith(`/issues/${n}`) || issueUrl.endsWith(`/pull/${n}`));

    if (!matchesUrl && !matchesNumber) continue;

    const nextStatus =
      assignment.status === TaskAssignmentStatus.CHANGES_REQUESTED
        ? TaskAssignmentStatus.RESUBMITTED
        : TaskAssignmentStatus.SUBMITTED;

    await prisma.$transaction([
      prisma.taskSubmission.create({
        data: {
          taskAssignmentId: assignment.id,
          submittedById: params.menteeUserId,
          notes: `Auto-linked from GitHub PR #${params.prNumber}: ${params.prTitle}`,
          evidenceUrl: params.prUrl,
        },
      }),
      prisma.taskAssignment.update({
        where: { id: assignment.id },
        data: { status: nextStatus },
      }),
    ]);
    linkedCount += 1;
  }

  return linkedCount;
}

/**
 * Resolves live PR merge status (OPEN / MERGED / CLOSED) for a set of GitHub PR URLs
 * from ingested GitHubActivity records in the organization.
 */
export async function resolvePrStatusMap(
  organizationId: string,
  candidateUrls: Array<string | null | undefined>
): Promise<Record<string, PullRequestLiveStatus>> {
  const prUrls = [...new Set(candidateUrls.filter((u): u is string => Boolean(u && /\/pull\/\d+/.test(u))))];
  if (prUrls.length === 0) return {};

  const activities = await prisma.gitHubActivity.findMany({
    where: {
      organizationId,
      url: { in: prUrls },
      activityType: {
        in: [
          GitHubActivityType.PULL_REQUEST_OPENED,
          GitHubActivityType.PULL_REQUEST_MERGED,
          GitHubActivityType.PULL_REQUEST_CLOSED,
        ],
      },
    },
    orderBy: { occurredAt: "desc" },
    select: { url: true, activityType: true },
  });

  const statusMap: Record<string, PullRequestLiveStatus> = {};
  for (const act of activities) {
    if (!act.url || statusMap[act.url]) continue;
    if (act.activityType === GitHubActivityType.PULL_REQUEST_MERGED) statusMap[act.url] = "MERGED";
    else if (act.activityType === GitHubActivityType.PULL_REQUEST_CLOSED) statusMap[act.url] = "CLOSED";
    else statusMap[act.url] = "OPEN";
  }
  return statusMap;
}
