import React from "react";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { MentorEventsClient } from "./mentor-events-client";
import { APP_TIMEZONE } from "@/lib/timezone";

export default async function MentorEventsPage({ params }: { params: { orgSlug: string } }) {
  const session = await getSession();
  if (!session) return null;

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
  });
  if (!org) return null;

  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
  });
  if (
    !session.isPlatformSuperAdmin &&
    (membership?.status !== "ACTIVE" || !["ORG_ADMIN", "MENTOR"].includes(membership.role))
  ) {
    return null;
  }

  const isMentorOnly = membership?.role === "MENTOR" && !session.isPlatformSuperAdmin;

  const [eventsRaw, cohorts, menteeMemberships] = await Promise.all([
    prisma.event.findMany({
      where: {
        organizationId: org.id,
        ...(isMentorOnly
          ? { OR: [{ cohortId: null }, { cohort: { mentors: { some: { mentorId: session.id } } } }] }
          : {}),
      },
      include: {
        cohort: { select: { id: true, name: true } },
        attendances: { include: { user: { select: { id: true, name: true, imageUrl: true } } } },
      },
      orderBy: { startsAt: "asc" },
    }),
    prisma.cohort.findMany({
      where: {
        organizationId: org.id,
        status: "ACTIVE",
        ...(isMentorOnly ? { mentors: { some: { mentorId: session.id } } } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.organizationMembership.findMany({
      where: {
        organizationId: org.id,
        role: "MENTEE",
        status: "ACTIVE",
        ...(isMentorOnly
          ? {
              user: {
                cohortEnrollments: {
                  some: {
                    status: "ACTIVE",
                    cohort: {
                      organizationId: org.id,
                      status: "ACTIVE",
                      mentors: { some: { mentorId: session.id } },
                    },
                  },
                },
              },
            }
          : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            cohortEnrollments: {
              where: { status: "ACTIVE", cohort: { organizationId: org.id, status: "ACTIVE" } },
              select: { cohortId: true },
            },
          },
        },
      },
      orderBy: { user: { name: "asc" } },
    }),
  ]);

  const events = eventsRaw.map((ev) => ({
    id: ev.id,
    title: ev.title,
    description: ev.description,
    startsAt: ev.startsAt.toISOString(),
    endsAt: ev.endsAt.toISOString(),
    timezone: ev.timezone,
    meetingUrl: ev.meetingUrl,
    location: ev.location,
    cohort: ev.cohort,
    attendances: ev.attendances.map((a) => ({
      id: a.id,
      status: a.status,
      note: a.note,
      user: a.user,
    })),
  }));

  const mentees = menteeMemberships.map((m) => ({
    id: m.user.id,
    name: m.user.name,
    email: m.user.email,
    cohortIds: m.user.cohortEnrollments.map((e) => e.cohortId),
  }));

  return (
    <MentorEventsClient
      orgId={org.id}
      organizationTimezone={APP_TIMEZONE}
      events={events}
      cohorts={cohorts}
      mentees={mentees}
    />
  );
}
