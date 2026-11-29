"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Layers, Plus, Rocket, Trash2 } from "lucide-react";

interface TemplateItem {
  id: string;
  title: string;
  description: string;
  priority: string;
  category: string;
  dueOffsetDays: number | null;
}

interface TaskTemplate {
  id: string;
  title: string;
  description: string | null;
  items: TemplateItem[];
  createdBy: { id: string; name: string };
}

interface Props {
  orgId: string;
  cohorts: Array<{ id: string; name: string }>;
}

export function TaskTemplatesPanel({ orgId, cohorts }: Props) {
  const router = useRouter();
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [items, setItems] = useState([
    { title: "Environment Setup", description: "Clone repo, install dependencies, and run local test suite.", category: "Onboarding", dueOffsetDays: 3 },
    { title: "First Good Issue", description: "Pick and submit a PR for a starter issue.", category: "Engineering", dueOffsetDays: 7 },
  ]);
  const [selectedCohortByTemplate, setSelectedCohortByTemplate] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/task-templates?orgId=${encodeURIComponent(orgId)}`);
      const data = await res.json();
      if (res.ok) setTemplates(data.templates || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("create");
    setFeedback(null);
    try {
      const res = await fetch("/api/task-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, title, description, items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to create template");
      setTitle("");
      setDescription("");
      setShowCreate(false);
      setFeedback(`Created template "${data.template.title}".`);
      await loadTemplates();
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : "Error creating template");
    } finally {
      setBusyId(null);
    }
  };

  const handleApply = async (templateId: string) => {
    const cohortId = selectedCohortByTemplate[templateId] || cohorts[0]?.id;
    if (!cohortId) {
      setFeedback("Select a cohort before applying a checklist template.");
      return;
    }
    setBusyId(templateId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/task-templates/${encodeURIComponent(templateId)}/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, cohortId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to apply template");
      setFeedback(`Assigned ${data.tasksCreated} checklist tasks to cohort.`);
      router.refresh();
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : "Failed to apply template");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Layers className="w-4 h-4 text-primary" />
            Task Templates &amp; Cohort Checklists
          </CardTitle>
          <CardDescription className="text-xs">
            Create reusable onboarding packs (e.g. Environment Setup, First Good Issue, Midterm Check-in) and assign them to any cohort in one click.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="w-4 h-4 mr-1.5" />
          {showCreate ? "Close" : "New Template"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {feedback && (
          <div className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary">
            {feedback}
          </div>
        )}

        {showCreate && (
          <form onSubmit={handleCreate} className="rounded-lg border border-border p-4 space-y-3 bg-muted/30">
            <Input
              label="Template Name"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Cohort Onboarding Pack"
              required
            />
            <Input
              label="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Standard Week 1 checklist for new mentees"
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Checklist Items</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      { title: "", description: "", category: "General", dueOffsetDays: 7 },
                    ])
                  }
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> Add Item
                </Button>
              </div>
              {items.map((item, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-start border border-border/60 rounded-md p-2.5 bg-background">
                  <div className="sm:col-span-4">
                    <Input
                      placeholder="Task title"
                      value={item.title}
                      onChange={(e) =>
                        setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)))
                      }
                      required
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <Input
                      placeholder="Description"
                      value={item.description}
                      onChange={(e) =>
                        setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, description: e.target.value } : it)))
                      }
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      type="number"
                      placeholder="Due (days)"
                      value={item.dueOffsetDays ?? ""}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, dueOffsetDays: e.target.value ? Number(e.target.value) : 0 } : it
                          )
                        )
                      }
                    />
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    {items.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <Button type="submit" size="sm" loading={busyId === "create"}>
              Save Template
            </Button>
          </form>
        )}

        {loading ? (
          <p className="text-xs text-muted-foreground">Loading templates...</p>
        ) : templates.length === 0 ? (
          <p className="text-xs text-muted-foreground">No task templates created yet.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {templates.map((tpl) => (
              <div key={tpl.id} className="rounded-lg border border-border p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{tpl.title}</p>
                    {tpl.description && <p className="text-xs text-muted-foreground mt-0.5">{tpl.description}</p>}
                  </div>
                  <Badge variant="secondary">{tpl.items.length} tasks</Badge>
                </div>
                <ul className="space-y-1 text-xs text-muted-foreground list-disc pl-4">
                  {tpl.items.slice(0, 4).map((it) => (
                    <li key={it.id}>
                      {it.title} {it.dueOffsetDays != null ? `(Day +${it.dueOffsetDays})` : ""}
                    </li>
                  ))}
                  {tpl.items.length > 4 && <li>+{tpl.items.length - 4} more</li>}
                </ul>
                <div className="flex items-center gap-2 pt-1">
                  <select
                    aria-label={`Select cohort for ${tpl.title}`}
                    className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-xs"
                    value={selectedCohortByTemplate[tpl.id] || cohorts[0]?.id || ""}
                    onChange={(e) =>
                      setSelectedCohortByTemplate((prev) => ({ ...prev, [tpl.id]: e.target.value }))
                    }
                  >
                    {cohorts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    onClick={() => handleApply(tpl.id)}
                    loading={busyId === tpl.id}
                    disabled={!cohorts.length}
                  >
                    <Rocket className="w-3.5 h-3.5 mr-1.5" />
                    Assign Pack
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

