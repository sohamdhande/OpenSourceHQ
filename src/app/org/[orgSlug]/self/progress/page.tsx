import React from "react";
import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { StudentProgressClient } from "@/app/org/[orgSlug]/student/progress/student-progress-client";

export default async function SelfProgressPage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { tab?: string };
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
    select: { id: true, name: true, slug: true },
  });
  if (!org) redirect("/unauthorized");

  return (
    <StudentProgressClient
      organizationId={org.id}
      organizationName={org.name}
      orgSlug={org.slug}
      menteeId={session.id}
      initialTab={searchParams.tab || "timeline"}
      mode="self"
    />
  );
}

