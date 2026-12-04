"use client";

import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/date";
import type { ImpactDossier } from "@/features/progress/types";
import {
  Award,
  CheckSquare,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  GitMerge,
  GraduationCap,
  MessageSquare,
  Printer,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

interface ImpactDossierViewProps {
  dossier: ImpactDossier;
}

export function ImpactDossierView({ dossier }: ImpactDossierViewProps) {
  const isMentor = dossier.kind === "mentor" && Boolean(dossier.mentorImpact);
  const mentorImpact = dossier.mentorImpact;
  const markdownHref = `/api/progress/dossier?organizationId=${encodeURIComponent(
    dossier.organization.id
  )}&menteeId=${encodeURIComponent(dossier.mentee.id)}&format=markdown`;

  const kpis: Array<[string, number]> = isMentor && mentorImpact
    ? [
        ["PRs Merged", dossier.stats.prsMerged],
        ["PRs Opened", dossier.stats.prsOpened],
        ["Reviews Given", dossier.stats.reviewsSubmitted],
        ["Reports Reviewed", mentorImpact.reportsReviewedCount],
        ["Tasks Reviewed", mentorImpact.taskReviewsCount],
        ["Blockers Resolved", mentorImpact.blockersResolvedCount],
      ]
    : [
        ["PRs Merged", dossier.stats.prsMerged],
        ["PRs Opened", dossier.stats.prsOpened],
        ["Reviews Given", dossier.stats.reviewsSubmitted],
        ["Tasks Done", dossier.stats.completedTasks],
        ["Milestones", dossier.stats.approvedMilestones],
        ["Breakthroughs", dossier.stats.breakthroughsUnlocked],
      ];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Action Bar (hidden when printing to PDF) */}
      <div className="print:hidden flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-border bg-card p-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {isMentor ? "Mentor & Open-Source Proof-of-Work Export" : "Privacy-Enforced Proof-of-Work Export"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {isMentor
              ? "Combines your personal open-source PRs, tracked repositories, and work logs with your verified cohort mentorship impact."
              : "Includes only verified PRs, approved milestones, completed tasks, and cohort-shared highlights. Private mentor notes and private reports are excluded."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a href={markdownHref} download>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <Download className="h-3.5 w-3.5" />
              Download Markdown (.md)
            </Button>
          </a>
          <Button
            size="sm"
            onClick={() => window.print()}
            className="gap-1.5 text-xs"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save PDF
          </Button>
        </div>
      </div>

      {/* Printable Dossier Document */}
      <Card className="print:border-0 print:shadow-none">
        <CardHeader className="border-b border-border pb-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-primary">
                {dossier.organization.name} ·{" "}
                {isMentor ? "OpenSourceHQ Mentor & Open-Source Dossier" : "OpenSourceHQ Graduation Portfolio"}
              </p>
              <CardTitle className="mt-1 text-2xl font-bold">{dossier.mentee.name}</CardTitle>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {dossier.mentee.githubUsername && (
                  <a
                    href={
                      dossier.mentee.githubProfileUrl ||
                      `https://github.com/${dossier.mentee.githubUsername}`
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-primary hover:underline"
                  >
                    @{dossier.mentee.githubUsername}
                  </a>
                )}
                {!isMentor &&
                  dossier.cohorts.map((c) => (
                    <Badge key={c.id} variant="outline" className="text-[10px]">
                      {c.name} ({c.status})
                    </Badge>
                  ))}
                {isMentor &&
                  mentorImpact?.mentoredCohorts.map((c) => (
                    <Badge key={c.id} variant="outline" className="text-[10px]">
                      Mentoring {c.name} · {c.menteeCount} mentees
                    </Badge>
                  ))}
              </div>
            </div>

            <div className="text-left sm:text-right font-mono text-[11px] text-muted-foreground">
              <div>Generated: {formatDate(dossier.generatedAt)}</div>
              <div>Verified non-fixture telemetry</div>
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            {kpis.map(([label, val]) => (
              <div key={String(label)} className="rounded border border-border bg-secondary/25 p-2.5">
                <span className="block font-mono text-[10px] uppercase text-muted-foreground">
                  {label}
                </span>
                <span className="mt-0.5 block font-mono text-lg font-bold tabular-nums">
                  {val}
                </span>
              </div>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-6 text-xs">
          {isMentor && mentorImpact && (
            <>
              {/* Mentorship Impact */}
              <section className="space-y-2.5">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <GraduationCap className="h-4 w-4 text-primary" />
                  Mentorship &amp; Cohort Impact
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    ["Cohorts Mentored", mentorImpact.cohortsMentoredCount],
                    ["Mentees Guided", mentorImpact.menteesGuidedCount],
                    ["Milestones Approved", mentorImpact.milestonesApprovedCount],
                    ["Feedback Given", mentorImpact.feedbackGivenCount],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="rounded border border-border/70 bg-secondary/20 px-3 py-2">
                      <span className="block font-mono text-[10px] uppercase text-muted-foreground">
                        {label}
                      </span>
                      <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-foreground">
                        {val}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Tracked Open-Source Repositories */}
              <section className="space-y-2.5">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <FolderGit2 className="h-4 w-4 text-emerald-500" />
                  Tracked Open-Source Repositories ({mentorImpact.personalRepositories.length})
                </h2>
                {mentorImpact.personalRepositories.length === 0 ? (
                  <p className="text-muted-foreground">No personal repositories tracked yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {mentorImpact.personalRepositories.map((repo) => (
                      <a
                        key={repo.fullName}
                        href={repo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded border border-border/70 px-2.5 py-1.5 font-mono text-[11px] text-foreground hover:border-primary/50 hover:text-primary"
                      >
                        <span>{repo.fullName}</span>
                        {repo.isPrimary && (
                          <Badge variant="secondary" className="text-[9px]">
                            Primary
                          </Badge>
                        )}
                        <ExternalLink className="h-3 w-3 text-muted-foreground" />
                      </a>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {/* Verified PRs */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <GitMerge className="h-4 w-4 text-emerald-500" />
              Verified Pull Requests ({dossier.verifiedPrs.length})
            </h2>
            {dossier.verifiedPrs.length === 0 ? (
              <p className="text-muted-foreground">No verified pull requests recorded.</p>
            ) : (
              <div className="space-y-1.5">
                {dossier.verifiedPrs.map((pr, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge
                        variant={pr.state === "MERGED" ? "success" : "secondary"}
                        className="font-mono text-[10px]"
                      >
                        {pr.state}
                      </Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {pr.repositoryFullName}
                      </span>
                      <span className="font-medium text-foreground truncate">{pr.title}</span>
                    </div>
                    {pr.url && (
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        GitHub <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Completed Tasks */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <CheckSquare className="h-4 w-4 text-primary" />
              {isMentor
                ? `Completed Personal Open-Source Tasks (${dossier.completedTasks.length})`
                : `Completed Mentorship Tasks (${dossier.completedTasks.length})`}
            </h2>
            {dossier.completedTasks.length === 0 ? (
              <p className="text-muted-foreground">No completed tasks recorded.</p>
            ) : (
              <div className="space-y-1.5">
                {dossier.completedTasks.map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 rounded border border-border/70 px-3 py-2"
                  >
                    <div>
                      <Badge variant="outline" className="mr-2 font-mono text-[10px]">
                        {t.category}
                      </Badge>
                      <span className="font-medium text-foreground">{t.title}</span>
                    </div>
                    {t.evidenceUrl && (
                      <a
                        href={t.evidenceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        Evidence <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Approved Milestones (Mentee only) */}
          {!isMentor && (
            <section className="space-y-2.5">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Award className="h-4 w-4 text-purple-500" />
                Approved Learning Milestones ({dossier.approvedMilestones.length})
              </h2>
              {dossier.approvedMilestones.length === 0 ? (
                <p className="text-muted-foreground">No approved milestones recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {dossier.approvedMilestones.map((m, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 rounded border border-border/70 px-3 py-2"
                    >
                      <div>
                        <Badge variant="secondary" className="mr-2 font-mono text-[10px]">
                          {m.skillCategory}
                        </Badge>
                        <span className="font-medium text-foreground">{m.title}</span>
                      </div>
                      {m.evidenceUrl && (
                        <a
                          href={m.evidenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          Evidence <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Breakthroughs */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-amber-500" />
              Open-Source Breakthroughs ({dossier.breakthroughs.length})
            </h2>
            {dossier.breakthroughs.length === 0 ? (
              <p className="text-muted-foreground">No breakthroughs recorded.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {dossier.breakthroughs.map((b, idx) => (
                  <div key={idx} className="rounded border border-border/70 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{b.title}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {b.achievedAt}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{b.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Cohort-Shared Reports / Personal Work Logs */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <FileText className="h-4 w-4 text-primary" />
              {isMentor
                ? `Personal Open-Source Work Logs (${dossier.cohortReportHighlights.length})`
                : `Cohort-Shared Progress Highlights (${dossier.cohortReportHighlights.length})`}
            </h2>
            {dossier.cohortReportHighlights.length === 0 ? (
              <p className="text-muted-foreground">
                {isMentor ? "No personal open-source work logs published." : "No cohort-shared daily logs published."}
              </p>
            ) : (
              <div className="space-y-2">
                {dossier.cohortReportHighlights.slice(0, 10).map((r, idx) => (
                  <div key={idx} className="rounded border border-border/70 p-3 space-y-1">
                    <span className="font-mono text-[11px] font-semibold text-foreground">
                      {r.reportDate}
                    </span>
                    <p className="text-foreground whitespace-pre-line">{r.workDone}</p>
                    {r.learning && (
                      <p className="text-muted-foreground">
                        <strong>Learned:</strong> {r.learning}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Mentor Feedback Highlights (Mentee only) */}
          {!isMentor && (
            <section className="space-y-2.5">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <MessageSquare className="h-4 w-4 text-primary" />
                Mentor Endorsements &amp; Feedback ({dossier.feedbackHighlights.length})
              </h2>
              {dossier.feedbackHighlights.length === 0 ? (
                <p className="text-muted-foreground">No published mentor feedback highlights.</p>
              ) : (
                <div className="space-y-2">
                  {dossier.feedbackHighlights.map((f, idx) => (
                    <div key={idx} className="rounded border border-border/70 p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">
                          {f.authorName} · {f.category}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {f.createdAt}
                        </span>
                      </div>
                      <p className="text-foreground">{f.content}</p>
                      {f.technicalStrengths && (
                        <p className="text-muted-foreground">
                          <strong>Technical strengths:</strong> {f.technicalStrengths}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

