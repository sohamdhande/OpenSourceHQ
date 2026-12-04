export type ProgressEventType =
  | "TASK_ASSIGNED"
  | "TASK_STARTED"
  | "TASK_SUBMITTED"
  | "TASK_REVIEWED"
  | "BLOCKER_RAISED"
  | "BLOCKER_RESPONDED"
  | "BLOCKER_RESOLVED"
  | "DAILY_REPORT_SUBMITTED"
  | "REPORT_REVIEWED"
  | "GITHUB_COMMIT"
  | "GITHUB_PR_OPENED"
  | "GITHUB_PR_MERGED"
  | "GITHUB_PR_CLOSED"
  | "GITHUB_REVIEW_SUBMITTED"
  | "GITHUB_ISSUE"
  | "MILESTONE_SUBMITTED"
  | "MILESTONE_APPROVED"
  | "MILESTONE_CHANGES_REQUESTED"
  | "FEEDBACK_PUBLISHED";

export interface ProgressEventEntityRefs {
  repositoryId?: string | null;
  taskId?: string | null;
  taskAssignmentId?: string | null;
  blockerId?: string | null;
  milestoneId?: string | null;
  menteeMilestoneId?: string | null;
  reportId?: string | null;
  githubActivityId?: string | null;
  feedbackId?: string | null;
  prNumber?: number | null;
}

export interface ProgressEvent {
  id: string;
  type: ProgressEventType;
  occurredAt: string;
  title: string;
  summary: string | null;
  statusBadge: string | null;
  url: string | null;
  actorName: string | null;
  entityRefs: ProgressEventEntityRefs;
}

export interface ProgressTimelineGroup {
  key: string;
  kind: "task" | "pr" | "milestone" | "day" | "week";
  title: string;
  subtitle: string | null;
  status: string | null;
  latestEventAt: string;
  startedAt: string;
  events: ProgressEvent[];
}

export interface ProgressTimelineResponse {
  menteeId: string;
  organizationId: string;
  mode: "story" | "day" | "week";
  groups: ProgressTimelineGroup[];
  totalEvents: number;
  hasMore: boolean;
  nextCursor: string | null;
  filters: {
    repositories: Array<{ id: string; fullName: string }>;
    tasks: Array<{ id: string; title: string }>;
    blockers: Array<{ id: string; title: string }>;
    milestones: Array<{ id: string; title: string }>;
  };
}

export interface EvidencePickerChip {
  kind: "github" | "task" | "blocker";
  id: string;
  label: string;
  summaryLine: string;
  url: string;
  linkType: string;
  repositoryId: string | null;
  taskId: string | null;
  blockerId: string | null;
  milestoneId: string | null;
  githubActivityId: string | null;
  timestamp: string;
}

export interface DailyLogEvidencePickerResponse {
  date: string;
  githubActivities: EvidencePickerChip[];
  tasksUpdated: EvidencePickerChip[];
  resolvedBlockers: EvidencePickerChip[];
}

export interface VerifyContextResponse {
  menteeId: string;
  date: string;
  dayActivities: Array<{
    id: string;
    activityType: string;
    title: string;
    url: string | null;
    occurredAt: string;
    repositoryFullName: string | null;
  }>;
  weekActivities: Array<{
    id: string;
    activityType: string;
    title: string;
    url: string | null;
    occurredAt: string;
    repositoryFullName: string | null;
  }>;
  openBlockers: Array<{
    id: string;
    title: string;
    urgency: string;
    status: string;
    createdAt: string;
    ageHours: number;
  }>;
  taskChanges: Array<{
    assignmentId: string;
    taskId: string;
    title: string;
    status: string;
    externalIssueUrl: string | null;
    prLiveStatus: "OPEN" | "MERGED" | "CLOSED" | null;
    latestSubmission: {
      id: string;
      notes: string;
      evidenceUrl: string | null;
      submittedAt: string;
    } | null;
  }>;
}

export type PrLifecycleState = "OPENED" | "UNDER_REVIEW" | "MERGED" | "CLOSED";

export interface PrJourneyCard {
  key: string;
  repositoryId: string | null;
  repositoryFullName: string;
  prNumber: number;
  title: string;
  url: string | null;
  state: PrLifecycleState;
  openedAt: string;
  lastEventAt: string;
  closedOrMergedAt: string | null;
  ageDays: number;
  isStale: boolean;
  reviewInteractionsCount: number;
  events: Array<{
    id: string;
    activityType: string;
    title: string;
    occurredAt: string;
    url: string | null;
  }>;
  linkedTasks: Array<{
    taskId: string;
    assignmentId: string;
    title: string;
    status: string;
  }>;
  linkedMilestones: Array<{
    milestoneId: string;
    title: string;
    status: string;
  }>;
}

export interface ContributionMix {
  codeAuthoredCount: number;
  communityCollaborationCount: number;
  rawCommitsCount: number;
  totalCount: number;
  codeAuthoredPct: number;
  collaborationPct: number;
  rawCommitsPct: number;
}

export interface PrLifecycleResponse {
  menteeId: string;
  organizationId: string;
  journeys: PrJourneyCard[];
  mix: ContributionMix;
  summary: {
    open: number;
    underReview: number;
    merged: number;
    closed: number;
    staleOver5d: number;
  };
}

export type HealthFlagCode =
  | "SILENT_4D"
  | "STALE_PR"
  | "BLOCKER_WAITING_24H"
  | "REVISION_LOOP"
  | "SHIPPING_STEADILY";

export interface HealthFlag {
  code: HealthFlagCode;
  label: string;
  severity: "critical" | "warning" | "positive";
  reason: string;
  targetTab: string;
  filterKey: string;
}

export interface MenteePulseRow {
  menteeId: string;
  name: string;
  imageUrl: string | null;
  cohortId: string;
  cohortName: string;
  githubUsername: string | null;
  reportRhythm: {
    days: Array<{ dateKey: string; submitted: boolean; status: string | null }>;
    submittedCount7d: number;
  };
  prPipeline: {
    open: number;
    merged: number;
    staleOver5d: number;
  };
  taskVelocity: {
    completed: number;
    assigned: number;
    overdue: number;
  };
  learningProgress: {
    approved: number;
    total: number;
  };
  blockerLoad: {
    activeCount: number;
    unansweredCount: number;
    oldestUnansweredHours: number | null;
  };
  lastActiveTouchpoint: string | null;
  healthFlags: HealthFlag[];
}

export interface MentorSlaSummary {
  pendingReportsCount: number;
  oldestPendingReportHours: number | null;
  oldestPendingReport: {
    id: string;
    menteeId: string;
    menteeName: string;
    reportDate: string;
  } | null;
  taskSubmissionsWaitingCount: number;
  oldestTaskSubmissionWaitHours: number | null;
  medianBlockerFirstResponseHours: number | null;
}

export interface CohortPulseResponse {
  organizationId: string;
  cohorts: Array<{ id: string; name: string }>;
  rows: MenteePulseRow[];
  sla: MentorSlaSummary;
  flagCounts: Record<HealthFlagCode, number>;
}

export interface BreakthroughDto {
  id: string;
  type: string;
  title: string;
  summary: string;
  evidenceUrl: string | null;
  achievedAt: string;
  publishedToCohort: boolean;
  publishedAt: string | null;
  cohortId: string | null;
  cohortName: string | null;
  mentee: {
    id: string;
    name: string;
    imageUrl: string | null;
  };
}

export interface MeetingActionItemDto {
  id: string;
  text: string;
  completed: boolean;
  convertedTaskId: string | null;
}

export interface CheckInBriefResponse {
  menteeId: string;
  organizationId: string;
  since: string;
  until: string;
  shippedAndCompleted: {
    completedTasks: Array<{ assignmentId: string; taskId: string; title: string; completedAt: string }>;
    mergedPrs: Array<{ id: string; title: string; url: string | null; occurredAt: string }>;
    openedPrs: Array<{ id: string; title: string; url: string | null; occurredAt: string }>;
    approvedMilestones: Array<{ milestoneId: string; title: string; reviewedAt: string }>;
    nonDraftReportCount: number;
    totalHoursLogged: number;
  };
  stuckAndNeedsHelp: {
    activeBlockers: Array<{ id: string; title: string; urgency: string; status: string; ageHours: number }>;
    blockedOrRevisionTasks: Array<{ assignmentId: string; taskId: string; title: string; status: string }>;
    changesRequestedReports: Array<{ id: string; reportDate: string }>;
    staleOpenPrs: Array<{ key: string; title: string; url: string | null; ageDays: number }>;
  };
  unacknowledgedFeedback: Array<{
    id: string;
    category: string;
    content: string;
    technicalStrengths: string | null;
    areasForImprovement: string | null;
    recommendations: string | null;
    createdAt: string;
    authorName: string;
  }>;
  previousActionItems: MeetingActionItemDto[];
  upcomingAgendaNote: {
    id: string;
    meetingDate: string;
    agenda: string | null;
    actionItemsJson: MeetingActionItemDto[];
    nextMeetingAt: string | null;
    agendaUpdatedAt: string | null;
    mentor: { id: string; name: string };
  } | null;
}

export interface TrajectoryWeekPoint {
  weekIndex: number;
  weekLabel: string;
  weekStartKey: string;
  weekEndKey: string;
  logsSubmitted: number;
  tasksClosed: number;
  prsOpened: number;
  prsMerged: number;
  blockersResolved: number;
  milestonesApproved: number;
  totalOutput: number;
}

export interface CohortMedianWeekPoint {
  weekIndex: number;
  weekStartKey: string;
  medianLogs: number;
  medianTasksClosed: number;
  medianPrsMerged: number;
  medianMilestonesApproved: number;
  medianTotalOutput: number;
  p25TotalOutput: number;
  p75TotalOutput: number;
}

export interface TrajectoryResponse {
  organizationId: string;
  scope: "mentee" | "cohort";
  cohortId: string | null;
  cohortName: string | null;
  weeks: TrajectoryWeekPoint[];
  medianBand: CohortMedianWeekPoint[] | null;
  activePeerCount: number;
}

export interface SkillCompetencyGroup {
  category: string;
  approvedCount: number;
  totalCount: number;
  masteryPct: number;
  milestones: Array<{
    milestoneId: string;
    title: string;
    skillName: string | null;
    learningPathTitle: string;
    status: string;
    evidenceUrl: string | null;
    reviewedAt: string | null;
    linkedEvidence: Array<{
      url: string;
      label: string;
      reportDate: string;
    }>;
  }>;
}

export interface CompetencyMapResponse {
  menteeId: string;
  organizationId: string;
  groups: SkillCompetencyGroup[];
  overallMasteryPct: number;
  feedbackDimensions: {
    codeQuality: string | null;
    communication: string | null;
    collaboration: string | null;
    problemSolving: string | null;
    consistency: string | null;
    recentHighlights: Array<{
      id: string;
      category: string;
      content: string;
      technicalStrengths: string | null;
      areasForImprovement: string | null;
      recommendations: string | null;
      createdAt: string;
      authorName: string;
      visibility: string;
    }>;
  };
}

export interface MentorDossierImpact {
  cohortsMentoredCount: number;
  menteesGuidedCount: number;
  reportsReviewedCount: number;
  taskReviewsCount: number;
  milestonesApprovedCount: number;
  blockersResolvedCount: number;
  feedbackGivenCount: number;
  personalRepositories: Array<{
    fullName: string;
    url: string;
    isPrimary: boolean;
  }>;
  mentoredCohorts: Array<{
    id: string;
    name: string;
    status: string;
    menteeCount: number;
  }>;
}

export interface ImpactDossier {
  kind?: "mentee" | "mentor";
  generatedAt: string;
  organization: { id: string; name: string; slug: string };
  mentee: {
    id: string;
    name: string;
    imageUrl: string | null;
    githubUsername: string | null;
    githubProfileUrl: string | null;
  };
  cohorts: Array<{
    id: string;
    name: string;
    status: string;
    startDate: string;
    endDate: string;
  }>;
  stats: {
    prsOpened: number;
    prsMerged: number;
    reviewsSubmitted: number;
    completedTasks: number;
    approvedMilestones: number;
    cohortSharedReports: number;
    breakthroughsUnlocked: number;
  };
  verifiedPrs: Array<{
    title: string;
    url: string | null;
    repositoryFullName: string | null;
    state: string;
    occurredAt: string;
  }>;
  completedTasks: Array<{
    title: string;
    category: string;
    completedAt: string | null;
    evidenceUrl: string | null;
  }>;
  approvedMilestones: Array<{
    title: string;
    skillCategory: string;
    reviewedAt: string | null;
    evidenceUrl: string | null;
  }>;
  cohortReportHighlights: Array<{
    reportDate: string;
    workDone: string;
    learning: string;
    links: Array<{ label: string; url: string }>;
  }>;
  breakthroughs: Array<{
    type: string;
    title: string;
    summary: string;
    achievedAt: string;
    evidenceUrl: string | null;
  }>;
  feedbackHighlights: Array<{
    category: string;
    content: string;
    technicalStrengths: string | null;
    createdAt: string;
    authorName: string;
  }>;
  mentorImpact?: MentorDossierImpact;
}

export interface WeeklyDigestPayload {
  roleScope: "MENTEE" | "MENTOR";
  weekStartKey: string;
  weekEndKey: string;
  organizationName: string;
  recipientName: string;
  metrics: Record<string, number | string | null>;
  highlights: string[];
  actionItems: string[];
}
