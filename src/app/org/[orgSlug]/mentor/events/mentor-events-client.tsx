"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Calendar, CheckCircle2, ClipboardCheck, Link2, Plus, UserCheck, Video, X } from "lucide-react";
import { APP_TIMEZONE, APP_TIMEZONE_LABEL, formatDateTimeInTimeZone, localDateTimeToUtcISOString } from "@/lib/timezone";

export interface MentorEventItem {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  meetingUrl: string | null;
  location: string | null;
  cohort: { id: string; name: string } | null;
  attendances: Array<{
    id: string;
    status: string;
    note: string | null;
    user: { id: string; name: string; imageUrl: string | null };
  }>;
}

interface Props {
  orgId: string;
  organizationTimezone: string;
  events: MentorEventItem[];
  cohorts: Array<{ id: string; name: string }>;
  mentees: Array<{ id: string; name: string; email: string; cohortIds: string[] }>;
}

export function MentorEventsClient({
  orgId,
  organizationTimezone,
  events: initialEvents,
  cohorts,
  mentees,
}: Props) {
  const router = useRouter();
  const [events, setEvents] = useState<MentorEventItem[]>(initialEvents);

  // Unified schedule modal ("cohort" | "oneOnOne")
  const [modalMode, setModalMode] = useState<"cohort" | "oneOnOne" | null>(null);
  const [evTitle, setEvTitle] = useState("");
  const [evDesc, setEvDesc] = useState("");
  const [evCohortId, setEvCohortId] = useState(cohorts[0]?.id || "");
  const [evMenteeId, setEvMenteeId] = useState(mentees[0]?.id || "");
  const [evStart, setEvStart] = useState("");
  const [evEnd, setEvEnd] = useState("");
  const [evLocation, setEvLocation] = useState("");
  const [evMeetingUrl, setEvMeetingUrl] = useState("");
  const [evDeliveryMode, setEvDeliveryMode] = useState<"online" | "offline">("online");
  const [evSubmitting, setEvSubmitting] = useState(false);
  const [evError, setEvError] = useState<string | null>(null);

  // Attendance modal
  const [attendanceEvent, setAttendanceEvent] = useState<MentorEventItem | null>(null);
  const [attSavingId, setAttSavingId] = useState<string | null>(null);
  const [attError, setAttError] = useState<string | null>(null);

  // Edit Meeting Link modal
  const [editingLinkEvent, setEditingLinkEvent] = useState<MentorEventItem | null>(null);
  const [editLinkUrl, setEditLinkUrl] = useState("");
  const [editLinkSaving, setEditLinkSaving] = useState(false);
  const [editLinkError, setEditLinkError] = useState<string | null>(null);

  const openScheduleModal = (mode: "cohort" | "oneOnOne") => {
    setEvError(null);
    setEvTitle(mode === "oneOnOne" ? "1:1 Mentorship Check-in" : "");
    setEvDesc("");
    setEvStart("");
    setEvEnd("");
    setEvLocation("");
    setEvMeetingUrl("");
    setEvDeliveryMode("online");
    setModalMode(mode);
  };

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const isOneOnOne = modalMode === "oneOnOne";
    const mentee = isOneOnOne ? mentees.find((m) => m.id === evMenteeId) : null;
    if (isOneOnOne && !mentee) {
      setEvError("Select an assigned mentee.");
      return;
    }

    setEvSubmitting(true);
    setEvError(null);
    try {
      const effectiveCohortId = isOneOnOne ? mentee!.cohortIds[0] || cohorts[0]?.id : evCohortId;
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          cohortId: effectiveCohortId || undefined,
          targetMenteeId: isOneOnOne ? mentee!.id : undefined,
          title: isOneOnOne ? `${evTitle.trim()} — ${mentee!.name}` : evTitle.trim(),
          description: evDesc.trim() || undefined,
          startsAt: localDateTimeToUtcISOString(evStart, APP_TIMEZONE),
          endsAt: localDateTimeToUtcISOString(evEnd, APP_TIMEZONE),
          timezone: APP_TIMEZONE,
          location: evDeliveryMode === "offline" ? evLocation.trim() || undefined : undefined,
          meetingUrl: evDeliveryMode === "online" ? evMeetingUrl.trim() || undefined : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to schedule event");

      setEvents((prev) => [{ ...data.event, attendances: [] }, ...prev]);
      setModalMode(null);
      router.refresh();
    } catch (err: unknown) {
      setEvError(err instanceof Error ? err.message : "Failed to schedule event");
    } finally {
      setEvSubmitting(false);
    }
  };

  const handleMarkAttendance = async (
    eventId: string,
    userId: string,
    status: "PRESENT" | "ABSENT" | "EXCUSED"
  ) => {
    setAttSavingId(userId);
    setAttError(null);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to record attendance");

      const mentee = mentees.find((m) => m.id === userId);
      const updateEvent = (ev: MentorEventItem): MentorEventItem =>
        ev.id !== eventId
          ? ev
          : {
              ...ev,
              attendances: [
                ...ev.attendances.filter((a) => a.user.id !== userId),
                {
                  id: data.attendance.id,
                  status,
                  note: data.attendance.note || null,
                  user: { id: userId, name: mentee?.name || "Mentee", imageUrl: null },
                },
              ],
            };

      setEvents((prev) => prev.map(updateEvent));
      setAttendanceEvent((prev) => (prev ? updateEvent(prev) : null));
      router.refresh();
    } catch (err: unknown) {
      setAttError(err instanceof Error ? err.message : "Failed to record attendance");
    } finally {
      setAttSavingId(null);
    }
  };

  const handleSaveMeetingLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLinkEvent) return;
    setEditLinkSaving(true);
    setEditLinkError(null);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(editingLinkEvent.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingUrl: editLinkUrl.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to update meeting link");

      setEvents((prev) =>
        prev.map((ev) =>
          ev.id === editingLinkEvent.id ? { ...ev, meetingUrl: data.event.meetingUrl } : ev
        )
      );
      setEditingLinkEvent(null);
      router.refresh();
    } catch (err: unknown) {
      setEditLinkError(err instanceof Error ? err.message : "Failed to update meeting link");
    } finally {
      setEditLinkSaving(false);
    }
  };

  const eligibleAttendanceMentees = attendanceEvent
    ? attendanceEvent.cohort
      ? mentees.filter((m) => m.cohortIds.includes(attendanceEvent.cohort!.id))
      : mentees
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Cohort Events &amp; Sync Management</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Schedule cohort syncs or 1:1s with assigned mentees, provide meeting links, notify via email, and record attendance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => openScheduleModal("oneOnOne")} disabled={mentees.length === 0} className="gap-1.5">
            <UserCheck className="w-4 h-4" />
            Schedule 1:1
          </Button>
          <Button size="sm" onClick={() => openScheduleModal("cohort")} disabled={cohorts.length === 0} className="gap-1.5">
            <Plus className="w-4 h-4" />
            Schedule Cohort Event
          </Button>
        </div>
      </div>

      {events.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-xs text-muted-foreground">
            No events scheduled yet. Use the buttons above to schedule a cohort sync or a 1:1 with an assigned mentee.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {events.map((ev) => (
            <Card key={ev.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-sm text-foreground">{ev.title}</span>
                    <span className="text-xs text-muted-foreground ml-2">({ev.cohort?.name || "All Cohorts"})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{formatDateTimeInTimeZone(ev.startsAt, APP_TIMEZONE)}</Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      onClick={() => {
                        setEditLinkUrl(ev.meetingUrl || "");
                        setEditLinkError(null);
                        setEditingLinkEvent(ev);
                      }}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {ev.meetingUrl ? "Edit Link" : "Add Meeting Link"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 text-xs gap-1"
                      onClick={() => {
                        setAttError(null);
                        setAttendanceEvent(ev);
                      }}
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Take Attendance
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {ev.description && <p className="text-muted-foreground">{ev.description}</p>}
                <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    {formatDateTimeInTimeZone(ev.startsAt, APP_TIMEZONE)} &mdash; {formatDateTimeInTimeZone(ev.endsAt, APP_TIMEZONE)}
                  </span>
                  {ev.location && <span>Location: {ev.location}</span>}
                  {ev.meetingUrl && (
                    <a href={ev.meetingUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-1 font-medium">
                      <Video className="w-3.5 h-3.5" />
                      Join Meeting
                    </a>
                  )}
                </div>

                <div>
                  <span className="font-semibold text-foreground uppercase text-[10px] block mb-1">
                    Recorded Attendance ({ev.attendances.length})
                  </span>
                  {ev.attendances.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No attendance recorded yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {ev.attendances.map((att) => (
                        <span key={att.id} className="px-2 py-0.5 bg-muted rounded border border-border text-[11px] flex items-center gap-1.5">
                          <span>{att.user.name}</span>
                          <Badge variant={att.status === "PRESENT" ? "success" : "outline"} className="text-[9px] py-0">
                            {att.status}
                          </Badge>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Unified Schedule Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg shadow-xl">
            <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold">
                {modalMode === "oneOnOne" ? "Schedule 1:1 with Assigned Mentee" : "Schedule Cohort Event / Sync"}
              </CardTitle>
              <button type="button" onClick={() => setModalMode(null)}>
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </CardHeader>
            <CardContent className="p-4">
              <form onSubmit={handleScheduleSubmit} className="space-y-3 text-xs">
                <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Times are entered and displayed in <strong className="text-foreground">{APP_TIMEZONE_LABEL}</strong>.</p>
                {evError && <p className="text-destructive bg-destructive/10 p-2 rounded">{evError}</p>}
                {modalMode === "oneOnOne" ? (
                  <div>
                    <label className="font-medium block mb-1">Assigned Mentee</label>
                    <select
                      className="w-full bg-background border border-input rounded px-3 py-2 text-xs"
                      value={evMenteeId}
                      onChange={(e) => setEvMenteeId(e.target.value)}
                      required
                    >
                      {mentees.map((m) => (
                        <option key={m.id} value={m.id}>{m.name} ({m.email})</option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="font-medium block mb-1">Assigned Cohort</label>
                    <select
                      className="w-full bg-background border border-input rounded px-3 py-2 text-xs"
                      value={evCohortId}
                      onChange={(e) => setEvCohortId(e.target.value)}
                      required
                    >
                      {cohorts.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <Input
                  label={modalMode === "oneOnOne" ? "1:1 Title / Topic" : "Event Title"}
                  placeholder={modalMode === "oneOnOne" ? "1:1 Mentorship Check-in" : "e.g., Weekly Engineering Sync"}
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  required
                />
                <div className="grid grid-cols-2 gap-3">
                  <Input type="datetime-local" label="Starts At" value={evStart} onChange={(e) => setEvStart(e.target.value)} required />
                  <Input type="datetime-local" label="Ends At" value={evEnd} onChange={(e) => setEvEnd(e.target.value)} required />
                </div>
                <div>
                  <label className="font-medium block mb-1">Mode</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEvDeliveryMode("online")}
                      className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors ${
                        evDeliveryMode === "online"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Online
                    </button>
                    <button
                      type="button"
                      onClick={() => setEvDeliveryMode("offline")}
                      className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors ${
                        evDeliveryMode === "offline"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Offline
                    </button>
                  </div>
                </div>
                {evDeliveryMode === "online" ? (
                  <Input
                    type="url"
                    label="Meeting Link"
                    placeholder="https://meet.google.com/..."
                    value={evMeetingUrl}
                    onChange={(e) => setEvMeetingUrl(e.target.value)}
                    required
                  />
                ) : (
                  <Input
                    label="Venue"
                    placeholder="e.g., Lab 204 / Seminar Hall"
                    value={evLocation}
                    onChange={(e) => setEvLocation(e.target.value)}
                    required
                  />
                )}
                <Textarea label="Agenda / Description (Optional)" value={evDesc} onChange={(e) => setEvDesc(e.target.value)} rows={2} />
                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setModalMode(null)}>Cancel</Button>
                  <Button type="submit" size="sm" loading={evSubmitting}>
                    {modalMode === "oneOnOne" ? "Schedule 1:1 & Email Mentee" : "Schedule & Notify Mentees"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Take Attendance Modal */}
      {attendanceEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg shadow-xl">
            <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold">Take Attendance — {attendanceEvent.title}</CardTitle>
              <button type="button" onClick={() => setAttendanceEvent(null)}>
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </CardHeader>
            <CardContent className="p-4 space-y-3 text-xs">
              {attError && <p className="text-destructive bg-destructive/10 p-2 rounded">{attError}</p>}
              {eligibleAttendanceMentees.length === 0 ? (
                <p className="text-muted-foreground">No active mentees found for this event.</p>
              ) : (
                <div className="max-h-80 overflow-y-auto divide-y divide-border">
                  {eligibleAttendanceMentees.map((m) => {
                    const current = attendanceEvent.attendances.find((a) => a.user.id === m.id);
                    const busy = attSavingId === m.id;
                    return (
                      <div key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-medium text-foreground">{m.name}</p>
                          <p className="text-[11px] text-muted-foreground">{m.email}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {(["PRESENT", "ABSENT", "EXCUSED"] as const).map((status) => (
                            <Button
                              key={status}
                              size="sm"
                              variant={current?.status === status ? "primary" : "outline"}
                              className="h-7 px-2 text-[10px]"
                              disabled={busy}
                              onClick={() => handleMarkAttendance(attendanceEvent.id, m.id, status)}
                            >
                              {current?.status === status && <CheckCircle2 className="w-3 h-3 mr-1" />}
                              {status}
                            </Button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Edit Meeting Link Modal */}
      {editingLinkEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-md shadow-xl">
            <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold">Meeting Link — {editingLinkEvent.title}</CardTitle>
              <button type="button" onClick={() => setEditingLinkEvent(null)}>
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </CardHeader>
            <CardContent className="p-4">
              <form onSubmit={handleSaveMeetingLink} className="space-y-3 text-xs">
                {editLinkError && <p className="text-destructive bg-destructive/10 p-2 rounded">{editLinkError}</p>}
                <Input
                  type="url"
                  label="Meeting URL (Mentor Only)"
                  placeholder="https://meet.google.com/..."
                  value={editLinkUrl}
                  onChange={(e) => setEditLinkUrl(e.target.value)}
                />
                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditingLinkEvent(null)}>Cancel</Button>
                  <Button type="submit" size="sm" loading={editLinkSaving}>Save Link</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
