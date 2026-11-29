"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar, NotebookPen, Plus, Trash2 } from "lucide-react";

interface MeetingNoteRecord {
  id: string;
  meetingDate: string;
  agenda: string | null;
  notes: string;
  actionItems: string | null;
  nextMeetingAt: string | null;
  mentor: { id: string; name: string; email: string };
}

interface Props {
  orgId: string;
  menteeId: string;
  currentUserId: string;
}

export function MeetingNotesPanel({ orgId, menteeId, currentUserId }: Props) {
  const [notes, setNotes] = useState<MeetingNoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [agenda, setAgenda] = useState("");
  const [body, setBody] = useState("");
  const [actionItems, setActionItems] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadNotes = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/meeting-notes?orgId=${encodeURIComponent(orgId)}&menteeId=${encodeURIComponent(menteeId)}`
      );
      const data = await res.json();
      if (res.ok) setNotes(data.notes || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, menteeId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/meeting-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          menteeId,
          agenda,
          notes: body,
          actionItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to save note");
      setAgenda("");
      setBody("");
      setActionItems("");
      setShowForm(false);
      await loadNotes();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (noteId: string) => {
    const res = await fetch(`/api/meeting-notes/${encodeURIComponent(noteId)}`, { method: "DELETE" });
    if (res.ok) {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <NotebookPen className="w-4 h-4 text-primary" />
            1:1 Meeting Notes (Mentor/Admin Only)
          </CardTitle>
          <CardDescription className="text-xs">
            Structured check-in notes, action items, and follow-ups for this mentee.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
          <Plus className="w-4 h-4 mr-1.5" />
          {showForm ? "Cancel" : "Log 1:1 Note"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {showForm && (
          <form onSubmit={handleSave} className="rounded-lg border border-border p-4 space-y-3 bg-muted/30">
            {error && <p className="text-xs text-destructive">{error}</p>}
            <Input
              label="Agenda / Focus"
              value={agenda}
              onChange={(e) => setAgenda(e.target.value)}
              placeholder="e.g., Weekly PR review & midterm readiness"
            />
            <div className="space-y-1">
              <label className="text-xs font-medium">Meeting Notes</label>
              <textarea
                className="w-full min-h-[90px] rounded-md border border-border bg-background p-2.5 text-xs"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Key takeaways, progress, and observations..."
                required
              />
            </div>
            <Input
              label="Action Items"
              value={actionItems}
              onChange={(e) => setActionItems(e.target.value)}
              placeholder="e.g., Split PR #42 into smaller commits by Friday"
            />
            <Button type="submit" size="sm" loading={saving}>
              Save 1:1 Note
            </Button>
          </form>
        )}

        {loading ? (
          <p className="text-xs text-muted-foreground">Loading 1:1 notes...</p>
        ) : notes.length === 0 ? (
          <p className="text-xs text-muted-foreground">No 1:1 meeting notes recorded yet.</p>
        ) : (
          <div className="space-y-3">
            {notes.map((note) => (
              <div key={note.id} className="rounded-lg border border-border p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{note.agenda || "1:1 Check-in"}</p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                      <Calendar className="w-3 h-3" />
                      {new Date(note.meetingDate).toLocaleDateString()} · {note.mentor.name}
                    </p>
                  </div>
                  {note.mentor.id === currentUserId && (
                    <Button size="sm" variant="ghost" onClick={() => handleDelete(note.id)}>
                      <Trash2 className="w-3.5 h-3.5 text-destructive" />
                    </Button>
                  )}
                </div>
                <p className="text-xs leading-5 whitespace-pre-wrap">{note.notes}</p>
                {note.actionItems && (
                  <p className="text-xs text-primary bg-primary/5 border border-primary/20 rounded-md px-2.5 py-1.5">
                    <strong>Action items:</strong> {note.actionItems}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

