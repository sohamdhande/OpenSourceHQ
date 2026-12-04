"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/date";
import type { BreakthroughDto, PrLifecycleResponse } from "@/features/progress/types";
import {
  Award,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  Globe2,
  Loader2,
  Lock,
  Sparkles,
} from "lucide-react";

interface PrLifecyclePanelProps {
  organizationId: string;
  menteeId: string;
  canPublishBreakthroughs?: boolean;
}

export function PrLifecyclePanel({
  organizationId,
  menteeId,
  canPublishBreakthroughs = false,
}: PrLifecyclePanelProps) {
  const [lifecycle, setLifecycle] = useState<PrLifecycleResponse | null>(null);
  const [breakthroughs, setBreakthroughs] = useState<BreakthroughDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ organizationId, menteeId });
      const [prRes, btRes] = await Promise.all([
        fetch(`/api/progress/pr-lifecycle?${qs.toString()}`, { cache: "no-store" }),
        fetch(`/api/progress/breakthroughs?${qs.toString()}`, { cache: "no-store" }),
      ]);
      const [prJson, btJson] = await Promise.all([prRes.json(), btRes.json()]);
      if (!prRes.ok) throw new Error(prJson?.error?.message || "Failed to load PR journeys.");
      if (!btRes.ok) throw new Error(btJson?.error?.message || "Failed to load breakthroughs.");
      setLifecycle(prJson);
      setBreakthroughs(btJson.breakthroughs || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load PR lifecycle data.");
    } finally {
      setLoading(false);
    }
  }, [organizationId, menteeId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const togglePublish = async (b: BreakthroughDto) => {
    setTogglingId(b.id);
    try {
      const res = await fetch("/api/progress/breakthroughs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          breakthroughId: b.id,
          publishedToCohort: !b.publishedToCohort,
        }),
      });
      const json = await res.json();
      if (res.ok && json.breakthrough) {
        setBreakthroughs((prev) =>
          prev.map((item) => (item.id === b.id ? json.breakthrough : item))
        );
      }
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Analyzing PR pipelines, contribution mix, and breakthroughs…</span>
        </CardContent>
      </Card>
    );
  }

  if (error || !lifecycle) {
    return (
      <Card>
        <CardContent className="p-4 text-xs text-destructive">
          {error || "PR lifecycle unavailable."}
        </CardContent>
      </Card>
    );
  }

  const { mix, journeys, summary } = lifecycle;

  return (
    <div className="space-y-6">
      {/* Anti-Vanity Contribution Mix */}
      <Card>
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-semibold">
                Contribution Mix (Anti-Vanity Breakdown)
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Distinguishes shipped PR outcomes &amp; code reviews from raw commit volume.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <Badge variant="success">{summary.merged} Merged</Badge>
              <Badge variant="cyan">{summary.open + summary.underReview} Open</Badge>
              {summary.staleOver5d > 0 && (
                <Badge variant="warning">{summary.staleOver5d} Stale (&gt;5d)</Badge>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          {mix.totalCount === 0 ? (
            <p className="text-xs text-muted-foreground">
              No verified non-fixture GitHub events recorded yet.
            </p>
          ) : (
            <>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="bg-emerald-500"
                  style={{ width: `${mix.codeAuthoredPct}%` }}
                  title={`Code Authored (PRs & Releases): ${mix.codeAuthoredPct}%`}
                />
                <div
                  className="bg-blue-500"
                  style={{ width: `${mix.collaborationPct}%` }}
                  title={`Community Collaboration (Reviews & Issues): ${mix.collaborationPct}%`}
                />
                <div
                  className="bg-zinc-400"
                  style={{ width: `${mix.rawCommitsPct}%` }}
                  title={`Raw Commits: ${mix.rawCommitsPct}%`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg border border-border/70 bg-secondary/20 p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-foreground">Code Authored (PRs)</span>
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
                  </div>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                    {mix.codeAuthoredCount}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({mix.codeAuthoredPct}%)
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-secondary/20 p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-foreground">Reviews &amp; Issues</span>
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-500" />
                  </div>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                    {mix.communityCollaborationCount}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({mix.collaborationPct}%)
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-secondary/20 p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-foreground">Raw Commits</span>
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-zinc-400" />
                  </div>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                    {mix.rawCommitsCount}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({mix.rawCommitsPct}%)
                    </span>
                  </p>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* PR Journey Pipeline */}
      <Card>
        <CardHeader className="pb-3 border-b border-border/60">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <GitPullRequest className="h-4 w-4 text-primary" />
            <span>Pull Request Journeys ({journeys.length})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          {journeys.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">
              No pull request lifecycles recorded yet for tracked repositories.
            </p>
          ) : (
            <div className="space-y-3">
              {journeys.map((j) => (
                <div
                  key={j.key}
                  className="rounded-lg border border-border bg-secondary/15 p-3.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {j.state === "MERGED" ? (
                          <GitMerge className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <GitPullRequest className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                        )}
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {j.repositoryFullName} #{j.prNumber}
                        </span>
                        <Badge
                          variant={
                            j.state === "MERGED"
                              ? "success"
                              : j.state === "UNDER_REVIEW"
                              ? "cyan"
                              : j.state === "CLOSED"
                              ? "secondary"
                              : "default"
                          }
                          className="font-mono text-[10px]"
                        >
                          {j.state.replace("_", " ")}
                        </Badge>
                        {j.isStale && (
                          <Badge variant="warning" className="font-mono text-[10px]">
                            Stale {j.ageDays}d
                          </Badge>
                        )}
                      </div>
                      <p className="font-semibold text-foreground">{j.title}</p>
                    </div>

                    {j.url && (
                      <a
                        href={j.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline shrink-0"
                      >
                        <span>Open PR</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {/* Lifecycle Stages */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Opened {formatDate(j.openedAt)} · {j.ageDays}d age
                    </span>
                    <span>•</span>
                    <span>{j.reviewInteractionsCount} review interaction(s)</span>
                    {j.linkedTasks.map((t) => (
                      <Badge key={t.assignmentId} variant="outline" className="text-[10px]">
                        Task: {t.title} ({t.status})
                      </Badge>
                    ))}
                    {j.linkedMilestones.map((m) => (
                      <Badge key={m.milestoneId} variant="outline" className="text-[10px]">
                        Milestone: {m.title}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Open-Source Firsts & Breakthroughs */}
      <Card>
        <CardHeader className="pb-3 border-b border-border/60">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <span>Open-Source Firsts &amp; Breakthroughs ({breakthroughs.length})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          {breakthroughs.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">
              Verified milestones like First PR Opened, First Upstream PR Merged, and Clean Sweep Weeks appear here automatically.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {breakthroughs.map((b) => (
                <div
                  key={b.id}
                  className="rounded-lg border border-border bg-secondary/15 p-3.5 flex flex-col justify-between gap-2.5 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Award className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                        <span className="font-semibold text-foreground">{b.title}</span>
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {formatDate(b.achievedAt)}
                      </span>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">{b.summary}</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={b.publishedToCohort ? "success" : "secondary"}
                        className="gap-1 text-[10px]"
                      >
                        {b.publishedToCohort ? (
                          <>
                            <Globe2 className="h-2.5 w-2.5" /> Cohort Feed
                          </>
                        ) : (
                          <>
                            <Lock className="h-2.5 w-2.5" /> Private
                          </>
                        )}
                      </Badge>
                      {b.evidenceUrl && (
                        <a
                          href={b.evidenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline text-[11px]"
                        >
                          Proof <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {canPublishBreakthroughs && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={togglingId === b.id}
                        onClick={() => void togglePublish(b)}
                        className="h-7 text-[11px]"
                      >
                        {togglingId === b.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : b.publishedToCohort ? (
                          "Unpublish"
                        ) : (
                          <>
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Publish to Cohort
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

