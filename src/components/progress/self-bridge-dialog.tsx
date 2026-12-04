"use client";

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Loader2, Share2, X } from "lucide-react";

interface SelfBridgeDialogProps {
  organizationId: string;
  sourceType: "SELF_REPORT" | "SELF_TASK" | "SELF_GITHUB_ACTIVITY";
  sourceId: string;
  sourceTitle: string;
  defaultDate?: string;
}

export function SelfBridgeButton({
  organizationId,
  sourceType,
  sourceId,
  sourceTitle,
  defaultDate,
}: SelfBridgeDialogProps) {
  const [open, setOpen] = useState(false);
  const [cohorts, setCohorts] = useState<Array<{ id: string; name: string }>>([]);
  const [cohortId, setCohortId] = useState("");
  const [targetMode, setTargetMode] = useState<"COHORT_FEED" | "DAILY_LOG">("COHORT_FEED");
  const [targetDate, setTargetDate] = useState(
    defaultDate || new Date().toISOString().slice(0, 10)
  );
  const [loadingCohorts, setLoadingCohorts] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; type: "success" | "error" } | null>(
    null
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      setLoadingCohorts(true);
      try {
        const res = await fetch(
          `/api/progress/self-bridge?organizationId=${encodeURIComponent(organizationId)}`,
          { cache: "no-store" }
        );
        const json = await res.json();
        if (!cancelled && res.ok) {
          const list = (json.cohorts || []) as Array<{ id: string; name: string }>;
          setCohorts(list);
          if (list[0] && !cohortId) setCohortId(list[0].id);
        }
      } finally {
        if (!cancelled) setLoadingCohorts(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, organizationId, cohortId]);

  const handleBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/progress/self-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          sourceType,
          sourceId,
          targetMode,
          cohortId: cohortId || undefined,
          ...(targetMode === "DAILY_LOG" ? { targetDate } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to share to cohort.");
      setStatusMsg({
        text:
          targetMode === "COHORT_FEED"
            ? "Shared to the selected cohort community feed."
            : "Attached to your cohort daily log.",
        type: "success",
      });
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : "Could not bridge personal work.",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setStatusMsg(null);
          setOpen(true);
        }}
        className="h-7 gap-1.5 border-white/15 bg-white/[0.05] text-[11px] text-zinc-100 hover:bg-white/10"
      >
        <Share2 className="h-3 w-3 text-emerald-400" />
        <span>Share to Cohort</span>
      </Button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share personal work to cohort"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-zinc-950 p-5 text-zinc-100 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <Badge variant="outline" className="border-emerald-400/30 text-emerald-300 text-[10px]">
                  Opt-In /self → Cohort Bridge
                </Badge>
                <h3 className="mt-1.5 text-sm font-semibold text-white line-clamp-1">
                  {sourceTitle}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close bridge dialog"
                onClick={() => setOpen(false)}
                className="rounded p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingCohorts ? (
              <div className="flex items-center gap-2 py-6 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading active cohorts…
              </div>
            ) : cohorts.length === 0 ? (
              <p className="text-xs text-zinc-400">
                No active cohorts available for your account in this organization.
              </p>
            ) : (
              <form onSubmit={handleBridge} className="space-y-3 text-xs">
                <div className="space-y-1">
                  <label className="text-zinc-300 font-medium block">Target Cohort</label>
                  <select
                    value={cohortId}
                    onChange={(e) => setCohortId(e.target.value)}
                    className="h-9 w-full rounded-md border border-white/15 bg-zinc-900 px-2.5 text-zinc-100"
                  >
                    {cohorts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-zinc-300 font-medium block">Share Destination</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setTargetMode("COHORT_FEED")}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        targetMode === "COHORT_FEED"
                          ? "border-emerald-400 bg-emerald-500/15 text-white"
                          : "border-white/10 bg-white/[0.03] text-zinc-400"
                      }`}
                    >
                      <div className="font-semibold">Cohort Feed</div>
                      <div className="text-[10px] opacity-80">Publish discussion post</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTargetMode("DAILY_LOG")}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        targetMode === "DAILY_LOG"
                          ? "border-emerald-400 bg-emerald-500/15 text-white"
                          : "border-white/10 bg-white/[0.03] text-zinc-400"
                      }`}
                    >
                      <div className="font-semibold">Daily Log</div>
                      <div className="text-[10px] opacity-80">Attach to draft report</div>
                    </button>
                  </div>
                </div>

                {targetMode === "DAILY_LOG" && (
                  <Input
                    label="Target Cohort Report Date"
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                  />
                )}

                {statusMsg && (
                  <div
                    role={statusMsg.type === "error" ? "alert" : "status"}
                    className={`rounded-md border px-3 py-2 ${
                      statusMsg.type === "success"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    }`}
                  >
                    {statusMsg.text}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpen(false)}
                    className="text-zinc-300"
                  >
                    Close
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={submitting}
                    className="bg-emerald-500 text-zinc-950 font-semibold hover:bg-emerald-400"
                  >
                    {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    Confirm Share
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}

