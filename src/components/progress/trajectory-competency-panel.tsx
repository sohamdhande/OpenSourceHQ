"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import type { CompetencyMapResponse, TrajectoryResponse } from "@/features/progress/types";
import { Award, ChevronDown, ChevronRight, ExternalLink, Loader2, TrendingUp } from "lucide-react";

interface TrajectoryCompetencyPanelProps {
  organizationId: string;
  menteeId?: string;
  scope?: "mentee" | "cohort";
  cohortId?: string;
}

export function TrajectoryCompetencyPanel({
  organizationId,
  menteeId,
  scope = "mentee",
  cohortId,
}: TrajectoryCompetencyPanelProps) {
  const [trajectory, setTrajectory] = useState<TrajectoryResponse | null>(null);
  const [competency, setCompetency] = useState<CompetencyMapResponse | null>(null);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const trajQs = new URLSearchParams({ organizationId, scope });
      if (menteeId) trajQs.set("menteeId", menteeId);
      if (cohortId) trajQs.set("cohortId", cohortId);

      const trajPromise = fetch(`/api/progress/trajectory?${trajQs.toString()}`, {
        cache: "no-store",
      }).then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || "Failed to load trajectory.");
        return json as TrajectoryResponse;
      });

      const compPromise =
        scope === "mentee" && menteeId
          ? fetch(
              `/api/progress/competency?${new URLSearchParams({ organizationId, menteeId }).toString()}`,
              { cache: "no-store" }
            ).then(async (res) => {
              const json = await res.json();
              if (!res.ok) throw new Error(json?.error?.message || "Failed to load competency map.");
              return json as CompetencyMapResponse;
            })
          : Promise.resolve(null);

      const [traj, comp] = await Promise.all([trajPromise, compPromise]);
      setTrajectory(traj);
      setCompetency(comp);
      if (comp?.groups?.[0]?.category) {
        setExpandedGroup((prev) => prev || comp.groups[0].category);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load trajectory and skill map.");
    } finally {
      setLoading(false);
    }
  }, [organizationId, menteeId, scope, cohortId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const chartData = useMemo(() => {
    if (!trajectory) return [];
    return trajectory.weeks.map((w, idx) => ({
      weekLabel: w.weekLabel,
      dateRange: `${w.weekStartKey} → ${w.weekEndKey}`,
      totalOutput: w.totalOutput,
      Logs: w.logsSubmitted,
      Tasks: w.tasksClosed,
      "PRs Merged": w.prsMerged,
      Milestones: w.milestonesApproved,
      ...(trajectory.medianBand?.[idx]
        ? { "Cohort Median": trajectory.medianBand[idx].medianTotalOutput }
        : {}),
    }));
  }, [trajectory]);

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading cohort trajectory &amp; skill competency map…</span>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardContent className="p-4 text-xs text-destructive">{error}</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Week-by-Week Trajectory Chart */}
      {trajectory && (
        <Card>
          <CardHeader className="border-b border-border/60 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  <span>
                    Week-by-Week {scope === "cohort" ? "Cohort" : "Progress"} Trajectory
                  </span>
                </CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {trajectory.cohortName ? `${trajectory.cohortName} · ` : ""}
                  {trajectory.medianBand
                    ? `Includes anonymized cohort median across ${trajectory.activePeerCount} active peers (no individual peer data exposed).`
                    : "Weekly verified logs, closed tasks, merged PRs, and approved milestones."}
                </p>
              </div>
              {trajectory.cohortName && (
                <Badge variant="outline" className="font-mono text-[10px]">
                  {trajectory.cohortName}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-4">
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="weekLabel" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted) / 0.25)" }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0]?.payload as { dateRange?: string; totalOutput?: number } | undefined;
                      return (
                        <div className="min-w-[190px] rounded-lg border border-border bg-popover/95 px-3 py-2.5 text-xs text-popover-foreground shadow-lg backdrop-blur-sm">
                          <div className="mb-2 flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                            <span className="font-semibold text-foreground">{label}</span>
                            {row?.dateRange && (
                              <span className="font-mono text-[10px] text-muted-foreground">{row.dateRange}</span>
                            )}
                          </div>
                          <div className="space-y-1">
                            {payload.map((entry) => (
                              <div key={String(entry.dataKey)} className="flex items-center justify-between gap-4">
                                <span className="flex items-center gap-1.5 text-muted-foreground">
                                  <span
                                    className="inline-block h-2 w-2 rounded-full"
                                    style={{ backgroundColor: entry.color || "#64748b" }}
                                  />
                                  <span>{entry.name}</span>
                                </span>
                                <span className="font-mono font-medium tabular-nums text-foreground">
                                  {entry.value}
                                </span>
                              </div>
                            ))}
                          </div>
                          {typeof row?.totalOutput === "number" && (
                            <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-1.5 text-[11px]">
                              <span className="text-muted-foreground">Total Output</span>
                              <span className="font-mono font-semibold tabular-nums text-foreground">
                                {row.totalOutput}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar dataKey="Logs" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="Tasks" stackId="a" fill="#10b981" />
                  <Bar dataKey="PRs Merged" stackId="a" fill="#8b5cf6" />
                  <Bar dataKey="Milestones" stackId="a" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                  {trajectory.medianBand && (
                    <Line
                      type="monotone"
                      dataKey="Cohort Median"
                      stroke="#64748b"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 3 }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Skill Competency Graph + Feedback Dimensions */}
      {competency && (
        <Card>
          <CardHeader className="border-b border-border/60 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Award className="h-4 w-4 text-purple-500" />
                  <span>Skill Competency Map &amp; Mentor Dimensions</span>
                </CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Expand each skill category to inspect approved milestones and linked daily-log evidence.
                </p>
              </div>
              <Badge variant="success" className="font-mono text-[11px]">
                {competency.overallMasteryPct}% Overall Mastery
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="p-4 space-y-5 text-xs">
            {/* Skill Categories */}
            {competency.groups.length === 0 ? (
              <p className="text-muted-foreground">No learning paths or milestones assigned yet.</p>
            ) : (
              <div className="space-y-2.5">
                {competency.groups.map((grp) => {
                  const isOpen = expandedGroup === grp.category;
                  return (
                    <div
                      key={grp.category}
                      className="rounded-lg border border-border bg-secondary/15 overflow-hidden"
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedGroup(isOpen ? null : grp.category)}
                        className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-muted/30 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          )}
                          <span className="font-semibold text-foreground">{grp.category}</span>
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            {grp.approvedCount}/{grp.totalCount} approved
                          </Badge>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full bg-purple-500"
                              style={{ width: `${grp.masteryPct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[11px] font-bold tabular-nums">
                            {grp.masteryPct}%
                          </span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-border/60 bg-card p-3 space-y-2">
                          {grp.milestones.map((ms) => (
                            <div
                              key={ms.milestoneId}
                              className="rounded border border-border/70 p-2.5 space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span className="font-medium text-foreground">{ms.title}</span>
                                  <span className="ml-2 text-[11px] text-muted-foreground">
                                    ({ms.learningPathTitle}{ms.skillName ? ` · ${ms.skillName}` : ""})
                                  </span>
                                </div>
                                <Badge
                                  variant={ms.status === "APPROVED" ? "success" : "outline"}
                                  className="font-mono text-[10px]"
                                >
                                  {ms.status}
                                </Badge>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {ms.evidenceUrl && (
                                  <a
                                    href={ms.evidenceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                                  >
                                    Milestone evidence <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                                {ms.linkedEvidence.map((le, i) => (
                                  <a
                                    key={i}
                                    href={le.url}
                                    target={le.url.startsWith("http") ? "_blank" : undefined}
                                    rel={le.url.startsWith("http") ? "noreferrer" : undefined}
                                    className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-[10px] text-foreground hover:text-primary"
                                  >
                                    <span>{le.label} ({le.reportDate})</span>
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Structured Feedback Dimensions */}
            <div className="border-t border-border/60 pt-4 space-y-2.5">
              <h4 className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Verified Mentor Evaluation Dimensions
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {(
                  [
                    ["Code Quality", competency.feedbackDimensions.codeQuality],
                    ["Communication", competency.feedbackDimensions.communication],
                    ["Collaboration", competency.feedbackDimensions.collaboration],
                    ["Problem Solving", competency.feedbackDimensions.problemSolving],
                    ["Consistency", competency.feedbackDimensions.consistency],
                  ] as const
                ).map(([label, val]) => (
                  <div key={label} className="rounded border border-border bg-secondary/20 p-2.5">
                    <span className="text-[10px] font-mono uppercase text-muted-foreground block">
                      {label}
                    </span>
                    <span className="mt-1 block font-semibold text-foreground">
                      {val || "Pending evaluation"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

