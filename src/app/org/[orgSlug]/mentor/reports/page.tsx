import React from "react";
import prisma from "@/lib/db";
import { notFound } from "next/navigation";
import { getSession } from "@/server/auth/session";
import { AdminReportsClient } from "@/components/reports/admin-reports-client";

export default async function MentorReportsPage({
  params,
}: {
  params: { orgSlug: string };
}) {
  const session = await getSession();
  if (!session) return null;

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
    select: { id: true },
  });
  if (!org) notFound();

  const membership = session.isPlatformSuperAdmin
    ? null
    : await prisma.organizationMembership.findUnique({
        where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
        select: { role: true },
      });
  const isMentorOnly = membership?.role === "MENTOR" && !session.isPlatformSuperAdmin;

  const cohorts = await prisma.cohort.findMany({
    where: {
      organizationId: org.id,
      ...(isMentorOnly ? { mentors: { some: { mentorId: session.id } } } : {}),
    },
    select: { id: true, name: true, slug: true },
    orderBy: { name: "asc" },
  });

  const cohortIds = cohorts.map((c) => c.id);
  const reports = await prisma.dailyReport.findMany({
    where: {
      organizationId: org.id,
      isSelfTracked: false,
      ...(isMentorOnly ? { cohortId: { in: cohortIds } } : {}),
    },
    include: {
      mentee: { select: { id: true, name: true, email: true, imageUrl: true } },
      cohort: { select: { id: true, name: true, slug: true } },
      links: true,
      reviews: {
        include: {
          reviewer: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: [{ reportDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });

  return (
    <AdminReportsClient
      initialReports={reports}
      cohorts={cohorts}
      orgSlug={params.orgSlug}
    />
  );
}
