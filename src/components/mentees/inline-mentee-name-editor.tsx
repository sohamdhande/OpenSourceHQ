"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, X } from "lucide-react";

interface Props {
  orgId: string;
  menteeId: string;
  initialName: string;
  className?: string;
}

export function InlineMenteeNameEditor({ orgId, menteeId, initialName, className }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(initialName);
  const [displayName, setDisplayName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Name must be at least 2 characters.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/orgs/${encodeURIComponent(orgId)}/mentees/${encodeURIComponent(menteeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Failed to update name");
      setDisplayName(data.user.name);
      setName(data.user.name);
      setEditing(false);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update name");
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <span className="inline-flex items-center gap-1.5 group">
        <span className={className || "font-semibold text-foreground"}>{displayName}</span>
        <button
          type="button"
          onClick={() => {
            setName(displayName);
            setError(null);
            setEditing(true);
          }}
          title="Edit mentee name"
          aria-label={`Edit name for ${displayName}`}
          className="rounded p-1 text-muted-foreground opacity-70 hover:opacity-100 hover:bg-secondary hover:text-foreground transition-colors"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      </span>
    );
  }

  return (
    <form onSubmit={handleSave} className="inline-flex flex-col gap-1">
      <div className="inline-flex items-center gap-1.5">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={saving}
          autoFocus
          className="h-7 rounded border border-border bg-background px-2 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button
          type="submit"
          disabled={saving}
          title="Save name"
          className="inline-flex h-7 w-7 items-center justify-center rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setEditing(false)}
          title="Cancel"
          className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-secondary text-muted-foreground hover:text-foreground"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {error && <span className="text-[11px] text-destructive">{error}</span>}
    </form>
  );
}

