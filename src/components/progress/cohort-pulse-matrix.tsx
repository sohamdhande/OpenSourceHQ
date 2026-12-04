"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/date";
import type { CohortPulseResponse, HealthFlagCode } from "@/features/progress/types";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Filter,
  GitPullRequest,
  Loader2,
  ShieldAlert,
} from "lucide-react";

interface CohortPulseMatrixProps {
  organizationId: string;
  orgSlug: string;
}

const FLAG_META: Record<
  HealthFlagCode,
  { label: string; variant: "warning" | "destructive" | "success" }
> = {
  SILENT_4D: { label: "Silent 4d+", variant: "warning" },
  STALE_PR: { label: "Stale PR", variant: "warning" },
  BLOCKER_WAITING_24H: { label: "Blocker Waiting 24h+", variant: "destructive" },
  REVISION_LOOP: { label: "Revision Loop", variant: "warning" },
  SHIPPING_STEADILY: { label: "Shipping Steadily", variant: "success" },
};

export function CohortPulseMatrix({ organizationId, orgSlug }: CohortPulseMatrixProps) {
  const [data, setData] = useState<CohortPulseResponse | null>(null);
  const [cohortFilter, setCohortFilter] = useState<string>("");
  const [flagFilter, setFlagFilter] = useState<HealthFlagCode | "ALL">("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPulse = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ organizationId });
      if (cohortFilter) qs.set("cohortId", cohortFilter);
      const res = await fetch(`/api/progress/cohort-pulse?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not load cohort pulse.");
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load cohort pulse.");
    } finally {
      setLoading(false);
    }
  }, [organizationId, cohortFilter]);

  useEffect(() => {
    void loadPulse();
  }, [loadPulse]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    if (flagFilter === "ALL") return data.rows;
    return data.rows.filter((row) => row.healthFlags.some((f) => f.code === flagFilter));
  }, [data, flagFilter]);

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Computing cohort momentum matrix &amp; mentor SLA wait times…</span>
        </CardContent>
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="flex items-center justify-between p-4 text-xs text-destructive">
          <span>{error || "Cohort pulse unavailable."}</span>
          <Button size="sm" variant="outline" onClick={() => void loadPulse()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { sla, flagCounts, cohorts } = data;

  return (
    <div className="space-y-4">
      {/* Mentor Review SLA Wait-Time Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Card className="p-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            <span>Pending Reports SLA</span>
            <Clock className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums">
              {sla.pendingReportsCount} waiting
            </span>
            <span className="text-xs font-mono text-muted-foreground">
              {sla.oldestPendingReportHours !== null
                ? `Oldest: ${sla.oldestPendingReportHours}h`
                : "Queue clear"}
            </span>
          </div>
          {sla.oldestPendingReport && (
            <Link
              href={`/org/${orgSlug}/mentor/reports`}
              className="mt-1 block text-[11px] text-primary hover:underline truncate"
            >
              Oldest: {sla.oldestPendingReport.menteeName} ({sla.oldestPendingReport.reportDate})
            </Link>
          )}
        </Card>

        <Card className="p-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            <span>Task Evaluations SLA</span>
            <GitPullRequest className="h-3.5 w-3.5 text-primary" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums">
              {sla.taskSubmissionsWaitingCount} waiting
            </span>
            <span className="text-xs font-mono text-muted-foreground">
              {sla.oldestTaskSubmissionWaitHours !== null
                ? `Oldest: ${sla.oldestTaskSubmissionWaitHours}h`
                : "Queue clear"}
            </span>
          </div>
          <Link
            href={`/org/${orgSlug}/mentor/tasks`}
            className="mt-1 block text-[11px] text-primary hover:underline"
          >
            Open task evaluation queue →
          </Link>
        </Card>

        <Card className="p-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            <span>Blocker 1st Response</span>
            <ShieldAlert className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums">
              {sla.medianBlockerFirstResponseHours !== null
                ? `${sla.medianBlockerFirstResponseHours}h median`
                : "No responses yet"}
            </span>
          </div>
          <Link
            href={`/org/${orgSlug}/mentor/blockers`}
            className="mt-1 block text-[11px] text-primary hover:underline"
          >
            Open blocker triage →
          </Link>
        </Card>
      </div>

      {/* Cohort Momentum Matrix */}
      <Card>
        <CardHeader className="border-b border-border/60 pb-3 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-primary" />
                <span>Cohort Momentum Matrix ({filteredRows.length})</span>
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Explainable multi-signal health flags across reporting rhythm, PR pipeline, tasks, milestones, and blockers.
              </p>
            </div>

            {cohorts.length > 1 && (
              <select
                aria-label="Filter by cohort"
                value={cohortFilter}
                onChange={(e) => setCohortFilter(e.target.value)}
                className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
              >
                <option value="">All active cohorts</option>
                {cohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Clickable Deterministic Health Flag Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-muted-foreground mr-1">
              <Filter className="h-3 w-3" /> Signal filter:
            </span>
            <button
              type="button"
              onClick={() => setFlagFilter("ALL")}
              className={`rounded-md px-2.5 py-1 text-[11px] font-mono transition-colors ${
                flagFilter === "ALL"
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              All ({data.rows.length})
            </button>
            {(Object.keys(FLAG_META) as HealthFlagCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setFlagFilter(flagFilter === code ? "ALL" : code)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-mono transition-colors ${
                  flagFilter === code
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "bg-secondary text-muted-foreground hover:text-foreground"
                }`}
              >
                {FLAG_META[code].label} ({flagCounts[code] ?? 0})
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No mentees match the selected cohort or signal filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-4">Mentee</th>
                    <th className="py-2.5 px-3">7d Report Rhythm</th>
                    <th className="py-2.5 px-3">PR Pipeline</th>
                    <th className="py-2.5 px-3">Task Velocity</th>
                    <th className="py-2.5 px-3">Milestones</th>
                    <th className="py-2.5 px-3">Blockers</th>
                    <th className="py-2.5 px-3">Explainable Health Flags</th>
                    <th className="py-2.5 px-4 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredRows.map((row) => (
                    <tr
                      key={`${row.cohortId}-${row.menteeId}`}
                      className="hover:bg-muted/20 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <Link
                          href={`/org/${orgSlug}/mentor/mentees/${row.menteeId}`}
                          className="font-semibold text-foreground hover:text-primary hover:underline block"
                        >
                          {row.name}
                        </Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-muted-foreground">
                          <span>{row.cohortName}</span>
                          {row.githubUsername && <span>· @{row.githubUsername}</span>}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          Last active:{" "}
                          {row.lastActiveTouchpoint
                            ? formatDateTime(row.lastActiveTouchpoint)
                            : "None yet"}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1" title={`${row.reportRhythm.submittedCount7d}/7 days logged`}>
                          {row.reportRhythm.days.map((d) => (
                            <span
                              key={d.dateKey}
                              title={`${d.dateKey}: ${d.submitted ? d.status || "Submitted" : "Missing"}`}
                              className={`inline-block h-2.5 w-2.5 rounded-full ${
                                d.submitted ? "bg-emerald-500" : "bg-muted border border-border"
                              }`}
                            />
                          ))}
                        </div>
                        <span className="mt-1 block font-mono text-[10px] text-muted-foreground">
                          {row.reportRhythm.submittedCount7d}/7d
                        </span>
                      </td>

                      <td className="py-3 px-3 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            {row.prPipeline.merged} merged
                          </span>
                          <span className="text-muted-foreground">· {row.prPipeline.open} open</span>
                        </div>
                        {row.prPipeline.staleOver5d > 0 && (
                          <span className="text-[10px] text-amber-600 dark:text-amber-400">
                            {row.prPipeline.staleOver5d} stale &gt;5d
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 font-mono">
                        <span>
                          {row.taskVelocity.completed}/{row.taskVelocity.assigned}
                        </span>
                        {row.taskVelocity.overdue > 0 && (
                          <span className="block text-[10px] text-destructive">
                            {row.taskVelocity.overdue} overdue
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 font-mono">
                        {row.learningProgress.approved}/{row.learningProgress.total}
                      </td>

                      <td className="py-3 px-3 font-mono">
                        <span
                          className={
                            row.blockerLoad.activeCount > 0 ? "text-amber-600 font-semibold" : "text-muted-foreground"
                          }
                        >
                          {row.blockerLoad.activeCount} active
                        </span>
                        {row.blockerLoad.oldestUnansweredHours !== null && (
                          <span className="block text-[10px] text-destructive">
                            Waiting {row.blockerLoad.oldestUnansweredHours}h
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {row.healthFlags.length === 0 ? (
                            <span className="text-[10px] text-muted-foreground">Normal</span>
                          ) : (
                            row.healthFlags.map((flag) => (
                              <Link
                                key={flag.code}
                                href={`/org/${orgSlug}/mentor/mentees/${row.menteeId}?tab=${flag.targetTab}`}
                                title={flag.reason}
                              >
                                <Badge
                                  variant={FLAG_META[flag.code].variant}
                                  className="gap-1 text-[10px] cursor-pointer"
                                >
                                  {flag.severity === "positive" ? (
                                    <CheckCircle2 className="h-2.5 w-2.5" />
                                  ) : (
                                    <AlertTriangle className="h-2.5 w-2.5" />
                                  )}
                                  {flag.label}
                                </Badge>
                              </Link>
                            ))
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            href={`/org/${orgSlug}/mentor/mentees/${row.menteeId}`}
                            className="font-medium text-primary hover:underline"
                          >
                            Dossier
                          </Link>
                          <Link
                            href={`/org/${orgSlug}/mentor/mentees/${row.menteeId}/dossier`}
                            className="font-mono text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            Export
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

