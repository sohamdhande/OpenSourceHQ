import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { toCsv } from "@/lib/csv";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { orgId: string } }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  const orgId = params.orgId;
  const exportType = req.nextUrl.searchParams.get("type") || "mentee-progress";
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");
  const fromDate = fromParam && !Number.isNaN(Date.parse(fromParam)) ? new Date(fromParam) : null;
  const toDate = toParam && !Number.isNaN(Date.parse(toParam)) ? new Date(toParam) : null;

  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId: orgId, userId: session.id } },
  });

  const isAdmin = session.isPlatformSuperAdmin || (membership?.status === "ACTIVE" && membership.role === "ORG_ADMIN");
  const isMentor = membership?.status === "ACTIVE" && membership.role === "MENTOR";

  if (!isAdmin && !isMentor) {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "Insufficient permissions for exports" } }, { status: 403 });
  }

  const mentorCohortIds = isMentor && !isAdmin
    ? (
        await prisma.cohortMentor.findMany({
          where: { mentorId: session.id, cohort: { organizationId: orgId } },
          select: { cohortId: true },
        })
      ).map((c) => c.cohortId)
    : null;

  let csv = "";
  let filename = `opensourcehq-${exportType}.csv`;

  if (exportType === "audit-logs") {
    if (!isAdmin) {
      return NextResponse.json({ error: { code: "FORBIDDEN", message: "Only organization admins can export audit logs." } }, { status: 403 });
    }
    const logs = await prisma.auditLog.findMany({
      where: {
        organizationId: orgId,
        ...(fromDate || toDate
          ? { createdAt: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } }
          : {}),
      },
      include: { actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 2000,
    });
    csv = toCsv(
      ["Timestamp", "Action", "TargetType", "TargetId", "ActorName", "ActorEmail", "RequestId"],
      logs.map((l) => [
        l.createdAt.toISOString(),
        l.action,
        l.targetType,
        l.targetId,
        l.actor?.name || "",
        l.actor?.email || "",
        l.requestId || "",
      ])
    );
  } else if (exportType === "attendance") {
    const records = await prisma.attendance.findMany({
      where: {
        event: {
          organizationId: orgId,
          ...(mentorCohortIds ? { cohortId: { in: mentorCohortIds } } : {}),
          ...(fromDate || toDate
            ? { startsAt: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } }
            : {}),
        },
      },
      include: {
        event: { select: { title: true, startsAt: true } },
        user: { select: { name: true, email: true } },
      },
      orderBy: { recordedAt: "desc" },
      take: 5000,
    });
    csv = toCsv(
      ["EventTitle", "EventStart", "MemberName", "MemberEmail", "Status", "Notes", "RecordedAt"],
      records.map((r) => [
        r.event.title,
        r.event.startsAt.toISOString(),
        r.user.name,
        r.user.email,
        r.status,
        r.note || "",
        r.recordedAt.toISOString(),
      ])
    );
  } else if (exportType === "cohort-analytics") {
    const cohorts = await prisma.cohort.findMany({
      where: {
        organizationId: orgId,
        ...(mentorCohortIds ? { id: { in: mentorCohortIds } } : {}),
      },
      include: {
        _count: {
          select: {
            enrollments: true,
            mentors: true,
            dailyReports: true,
            tasks: true,
            blockers: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    csv = toCsv(
      ["CohortName", "Slug", "Status", "StartDate", "EndDate", "Mentees", "Mentors", "DailyReports", "Tasks", "Blockers"],
      cohorts.map((c) => [
        c.name,
        c.slug,
        c.status,
        c.startDate.toISOString(),
        c.endDate.toISOString(),
        c._count.enrollments,
        c._count.mentors,
        c._count.dailyReports,
        c._count.tasks,
        c._count.blockers,
      ])
    );
  } else {
    // mentee-progress
    const enrollments = await prisma.cohortEnrollment.findMany({
      where: {
        cohort: {
          organizationId: orgId,
          ...(mentorCohortIds ? { id: { in: mentorCohortIds } } : {}),
        },
      },
      include: {
        cohort: { select: { name: true } },
        mentee: {
          select: {
            id: true,
            name: true,
            email: true,
            _count: {
              select: {
                dailyReports: { where: { organizationId: orgId, isSelfTracked: false } },
                assignedTasks: { where: { task: { organizationId: orgId, isSelfTracked: false, archivedAt: null } } },
                blockersRaised: { where: { organizationId: orgId, isSelfTracked: false } },
                menteeMilestones: { where: { milestone: { learningPath: { organizationId: orgId } } } },
              },
            },
          },
        },
      },
      take: 2000,
    });
    csv = toCsv(
      ["Cohort", "MenteeName", "MenteeEmail", "EnrollmentStatus", "DailyReports", "AssignedTasks", "Milestones", "Blockers"],
      enrollments.map((e) => [
        e.cohort.name,
        e.mentee.name,
        e.mentee.email,
        e.status,
        e.mentee._count.dailyReports,
        e.mentee._count.assignedTasks,
        e.mentee._count.menteeMilestones,
        e.mentee._count.blockersRaised,
      ])
    );
  }

  await logAudit({
    organizationId: orgId,
    actorId: session.id,
    action: "CSV_EXPORT_DOWNLOADED",
    targetType: "Organization",
    targetId: orgId,
    metadata: { exportType },
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
