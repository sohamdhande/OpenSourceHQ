import { APP_TIMEZONE, formatDateTimeInTimeZone } from "@/lib/timezone";
import { notifyCohortMentorsOfDailyReport } from "@/lib/email/report-mailer";
import { notifyMenteeOfReportReviewEmail } from "@/lib/email/evaluation-mailer";
import prisma from "@/lib/db";
import { Prisma, ReportStatus, ReportVisibility, ReportReviewDecision } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { canReviewReport, canUseSelfTracking, canViewReport } from "@/server/authorization/policies";
import { SessionUser } from "@/server/auth/session";
import { requireUserGoogleConnected } from "@/features/integrations/user-gmail-service";

export interface ReportLinkInput {
  url: string;
  label: string;
  type?: string;
  repositoryId?: string | null;
  taskId?: string | null;
  blockerId?: string | null;
  milestoneId?: string | null;
  githubActivityId?: string | null;
}

export interface CreateReportInput {
  organizationId: string;
  cohortId: string;
  menteeId: string;
  reportDate: string | Date;
  workDone: string;
  learning: string;
  blockers?: string | null;
  nextSteps: string;
  hoursSpent?: number | null;
  visibility?: ReportVisibility;
  status?: ReportStatus;
  revisionNotes?: string | null;
  links?: ReportLinkInput[];
}

export interface CreateSelfTrackedReportInput {
  organizationId: string;
  reportDate: string | Date;
  workDone: string;
  learning: string;
  blockers?: string | null;
  nextSteps: string;
  hoursSpent?: number | null;
  status?: ReportStatus;
  links?: ReportLinkInput[];
}

async function validateAndNormalizeReportLinks(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    userId: string;
    cohortId: string | null;
    isSelfTracked: boolean;
    links?: ReportLinkInput[];
  }
) {
  const rawLinks = params.links ?? [];
  if (rawLinks.length === 0) return [];

  const repositoryIds = [...new Set(rawLinks.map((l) => l.repositoryId).filter((v): v is string => Boolean(v)))];
  const taskIds = [...new Set(rawLinks.map((l) => l.taskId).filter((v): v is string => Boolean(v)))];
  const blockerIds = [...new Set(rawLinks.map((l) => l.blockerId).filter((v): v is string => Boolean(v)))];
  const milestoneIds = [...new Set(rawLinks.map((l) => l.milestoneId).filter((v): v is string => Boolean(v)))];
  const githubActivityIds = [...new Set(rawLinks.map((l) => l.githubActivityId).filter((v): v is string => Boolean(v)))];

  if (repositoryIds.length > 0) {
    const repos = await tx.repository.findMany({
      where: { id: { in: repositoryIds }, organizationId: params.organizationId },
      select: { id: true },
    });
    if (repos.length !== repositoryIds.length) {
      throw new Error("Referenced repository does not belong to this organization.");
    }
  }

  if (taskIds.length > 0) {
    const tasks = await tx.task.findMany({
      where: {
        id: { in: taskIds },
        organizationId: params.organizationId,
        isSelfTracked: params.isSelfTracked,
        ...(params.isSelfTracked
          ? { createdById: params.userId }
          : {
              ...(params.cohortId ? { OR: [{ cohortId: null }, { cohortId: params.cohortId }] } : {}),
              assignments: { some: { menteeId: params.userId } },
            }),
      },
      select: { id: true },
    });
    if (tasks.length !== taskIds.length) {
      throw new Error("Referenced task is not assigned to you in this scope.");
    }
  }

  if (blockerIds.length > 0) {
    const blockers = await tx.blocker.findMany({
      where: {
        id: { in: blockerIds },
        organizationId: params.organizationId,
        menteeId: params.userId,
        isSelfTracked: params.isSelfTracked,
      },
      select: { id: true },
    });
    if (blockers.length !== blockerIds.length) {
      throw new Error("Referenced blocker is invalid for this report.");
    }
  }

  if (milestoneIds.length > 0) {
    const milestones = await tx.learningMilestone.findMany({
      where: {
        id: { in: milestoneIds },
        learningPath: {
          organizationId: params.organizationId,
          ...(!params.isSelfTracked && params.cohortId
            ? { OR: [{ cohortId: null }, { cohortId: params.cohortId }] }
            : {}),
        },
      },
      select: { id: true },
    });
    if (milestones.length !== milestoneIds.length) {
      throw new Error("Referenced learning milestone is invalid for this cohort.");
    }
  }

  if (githubActivityIds.length > 0) {
    const activities = await tx.gitHubActivity.findMany({
      where: {
        id: { in: githubActivityIds },
        organizationId: params.organizationId,
        isFixture: false,
        githubAccount: { userId: params.userId },
      },
      select: { id: true },
    });
    if (activities.length !== githubActivityIds.length) {
      throw new Error("Referenced GitHub activity is invalid or unverified.");
    }
  }

  return rawLinks.map((link) => ({
    url: link.url,
    label: link.label.trim(),
    type: link.type || "GITHUB",
    repositoryId: link.repositoryId || null,
    taskId: link.taskId || null,
    blockerId: link.blockerId || null,
    milestoneId: link.milestoneId || null,
    githubActivityId: link.githubActivityId || null,
  }));
}

export async function submitSelfTrackedReport(user: SessionUser, input: CreateSelfTrackedReportInput) {
  if (typeof input.reportDate === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(input.reportDate)) {
    throw new Error("Report date must use YYYY-MM-DD format.");
  }
  const parsedDate = new Date(input.reportDate);
  if (Number.isNaN(parsedDate.getTime())) throw new Error("Report date is invalid.");
  parsedDate.setUTCHours(0, 0, 0, 0);
  if (input.hoursSpent != null && (!Number.isFinite(input.hoursSpent) || input.hoursSpent < 0 || input.hoursSpent > 24)) {
    throw new Error("Hours spent must be between 0 and 24.");
  }

  const allowed = await canUseSelfTracking(user, input.organizationId);
  if (!allowed) {
    throw new Error("Self-tracking must be enabled for your organization membership to log personal progress.");
  }

  const requestedStatus = input.status ?? ReportStatus.SUBMITTED;
  if (!([ReportStatus.DRAFT, ReportStatus.SUBMITTED] as ReportStatus[]).includes(requestedStatus)) {
    throw new Error("Personal daily logs can only be saved as drafts or submitted.");
  }

  const report = await prisma.$transaction(async (tx) => {
    const existing = await tx.dailyReport.findFirst({
      where: {
        organizationId: input.organizationId,
        menteeId: user.id,
        cohortId: null,
        isSelfTracked: true,
        reportDate: parsedDate,
      },
    });

    const isBeingSubmitted = requestedStatus === ReportStatus.SUBMITTED;
    const reportData = {
      workDone: input.workDone.trim(),
      learning: input.learning.trim(),
      blockers: input.blockers?.trim() || null,
      nextSteps: input.nextSteps.trim(),
      hoursSpent: input.hoursSpent ?? null,
      visibility: ReportVisibility.MENTORS_ONLY,
      status: requestedStatus,
      submittedAt: isBeingSubmitted ? new Date() : existing?.submittedAt ?? null,
      revisionNotes: null,
    };
    const links = await validateAndNormalizeReportLinks(tx, {
      organizationId: input.organizationId,
      userId: user.id,
      cohortId: null,
      isSelfTracked: true,
      links: input.links,
    });

    if (existing) {
      return tx.dailyReport.update({
        where: { id: existing.id },
        data: {
          ...reportData,
          links: { deleteMany: {}, ...(links.length ? { create: links } : {}) },
        },
        include: { links: true },
      });
    }

    return tx.dailyReport.create({
      data: {
        organizationId: input.organizationId,
        cohortId: null,
        menteeId: user.id,
        isSelfTracked: true,
        reportDate: parsedDate,
        ...reportData,
        links: links.length ? { create: links } : undefined,
      },
      include: { links: true },
    });
  }, { isolationLevel: "Serializable" });

  await logAudit({
    organizationId: input.organizationId,
    actorId: user.id,
    action: requestedStatus === ReportStatus.DRAFT ? "SELF_REPORT_DRAFT_SAVED" : "SELF_REPORT_SUBMITTED",
    targetType: "DailyReport",
    targetId: report.id,
    metadata: { reportDate: parsedDate.toISOString(), isSelfTracked: true },
  });

  return report;
}

export async function submitDailyReport(user: SessionUser, input: CreateReportInput) {
  // A report date is a calendar date, not a browser-local instant.
  if (typeof input.reportDate === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(input.reportDate)) {
    throw new Error("Report date must use YYYY-MM-DD format.");
  }
  const parsedDate = new Date(input.reportDate);
  if (Number.isNaN(parsedDate.getTime())) throw new Error("Report date is invalid.");
  parsedDate.setUTCHours(0, 0, 0, 0);
  if (input.hoursSpent != null && (!Number.isFinite(input.hoursSpent) || input.hoursSpent < 0 || input.hoursSpent > 24)) {
    throw new Error("Hours spent must be between 0 and 24.");
  }

  if (user.id !== input.menteeId) throw new Error("Only a mentee can submit their own report.");
  const [membership, cohort] = await Promise.all([
    prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: input.organizationId, userId: user.id } } }),
    prisma.cohort.findUnique({ where: { id: input.cohortId }, select: { organizationId: true, status: true } }),
  ]);
  if (membership?.status !== "ACTIVE" || membership.role !== "MENTEE") {
    throw new Error("An active mentee organization membership is required to submit a daily report.");
  }
  if (!cohort || cohort.organizationId !== input.organizationId || cohort.status !== "ACTIVE") throw new Error("Select an active cohort in this organization to submit a report.");

  const enrollment = await prisma.cohortEnrollment.findUnique({
    where: { cohortId_menteeId: { cohortId: input.cohortId, menteeId: user.id } },
  });
  if (!enrollment || enrollment.status !== "ACTIVE") throw new Error("You are not actively enrolled in this cohort.");

  const uniqueKey = { cohortId: input.cohortId, menteeId: user.id, reportDate: parsedDate };
  const requestedStatus = input.status ?? ReportStatus.SUBMITTED;
  if (!([ReportStatus.DRAFT, ReportStatus.SUBMITTED, ReportStatus.RESUBMITTED] as ReportStatus[]).includes(requestedStatus)) {
    throw new Error("Mentees may only save drafts, submit reports, or resubmit reports after requested changes.");
  }
  if (requestedStatus !== ReportStatus.DRAFT) {
    await requireUserGoogleConnected(user.id);
  }
  if (requestedStatus === ReportStatus.RESUBMITTED && (input.revisionNotes?.trim().length ?? 0) < 5) {
    throw new Error("Add at least five characters explaining the revisions before resubmitting.");
  }

  // Re-read and transition the report inside a serializable transaction. This
  // prevents a concurrent mentor review and mentee save from overwriting each
  // other's status transition.
  const { report, nextStatus } = await prisma.$transaction(async (tx) => {
    const existing = await tx.dailyReport.findUnique({ where: { cohortId_menteeId_reportDate: uniqueKey } });
    if (existing && existing.organizationId !== input.organizationId) {
      throw new Error("Report organization does not match the selected cohort.");
    }
    if (existing && !([ReportStatus.DRAFT, ReportStatus.CHANGES_REQUESTED] as ReportStatus[]).includes(existing.status)) {
      throw new Error("This report has already been submitted for review. Create or edit a report only while it is a draft or changes have been requested.");
    }
    if (!existing && requestedStatus === ReportStatus.RESUBMITTED) {
      throw new Error("A new report cannot be marked as a resubmission.");
    }
    if (existing?.status === ReportStatus.DRAFT && requestedStatus === ReportStatus.RESUBMITTED) {
      throw new Error("Only a report with requested changes can be resubmitted.");
    }
    if (existing?.status === ReportStatus.CHANGES_REQUESTED && requestedStatus === ReportStatus.SUBMITTED) {
      throw new Error("Use the resubmit action after addressing mentor feedback.");
    }

    const nextStatus = existing?.status === ReportStatus.CHANGES_REQUESTED && requestedStatus === ReportStatus.DRAFT
      ? ReportStatus.CHANGES_REQUESTED
      : requestedStatus;
    const isBeingSubmitted = nextStatus === ReportStatus.SUBMITTED || nextStatus === ReportStatus.RESUBMITTED;
    const reportData = {
      workDone: input.workDone.trim(),
      learning: input.learning.trim(),
      blockers: input.blockers?.trim() || null,
      nextSteps: input.nextSteps.trim(),
      hoursSpent: input.hoursSpent,
      visibility: input.visibility ?? ReportVisibility.MENTORS_ONLY,
      status: nextStatus,
      submittedAt: isBeingSubmitted ? new Date() : existing?.submittedAt ?? null,
      revisionNotes: nextStatus === ReportStatus.RESUBMITTED ? input.revisionNotes?.trim() || null : null,
    };
    const links = await validateAndNormalizeReportLinks(tx, {
      organizationId: input.organizationId,
      userId: user.id,
      cohortId: input.cohortId,
      isSelfTracked: false,
      links: input.links,
    });

    let saved;
    if (existing) {
      const guarded = await tx.dailyReport.updateMany({
        where: { id: existing.id, status: existing.status },
        data: reportData,
      });
      if (guarded.count !== 1) throw new Error("The report status changed. Refresh and try again.");
      saved = await tx.dailyReport.update({
        where: { id: existing.id },
        data: { links: { deleteMany: {}, ...(links.length ? { create: links } : {}) } },
        include: { links: true, reviews: true },
      });
    } else {
      saved = await tx.dailyReport.create({
        data: {
          organizationId: input.organizationId,
          cohortId: input.cohortId,
          menteeId: user.id,
          reportDate: parsedDate,
          ...reportData,
          links: links.length ? { create: links } : undefined,
        },
        include: { links: true, reviews: true },
      });
    }
    return { report: saved, nextStatus };
  }, { isolationLevel: "Serializable" });

  await logAudit({
    organizationId: input.organizationId,
    actorId: user.id,
    action: nextStatus === ReportStatus.DRAFT ? "REPORT_DRAFT_SAVED" : nextStatus === ReportStatus.RESUBMITTED ? "REPORT_RESUBMITTED" : "REPORT_SUBMITTED",
    targetType: "DailyReport",
    targetId: report.id,
    metadata: { cohortId: input.cohortId, reportDate: parsedDate.toISOString(), status: report.status },
  });

  if (nextStatus === ReportStatus.SUBMITTED || nextStatus === ReportStatus.RESUBMITTED) {
    notifyCohortMentorsOfDailyReport({
      organizationId: input.organizationId,
      cohortId: input.cohortId,
      reportId: report.id,
      menteeId: user.id,
      menteeName: user.name,
      menteeEmail: user.email,
      reportDate: parsedDate,
      status: nextStatus,
      workDone: report.workDone,
      learning: report.learning,
      blockers: report.blockers,
      nextSteps: report.nextSteps,
      hoursSpent: report.hoursSpent,
    }).catch((err) => console.error("Failed to notify cohort mentors of daily report:", err));
  }

  return report;
}

export async function reviewDailyReport(
  user: SessionUser,
  reportId: string,
  decision: ReportReviewDecision,
  comment: string
) {
  const allowed = await canReviewReport(user, reportId);
  if (!allowed) throw new Error("Unauthorized to review this report");
  if (!comment.trim()) throw new Error("A review comment is required.");

  const newStatus = decision === "REVIEWED" ? ReportStatus.REVIEWED : ReportStatus.CHANGES_REQUESTED;
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.dailyReport.findUnique({ where: { id: reportId } });
    if (!current) throw new Error("Report not found.");
    const eligibleStatuses: ReportStatus[] = [ReportStatus.SUBMITTED, ReportStatus.RESUBMITTED, ReportStatus.UNDER_REVIEW];
    if (!eligibleStatuses.includes(current.status)) throw new Error("Only submitted reports can be reviewed. This report may already have been reviewed.");
    const guarded = await tx.dailyReport.updateMany({
      where: { id: reportId, status: { in: eligibleStatuses } },
      data: { status: newStatus },
    });
    if (guarded.count !== 1) throw new Error("The report status changed. Refresh and try again.");
    const review = await tx.reportReview.create({
      data: { reportId, reviewerId: user.id, status: decision, comment: comment.trim() },
      include: {
        reviewer: { select: { id: true, name: true, email: true } },
      },
    });
    const report = await tx.dailyReport.findUniqueOrThrow({
      where: { id: reportId },
      include: { mentee: { select: { id: true, name: true, email: true, imageUrl: true } }, cohort: { select: { id: true, name: true, slug: true } }, organization: { select: { slug: true } } },
    });
    return { review, report };
  });

  await prisma.notification.create({
    data: {
      organizationId: result.report.organizationId,
      userId: result.report.menteeId,
      type: "REPORT_REVIEWED",
      title: decision === "REVIEWED" ? "Report Reviewed" : "Changes Requested on Report",
      body: `${user.name} reviewed your report for ${formatDateTimeInTimeZone(result.report.reportDate, APP_TIMEZONE)}: "${comment.trim().substring(0, 80)}"`,
      targetUrl: `/org/${result.report.organization.slug}/student/reports`,
    },
  });

  await logAudit({
    organizationId: result.report.organizationId,
    actorId: user.id,
    action: "REPORT_REVIEWED",
    targetType: "DailyReport",
    targetId: reportId,
    metadata: { decision, status: newStatus },
  });

  notifyMenteeOfReportReviewEmail({
    organizationId: result.report.organizationId,
    menteeId: result.report.menteeId,
    reviewerName: user.name,
    reportDate: result.report.reportDate,
    decision,
    comment: comment.trim(),
  }).catch((err) => console.error("Failed to send report review email:", err));

  return result;
}

export async function getDailyReport(user: SessionUser, reportId: string) {
  const allowed = await canViewReport(user, reportId);
  if (!allowed) {
    throw new Error("Unauthorized to view this report");
  }

  return prisma.dailyReport.findUnique({
    where: { id: reportId },
    include: {
      mentee: { select: { id: true, name: true, email: true, imageUrl: true } },
      cohort: { select: { id: true, name: true, slug: true } },
      links: true,
      reviews: {
        include: {
          reviewer: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });
}

