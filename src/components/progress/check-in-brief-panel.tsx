"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { formatDate, formatDateTime } from "@/lib/date";
import type { CheckInBriefResponse, MeetingActionItemDto } from "@/features/progress/types";
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  GitMerge,
  Loader2,
  MessageSquare,
  NotebookPen,
  Plus,
  Sparkles,
} from "lucide-react";

interface CheckInBriefPanelProps {
  organizationId: string;
  menteeId: string;
  canManageAsMentor?: boolean;
}

export function CheckInBriefPanel({
  organizationId,
  menteeId,
  canManageAsMentor = false,
}: CheckInBriefPanelProps) {
  const [brief, setBrief] = useState<CheckInBriefResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [agenda, setAgenda] = useState("");
  const [notes, setNotes] = useState("");
  const [actionItems, setActionItems] = useState<MeetingActionItemDto[]>([]);
  const [newActionText, setNewActionText] = useState("");
  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBrief = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ organizationId, menteeId });
      const res = await fetch(`/api/progress/check-in-brief?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load check-in brief.");
      setBrief(json);
      setAgenda(json.upcomingAgendaNote?.agenda || "");
      setActionItems(json.upcomingAgendaNote?.actionItemsJson || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load 1:1 brief.");
    } finally {
      setLoading(false);
    }
  }, [organizationId, menteeId]);

  useEffect(() => {
    void loadBrief();
  }, [loadBrief]);

  const handleSaveAgenda = async (finalize = false) => {
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/progress/check-in-brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          menteeId,
          agenda,
          actionItems,
          ...(finalize && canManageAsMentor ? { status: "FINALIZED", notes: notes || agenda || "1:1 check-in completed." } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not save 1:1 agenda.");
      setNotice(finalize ? "1:1 meeting note finalized." : "Shared 1:1 agenda saved.");
      if (finalize) setNotes("");
      await loadBrief();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save 1:1 agenda.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddActionItem = () => {
    const trimmed = newActionText.trim();
    if (!trimmed) return;
    setActionItems((prev) => [
      ...prev,
      {
        id: `act_${Date.now()}_${prev.length + 1}`,
        text: trimmed,
        completed: false,
        convertedTaskId: null,
      },
    ]);
    setNewActionText("");
  };

  const handleConvertToTask = async (item: MeetingActionItemDto) => {
    if (!brief?.upcomingAgendaNote?.id) return;
    setConvertingId(item.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/meeting-notes/${encodeURIComponent(brief.upcomingAgendaNote.id)}/convert-task`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actionItemId: item.id }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not convert action item.");
      setNotice(`Created task from action item: "${item.text}"`);
      await loadBrief();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversion failed.");
    } finally {
      setConvertingId(null);
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Assembling deterministic 1:1 check-in brief…</span>
        </CardContent>
      </Card>
    );
  }

  if (error && !brief) {
    return (
      <Card>
        <CardContent className="p-4 text-xs text-destructive">{error}</CardContent>
      </Card>
    );
  }

  if (!brief) return null;

  return (
    <Card>
      <CardHeader className="border-b border-border/60 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <NotebookPen className="h-4 w-4 text-primary" />
              <span>Zero-Prep 1:1 Check-In Brief</span>
            </CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Auto-assembled since {formatDate(brief.since)} through {formatDate(brief.until)}.
            </p>
          </div>
          <Badge variant="outline" className="font-mono text-[10px]">
            <CalendarCheck className="mr-1 h-3 w-3" />
            {brief.shippedAndCompleted.nonDraftReportCount} logs ·{" "}
            {brief.shippedAndCompleted.totalHoursLogged}h
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-5 text-xs">
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive">
            {error}
          </div>
        )}

        {/* Brief Summary Columns */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Shipped & Completed */}
          <div className="rounded-lg border border-border bg-secondary/15 p-3.5 space-y-2">
            <h4 className="font-semibold text-foreground flex items-center gap-1.5">
              <GitMerge className="h-3.5 w-3.5 text-emerald-500" />
              <span>Shipped &amp; Completed</span>
            </h4>
            <ul className="space-y-1.5 text-[11px] text-muted-foreground">
              <li>{brief.shippedAndCompleted.mergedPrs.length} merged PR(s)</li>
              <li>{brief.shippedAndCompleted.openedPrs.length} opened PR(s)</li>
              <li>{brief.shippedAndCompleted.completedTasks.length} completed task(s)</li>
              <li>{brief.shippedAndCompleted.approvedMilestones.length} approved milestone(s)</li>
            </ul>
            {brief.shippedAndCompleted.mergedPrs.slice(0, 3).map((pr) => (
              <div key={pr.id} className="truncate">
                {pr.url ? (
                  <a
                    href={pr.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    <span className="truncate">{pr.title}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span>{pr.title}</span>
                )}
              </div>
            ))}
          </div>

          {/* Stuck & Needs Help */}
          <div className="rounded-lg border border-border bg-secondary/15 p-3.5 space-y-2">
            <h4 className="font-semibold text-foreground flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              <span>Stuck &amp; Needs Help</span>
            </h4>
            <ul className="space-y-1.5 text-[11px] text-muted-foreground">
              <li>{brief.stuckAndNeedsHelp.activeBlockers.length} active blocker(s)</li>
              <li>{brief.stuckAndNeedsHelp.staleOpenPrs.length} stale open PR(s) &gt;5d</li>
              <li>
                {brief.stuckAndNeedsHelp.blockedOrRevisionTasks.length} blocked/revision task(s)
              </li>
              <li>
                {brief.stuckAndNeedsHelp.changesRequestedReports.length} report(s) needing revision
              </li>
            </ul>
            {brief.stuckAndNeedsHelp.activeBlockers.slice(0, 3).map((b) => (
              <div key={b.id} className="rounded bg-amber-500/10 px-2 py-1 text-foreground truncate">
                [{b.urgency}] {b.title} ({b.ageHours}h)
              </div>
            ))}
          </div>

          {/* Unacknowledged Feedback + Previous Action Items */}
          <div className="rounded-lg border border-border bg-secondary/15 p-3.5 space-y-2">
            <h4 className="font-semibold text-foreground flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-primary" />
              <span>Follow-Ups &amp; Carry-Over</span>
            </h4>
            <p className="text-[11px] text-muted-foreground">
              {brief.unacknowledgedFeedback.length} unacknowledged evaluation(s)
            </p>
            {brief.previousActionItems.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                No previous action items carried over.
              </p>
            ) : (
              <ul className="space-y-1 text-[11px]">
                {brief.previousActionItems.map((it) => (
                  <li key={it.id} className="flex items-center gap-1.5">
                    <CheckCircle2
                      className={`h-3 w-3 shrink-0 ${
                        it.completed ? "text-emerald-500" : "text-muted-foreground"
                      }`}
                    />
                    <span className={it.completed ? "line-through text-muted-foreground" : "text-foreground"}>
                      {it.text}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Shared Co-Authored Agenda & Action Items */}
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Shared 1:1 Co-Authored Agenda
            </span>
            {brief.upcomingAgendaNote?.agendaUpdatedAt && (
              <span className="font-mono text-[10px] text-muted-foreground">
                Updated {formatDateTime(brief.upcomingAgendaNote.agendaUpdatedAt)}
              </span>
            )}
          </div>

          <Textarea
            label="Topics & Questions for Next 1:1"
            value={agenda}
            onChange={(e) => setAgenda(e.target.value)}
            placeholder="List architecture questions, PRs to walk through, or blockers to debug together…"
          />

          <div className="space-y-2">
            <label className="text-xs font-medium text-foreground block">
              Action Items (check off or convert directly to a Task)
            </label>
            <div className="flex gap-2">
              <Input
                aria-label="Add 1:1 action item"
                value={newActionText}
                onChange={(e) => setNewActionText(e.target.value)}
                placeholder="e.g., Split PR #108 into unit test and refactor commits"
              />
              <Button type="button" size="sm" variant="outline" onClick={handleAddActionItem}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add
              </Button>
            </div>

            {actionItems.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {actionItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 bg-secondary/20 px-3 py-2"
                  >
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.completed}
                        onChange={() =>
                          setActionItems((prev) =>
                            prev.map((x) =>
                              x.id === item.id ? { ...x, completed: !x.completed } : x
                            )
                          )
                        }
                      />
                      <span className={item.completed ? "line-through text-muted-foreground" : "text-foreground"}>
                        {item.text}
                      </span>
                    </label>

                    {item.convertedTaskId ? (
                      <Badge variant="success" className="gap-1 text-[10px]">
                        <CheckSquare className="h-2.5 w-2.5" /> Task Linked
                      </Badge>
                    ) : canManageAsMentor && brief.upcomingAgendaNote?.id ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={convertingId === item.id}
                        onClick={() => void handleConvertToTask(item)}
                        className="h-7 text-[11px]"
                      >
                        {convertingId === item.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          "Convert to Task"
                        )}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>

          {canManageAsMentor && (
            <Textarea
              label="Meeting Outcome Notes (when finalizing 1:1)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize coaching takeaways before clicking Finalize 1:1 Note…"
            />
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void handleSaveAgenda(false)}
            >
              {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              Save Agenda
            </Button>
            {canManageAsMentor && (
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveAgenda(true)}
              >
                Finalize 1:1 Note
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

