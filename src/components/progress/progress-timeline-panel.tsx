"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/date";
import type { ProgressEvent, ProgressTimelineResponse } from "@/features/progress/types";
import {
  Activity,
  Award,
  CheckSquare,
  ExternalLink,
  FileText,
  Filter,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Loader2,
  MessageSquare,
  ShieldAlert,
} from "lucide-react";

interface ProgressTimelinePanelProps {
  organizationId: string;
  menteeId: string;
  title?: string;
}

function eventIcon(type: ProgressEvent["type"]) {
  switch (type) {
    case "GITHUB_PR_MERGED":
      return <GitMerge className="h-3.5 w-3.5 text-emerald-500" />;
    case "GITHUB_PR_OPENED":
    case "GITHUB_PR_CLOSED":
      return <GitPullRequest className="h-3.5 w-3.5 text-blue-500" />;
    case "GITHUB_COMMIT":
    case "GITHUB_REVIEW_SUBMITTED":
    case "GITHUB_ISSUE":
      return <GitBranch className="h-3.5 w-3.5 text-cyan-500" />;
    case "BLOCKER_RAISED":
    case "BLOCKER_RESPONDED":
    case "BLOCKER_RESOLVED":
      return <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />;
    case "TASK_ASSIGNED":
    case "TASK_STARTED":
    case "TASK_SUBMITTED":
    case "TASK_REVIEWED":
      return <CheckSquare className="h-3.5 w-3.5 text-indigo-500" />;
    case "MILESTONE_SUBMITTED":
    case "MILESTONE_APPROVED":
    case "MILESTONE_CHANGES_REQUESTED":
      return <Award className="h-3.5 w-3.5 text-purple-500" />;
    case "FEEDBACK_PUBLISHED":
      return <MessageSquare className="h-3.5 w-3.5 text-primary" />;
    default:
      return <FileText className="h-3.5 w-3.5 text-muted-foreground" />;
  }
}

export function ProgressTimelinePanel({
  organizationId,
  menteeId,
  title = "Story of Progress Timeline",
}: ProgressTimelinePanelProps) {
  const [mode, setMode] = useState<"story" | "day" | "week">("story");
  const [repositoryId, setRepositoryId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [blockerId, setBlockerId] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [data, setData] = useState<ProgressTimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTimeline = useCallback(
    async (cursor?: string | null) => {
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const qs = new URLSearchParams({
          organizationId,
          menteeId,
          mode,
        });
        if (repositoryId) qs.set("repositoryId", repositoryId);
        if (taskId) qs.set("taskId", taskId);
        if (blockerId) qs.set("blockerId", blockerId);
        if (milestoneId) qs.set("milestoneId", milestoneId);
        if (cursor) qs.set("cursor", cursor);

        const res = await fetch(`/api/progress/timeline?${qs.toString()}`, { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error?.message || "Could not load progress timeline.");
        }
        if (cursor) {
          setData((prev) =>
            prev
              ? {
                  ...json,
                  groups: [...prev.groups, ...json.groups],
                }
              : json
          );
        } else {
          setData(json);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load progress timeline.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [organizationId, menteeId, mode, repositoryId, taskId, blockerId, milestoneId]
  );

  useEffect(() => {
    void fetchTimeline();
  }, [fetchTimeline]);

  const clearFilters = () => {
    setRepositoryId("");
    setTaskId("");
    setBlockerId("");
    setMilestoneId("");
  };

  const hasFilters = Boolean(repositoryId || taskId || blockerId || milestoneId);

  return (
    <Card>
      <CardHeader className="border-b border-border/60 pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4 text-primary" />
              <span>{title}</span>
              {data && (
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {data.totalEvents} events
                </Badge>
              )}
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Cause-and-effect stream across tasks, blockers, daily logs, GitHub activity, reviews, and milestones.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-border bg-secondary/40 p-1">
            {(
              [
                { id: "story", label: "Work Stories" },
                { id: "day", label: "By Day" },
                { id: "week", label: "By Week" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  mode === opt.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Entity Thread Filters */}
        {data && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-muted-foreground">
              <Filter className="h-3 w-3" /> Filter thread:
            </span>

            <select
              aria-label="Filter by repository"
              value={repositoryId}
              onChange={(e) => setRepositoryId(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
            >
              <option value="">All repositories</option>
              {data.filters.repositories.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.fullName}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by task"
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs max-w-[200px]"
            >
              <option value="">All tasks</option>
              {data.filters.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by blocker"
              value={blockerId}
              onChange={(e) => setBlockerId(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs max-w-[200px]"
            >
              <option value="">All blockers</option>
              {data.filters.blockers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by milestone"
              value={milestoneId}
              onChange={(e) => setMilestoneId(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs max-w-[200px]"
            >
              <option value="">All milestones</option>
              {data.filters.milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>

            {hasFilters && (
              <Button size="sm" variant="ghost" onClick={clearFilters} className="h-8 text-xs">
                Reset
              </Button>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-4 sm:p-5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Building unified progress story…</span>
          </div>
        ) : error ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive flex items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={() => void fetchTimeline()}>
              Retry
            </Button>
          </div>
        ) : !data || data.groups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
            No matching progress events found for this filter selection yet.
          </div>
        ) : (
          <div className="space-y-4">
            {data.groups.map((group) => (
              <div
                key={group.key}
                className="rounded-lg border border-border/80 bg-secondary/15 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px] uppercase">
                        {group.kind}
                      </Badge>
                      <h3 className="text-sm font-semibold text-foreground">{group.title}</h3>
                    </div>
                    {group.subtitle && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{group.subtitle}</p>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {group.events.length} step{group.events.length === 1 ? "" : "s"} · Latest{" "}
                    {formatDateTime(group.latestEventAt)}
                  </span>
                </div>

                <ol className="relative space-y-3 border-l border-border pl-4 ml-1.5">
                  {group.events.map((ev) => (
                    <li key={ev.id} className="relative space-y-1 text-xs">
                      <span className="absolute -left-[23px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card">
                        {eventIcon(ev.type)}
                      </span>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{ev.title}</span>
                          {ev.statusBadge && (
                            <Badge variant="secondary" className="font-mono text-[10px]">
                              {ev.statusBadge}
                            </Badge>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {formatDateTime(ev.occurredAt)}
                        </span>
                      </div>
                      {ev.summary && (
                        <p className="text-muted-foreground leading-relaxed">{ev.summary}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                        {ev.actorName && <span>By {ev.actorName}</span>}
                        {ev.url && (
                          <a
                            href={ev.url}
                            target={ev.url.startsWith("http") ? "_blank" : undefined}
                            rel={ev.url.startsWith("http") ? "noreferrer" : undefined}
                            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                          >
                            <span>Inspect evidence</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ))}

            {data.hasMore && data.nextCursor && (
              <div className="flex justify-center pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loadingMore}
                  onClick={() => void fetchTimeline(data.nextCursor)}
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      Loading older events…
                    </>
                  ) : (
                    "Load older progress events"
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

