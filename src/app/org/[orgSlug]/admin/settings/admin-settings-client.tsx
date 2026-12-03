"use client";

import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Clock3 } from "lucide-react";
import { APP_TIMEZONE_LABEL } from "@/lib/timezone";

interface Props {
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  initialTimezone: string;
}

export function AdminSettingsClient({ name, slug, description }: Props) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="page-eyebrow"><Clock3 className="h-3.5 w-3.5" /> ORGANIZATION CONFIGURATION</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Organization settings</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Program-wide configuration for event scheduling, notifications, and daily report calendar dates.</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">General information</CardTitle>
          <CardDescription>Organization identity is managed separately from member profile settings.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <div><p className="text-xs font-medium text-muted-foreground">Organization name</p><p className="mt-1 text-sm font-semibold">{name}</p></div>
          <div><p className="text-xs font-medium text-muted-foreground">Organization slug</p><p className="mt-1 font-mono text-sm">{slug}</p></div>
          <div className="sm:col-span-2"><p className="text-xs font-medium text-muted-foreground">Description</p><p className="mt-1 text-sm leading-6">{description || "No organization description has been added."}</p></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Clock3 className="h-4 w-4" /> Program timezone</CardTitle>
          <CardDescription>All events, reminders, and daily report dates across OpenSourceHQ are locked to Indian Standard Time.</CardDescription>
        </CardHeader>
        <CardContent>
          <Input
            label="Timezone"
            value={APP_TIMEZONE_LABEL}
            disabled
            className="bg-muted text-muted-foreground cursor-not-allowed"
          />
        </CardContent>
      </Card>
    </div>
  );
}
