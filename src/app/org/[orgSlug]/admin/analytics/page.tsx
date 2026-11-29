import React from "react";
import prisma from "@/lib/db";
import { getOrganizationAnalytics } from "@/features/analytics/analytics-service";
import { AdminAnalyticsClient } from "@/components/analytics/admin-analytics-client";

export default async function AdminAnalyticsPage({ params }: { params: { orgSlug: string } }) {
  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
    select: { id: true, name: true, slug: true },
  });
  if (!org) return null;

  const { metrics, cohortComparison, activeBlockers } = await getOrganizationAnalytics(org.id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <a
          href={`/api/orgs/${org.id}/exports?type=cohort-analytics`}
          className="inline-flex items-center rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium hover:bg-secondary/80"
        >
          Export Cohort CSV
        </a>
        <a
          href={`/api/orgs/${org.id}/exports?type=mentee-progress`}
          className="inline-flex items-center rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium hover:bg-secondary/80"
        >
          Export Mentee Progress CSV
        </a>
        <a
          href={`/api/orgs/${org.id}/exports?type=attendance`}
          className="inline-flex items-center rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium hover:bg-secondary/80"
        >
          Export Attendance CSV
        </a>
      </div>
      <AdminAnalyticsClient
        orgSlug={org.slug}
        orgName={org.name}
        metrics={metrics}
        cohortComparison={cohortComparison}
        activeBlockers={activeBlockers}
      />
    </div>
  );
}
