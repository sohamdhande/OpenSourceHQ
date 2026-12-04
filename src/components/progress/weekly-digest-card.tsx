"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/date";
import type { WeeklyDigestPayload } from "@/features/progress/types";
import { Calendar, Loader2, Mail, Send } from "lucide-react";

interface DigestDeliveryRecord {
  id: string;
  roleScope: string;
  weekStartKey: string;
  weekEndKey: string;
  status: string;
  provider: string;
  subject: string;
  renderedText: string;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}

interface WeeklyDigestCardProps {
  organizationId: string;
  roleScope?: "MENTEE" | "MENTOR";
}

export function WeeklyDigestCard({ organizationId, roleScope }: WeeklyDigestCardProps) {
  const [payload, setPayload] = useState<WeeklyDigestPayload | null>(null);
  const [deliveries, setDeliveries] = useState<DigestDeliveryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const loadDigest = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ organizationId });
      if (roleScope) qs.set("roleScope", roleScope);
      const res = await fetch(`/api/progress/weekly-digest?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load weekly digest.");
      setPayload(json.payload);
      setDeliveries(json.deliveries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load weekly digest.");
    } finally {
      setLoading(false);
    }
  }, [organizationId, roleScope]);

  useEffect(() => {
    void loadDigest();
  }, [loadDigest]);

  const handleDispatch = async () => {
    setDispatching(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/progress/weekly-digest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          weekStartKey: payload?.weekStartKey,
          roleScope: payload?.roleScope,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to dispatch digest.");
      const delivery: DigestDeliveryRecord = json.delivery;
      setNotice(
        delivery.status === "SENT"
          ? `Weekly digest sent via ${delivery.provider}.`
          : delivery.status === "PREVIEWED"
          ? "Email credentials not configured — saved local preview of your weekly digest."
          : `Digest attempt recorded (${delivery.status}): ${delivery.errorMessage || "see details"}`
      );
      setShowPreview(true);
      await loadDigest();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch digest.");
    } finally {
      setDispatching(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-5 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Assembling weekly wrap-up digest…</span>
        </CardContent>
      </Card>
    );
  }

  if (error || !payload) {
    return (
      <Card>
        <CardContent className="p-4 text-xs text-destructive">
          {error || "Weekly digest unavailable."}
        </CardContent>
      </Card>
    );
  }

  const latestDelivery = deliveries[0];

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Mail className="h-4 w-4 text-primary" />
            <span>Weekly Wrap-Up Digest</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              <Calendar className="mr-1 h-3 w-3" />
              {payload.weekStartKey} → {payload.weekEndKey}
            </Badge>
          </CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Deterministic weekly summary of verified progress, review status, and next actions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {latestDelivery && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowPreview((v) => !v)}
              className="text-xs"
            >
              {showPreview ? "Hide preview" : `Preview (${latestDelivery.status})`}
            </Button>
          )}
          <Button size="sm" onClick={() => void handleDispatch()} disabled={dispatching} className="gap-1.5 text-xs">
            {dispatching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            <span>Send / Preview Digest</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-4 space-y-4 text-xs">
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <h4 className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              This Week&apos;s Highlights
            </h4>
            <ul className="space-y-1.5 list-disc pl-4 text-foreground">
              {payload.highlights.map((h, idx) => (
                <li key={idx}>{h}</li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5">
            <h4 className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Next Actions
            </h4>
            <ul className="space-y-1.5 list-disc pl-4 text-foreground">
              {payload.actionItems.map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
          </div>
        </div>

        {showPreview && latestDelivery && (
          <div className="rounded-lg border border-border bg-secondary/20 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{latestDelivery.subject}</span>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-[10px]">
                  {latestDelivery.provider}
                </Badge>
                <Badge
                  variant={latestDelivery.status === "SENT" ? "success" : "secondary"}
                  className="font-mono text-[10px]"
                >
                  {latestDelivery.status}
                </Badge>
              </div>
            </div>
            <pre className="whitespace-pre-wrap font-mono text-[11px] text-muted-foreground bg-card rounded border border-border p-2.5">
              {latestDelivery.renderedText}
            </pre>
            <p className="text-[10px] font-mono text-muted-foreground">
              Recorded: {formatDateTime(latestDelivery.createdAt)}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

