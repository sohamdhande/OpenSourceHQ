"use client";

import React, { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/date";
import type { VerifyContextResponse } from "@/features/progress/types";
import {
  CheckSquare,
  ExternalLink,
  GitBranch,
  Loader2,
  ShieldAlert,
} from "lucide-react";

interface VerifyEvidencePanelProps {
  organizationId: string;
  menteeId: string;
  dateKey: string;
}

export function VerifyEvidencePanel({
  organizationId,
  menteeId,
  dateKey,
}: VerifyEvidencePanelProps) {
  const [context, setContext] = useState<VerifyContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          organizationId,
          menteeId,
          date: dateKey,
        });
        const res = await fetch(`/api/progress/verify-context?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || "Failed to load verify evidence");
        if (!cancelled) setContext(json);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load verify evidence");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [organizationId, menteeId, dateKey]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/20 p-4 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>Loading verified GitHub, blocker &amp; task evidence…</span>
      </div>
    );
  }

  if (error || !context) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
        {error || "Verify context unavailable."}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-secondary/20 p-3.5 text-xs">
      <div className="flex items-center justify-between border-b border-border/60 pb-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-foreground">
          Verify &amp; Review Evidence ({context.date})
        </span>
        <Badge variant="outline" className="font-mono text-[10px]">
          {context.dayActivities.length} same-day · {context.weekActivities.length} 7d events
        </Badge>
      </div>

      {/* Same-day & Week GitHub Activity */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <GitBranch className="h-3.5 w-3.5 text-cyan-500" />
          <span>Verified GitHub Activity</span>
        </div>
        {context.dayActivities.length === 0 && context.weekActivities.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            No non-fixture GitHub events recorded in this 7-day window.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {(context.dayActivities.length > 0 ? context.dayActivities : context.weekActivities.slice(0, 5)).map(
              (act) => (
                <div
                  key={act.id}
                  className="rounded border border-border/70 bg-card px-2.5 py-1.5 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="secondary" className="font-mono text-[9px] px-1 py-0">
                        {act.activityType.replace(/_/g, " ")}
                      </Badge>
                      {act.repositoryFullName && (
                        <span className="font-mono text-[10px] text-muted-foreground truncate">
                          {act.repositoryFullName}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-foreground line-clamp-1">
                      {act.title}
                    </p>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {formatDateTime(act.occurredAt)}
                    </span>
                  </div>
                  {act.url && (
                    <a
                      href={act.url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-primary hover:underline"
                      aria-label={`Open ${act.title} on GitHub`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* Open Blockers */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
          <span>Open Blockers ({context.openBlockers.length})</span>
        </div>
        {context.openBlockers.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No open blockers for this mentee.</p>
        ) : (
          <div className="space-y-1">
            {context.openBlockers.slice(0, 4).map((b) => (
              <div
                key={b.id}
                className="rounded border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 flex items-center justify-between gap-2"
              >
                <span className="truncate font-medium text-foreground">{b.title}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <Badge variant="warning" className="text-[9px]">
                    {b.urgency}
                  </Badge>
                  <span className="font-mono text-[10px] text-muted-foreground">{b.ageHours}h</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Task Changes */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <CheckSquare className="h-3.5 w-3.5 text-emerald-500" />
          <span>Recent Task State &amp; PR Links ({context.taskChanges.length})</span>
        </div>
        {context.taskChanges.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No active task assignments.</p>
        ) : (
          <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
            {context.taskChanges.slice(0, 5).map((tc) => (
              <div
                key={tc.assignmentId}
                className="rounded border border-border/70 bg-card px-2.5 py-1.5 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground truncate">{tc.title}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {tc.prLiveStatus && (
                      <Badge
                        variant={tc.prLiveStatus === "MERGED" ? "success" : "cyan"}
                        className="font-mono text-[9px]"
                      >
                        PR {tc.prLiveStatus}
                      </Badge>
                    )}
                    <Badge variant="outline" className="font-mono text-[9px]">
                      {tc.status}
                    </Badge>
                  </div>
                </div>
                {tc.latestSubmission && (
                  <p className="text-[10px] text-muted-foreground line-clamp-1">
                    Latest submission: {tc.latestSubmission.notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

