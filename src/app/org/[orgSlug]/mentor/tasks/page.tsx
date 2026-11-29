import React from "react";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { MentorTasksManager } from "./mentor-tasks-manager";
import { TaskTemplatesPanel } from "@/components/tasks/task-templates-panel";
import { resolvePrStatusMap } from "@/features/tasks/task-pr-sync";

export default async function MentorTasksPage({ params }: { params: { orgSlug: string } }) {
  const session = await getSession();
  if (!session) return null;

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
  });
  if (!org) return null;

  const membership = session.isPlatformSuperAdmin
    ? null
    : await prisma.organizationMembership.findUnique({
        where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
        select: { role: true },
      });
  const isMentorOnly = membership?.role === "MENTOR" && !session.isPlatformSuperAdmin;

  // Cohorts in this organization (scoped for mentors)
  const cohorts = await prisma.cohort.findMany({
    where: {
      organizationId: org.id,
      ...(isMentorOnly ? { mentors: { some: { mentorId: session.id } } } : {}),
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const assignedCohortIds = cohorts.map((c) => c.id);

  // Repositories tracked in this org
  const repositories = await prisma.repository.findMany({
    where: { organizationId: org.id },
    select: { id: true, fullName: true },
    orderBy: { fullName: "asc" },
  });

  // Mentees in this organization (scoped for mentors)
  const menteeMemberships = await prisma.organizationMembership.findMany({
    where: {
      organizationId: org.id,
      role: "MENTEE",
      status: "ACTIVE",
      ...(isMentorOnly
        ? { user: { cohortEnrollments: { some: { cohortId: { in: assignedCohortIds }, status: "ACTIVE" } } } }
        : {}),
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          cohortEnrollments: {
            where: {
              status: "ACTIVE",
              cohort: {
                organizationId: org.id,
                status: "ACTIVE",
                ...(isMentorOnly ? { id: { in: assignedCohortIds } } : {}),
              },
            },
            select: { cohortId: true },
          },
        },
      },
    },
  });
  const mentees = menteeMemberships.map((m) => ({
    id: m.user.id,
    name: m.user.name,
    email: m.user.email,
    cohortIds: m.user.cohortEnrollments.map((e) => e.cohortId),
  }));

  // Tasks in org (scoped for mentors)
  const tasksRaw = await prisma.task.findMany({
    where: {
      organizationId: org.id,
      isSelfTracked: false,
      ...(isMentorOnly
        ? {
            OR: [
              { createdById: session.id },
              { cohortId: { in: assignedCohortIds } },
            ],
          }
        : {}),
    },
    include: {
      creator: { select: { id: true, name: true } },
      cohort: { select: { id: true, name: true } },
      repository: { select: { id: true, fullName: true } },
      assignments: {
        include: {
          mentee: { select: { id: true, name: true, email: true } },
          submissions: { orderBy: { submittedAt: "desc" } },
          reviews: { orderBy: { createdAt: "desc" } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const candidateUrls = tasksRaw.flatMap((t) =>
    t.assignments.flatMap((a) => a.submissions.map((s) => s.evidenceUrl))
  );
  const prStatusMap = await resolvePrStatusMap(org.id, candidateUrls);

  const tasks = tasksRaw.map((t) => ({
    ...t,
    dueAt: t.dueAt?.toISOString() || null,
    assignments: t.assignments.map((a) => ({
      ...a,
      submissions: a.submissions.map((s) => ({
        ...s,
        submittedAt: s.submittedAt.toISOString(),
        prStatus: (s.evidenceUrl && prStatusMap[s.evidenceUrl]) || null,
      })),
      reviews: a.reviews.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
  }));

  return (
    <>
      <MentorTasksManager
        tasks={tasks}
        cohorts={cohorts}
        repositories={repositories}
        mentees={mentees}
        orgId={org.id}
        orgSlug={params.orgSlug}
      />
      <TaskTemplatesPanel orgId={org.id} cohorts={cohorts} />
    </>
  );
}
