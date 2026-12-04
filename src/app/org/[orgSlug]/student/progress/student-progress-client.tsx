"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProgressTimelinePanel } from "@/components/progress/progress-timeline-panel";
import { PrLifecyclePanel } from "@/components/progress/pr-lifecycle-panel";
import { CheckInBriefPanel } from "@/components/progress/check-in-brief-panel";
import { TrajectoryCompetencyPanel } from "@/components/progress/trajectory-competency-panel";
import { WeeklyDigestCard } from "@/components/progress/weekly-digest-card";
import {
  Activity,
  Award,
  FileCheck2,
  GitPullRequest,
  Mail,
  NotebookPen,
  TrendingUp,
} from "lucide-react";

interface StudentProgressClientProps {
  organizationId: string;
  organizationName: string;
  orgSlug: string;
  menteeId: string;
  initialTab?: string;
  mode?: "student" | "self";
}

export function StudentProgressClient({
  organizationId,
  organizationName,
  orgSlug,
  menteeId,
  initialTab = "timeline",
  mode = "student",
}: StudentProgressClientProps) {
  const isSelf = mode === "self";
  const basePath = `/org/${orgSlug}/${isSelf ? "self" : "student"}`;
  const [activeTab, setActiveTab] = useState(initialTab);

  const tabs = [
    { id: "timeline", label: "Story Timeline", icon: Activity },
    { id: "prs", label: "PR Journeys & Breakthroughs", icon: GitPullRequest },
    ...(isSelf ? [] : [{ id: "checkin", label: "1:1 Check-In Brief", icon: NotebookPen }]),
    { id: "trajectory", label: "Trajectory & Skill Map", icon: TrendingUp },
    { id: "digest", label: "Weekly Digest", icon: Mail },
  ];

  return (
    <div className="space-y-6">
      <div className="page-hero">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Badge variant="cyan" className="font-mono text-[10px]">
              OPENSOURCEHQ PROGRESS ENGINE · {organizationName}
            </Badge>
            <h1 className="page-title mt-2">
              {isSelf ? "My Open-Source Progress" : "My Progress Hub"}
            </h1>
            <p className="page-description">
              {isSelf
                ? "Self-review your personal open-source logs, tasks, blockers, pull requests, and weekly trajectory."
                : "Every daily log, task, blocker, pull request, 1:1 check-in, and verified skill milestone connected in one place."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link href={`${basePath}/daily-log`}>
              <Button size="sm" variant="outline" className="text-xs">
                Submit Daily Log
              </Button>
            </Link>
            <Link href={`${basePath}/dossier`}>
              <Button size="sm" className="gap-1.5 text-xs">
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>Impact Dossier</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-1 overflow-x-auto border-b border-border pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-t-sm border-b-2 px-3 py-2 text-xs font-mono transition-colors ${
                active
                  ? "border-primary bg-secondary/40 font-bold text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-secondary/20 hover:text-foreground"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? "text-primary" : "text-muted-foreground"}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "timeline" && (
        <ProgressTimelinePanel organizationId={organizationId} menteeId={menteeId} />
      )}

      {activeTab === "prs" && (
        <PrLifecyclePanel
          organizationId={organizationId}
          menteeId={menteeId}
          canPublishBreakthroughs
        />
      )}

      {activeTab === "checkin" && (
        <CheckInBriefPanel
          organizationId={organizationId}
          menteeId={menteeId}
          canManageAsMentor={false}
        />
      )}

      {activeTab === "trajectory" && (
        <TrajectoryCompetencyPanel
          organizationId={organizationId}
          menteeId={menteeId}
          scope="mentee"
        />
      )}

      {activeTab === "digest" && (
        <div className="space-y-4">
          <WeeklyDigestCard organizationId={organizationId} roleScope="MENTEE" />
          <div className="rounded-lg border border-border bg-card p-4 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-purple-500" />
              <span>Ready to export your verified open-source contributions?</span>
            </div>
            <Link href={`${basePath}/dossier`}>
              <Button size="sm" variant="outline" className="text-xs">
                Open Impact Dossier →
              </Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

