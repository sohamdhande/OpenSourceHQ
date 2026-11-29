"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, Github, Loader2, Terminal } from "lucide-react";

interface InviteInfo {
  valid: boolean;
  reason?: string;
  email?: string;
  role?: string;
  organizationName?: string;
  organizationSlug?: string;
  organizationTimezone?: string;
  cohortName?: string | null;
  existingAccount?: boolean;
  existingName?: string | null;
}

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = params?.token || "";

  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [password, setPassword] = useState("");
  const [connectGitHubAfter, setConnectGitHubAfter] = useState(false);

  useEffect(() => {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detected) setTimezone(detected);
    } catch {
      // keep UTC fallback
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const res = await fetch(`/api/invitations/${encodeURIComponent(token)}`);
        const data: InviteInfo = await res.json();
        setInvite(data);
        if (data.existingName) setName(data.existingName);
        else if (data.organizationTimezone) setTimezone((prev) => prev || data.organizationTimezone || "UTC");
      } catch {
        setInvite({ valid: false, reason: "Unable to load invitation details." });
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          name: name.trim() || undefined,
          timezone: timezone.trim() || "UTC",
          password: password || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || "Failed to accept invitation");
      }

      if (connectGitHubAfter) {
        window.location.href = "/api/auth/github";
        return;
      }

      const slug = data.organizationSlug || invite?.organizationSlug || "nstsdc";
      const role = data.role || invite?.role;
      if (role === "ORG_ADMIN") router.push(`/org/${slug}/admin`);
      else if (role === "MENTOR") router.push(`/org/${slug}/mentor`);
      else if (role === "OBSERVER") router.push(`/org/${slug}/observer`);
      else router.push(`/org/${slug}/student`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to accept invitation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background bg-grid-mesh flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex w-10 h-10 rounded-md bg-secondary border border-border items-center justify-center">
            <Terminal className="w-5 h-5" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Join OpenSourceHQ</h1>
          <p className="text-xs text-muted-foreground">Complete your invitation onboarding below.</p>
        </div>

        <Card className="shadow-xl border-border/80">
          {loading ? (
            <CardContent className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Validating invitation...</span>
            </CardContent>
          ) : !invite?.valid ? (
            <CardContent className="py-8 space-y-4 text-center">
              <AlertCircle className="w-8 h-8 text-destructive mx-auto" />
              <p className="text-sm font-medium">{invite?.reason || "Invalid invitation"}</p>
              <Link href="/login">
                <Button variant="outline" size="sm">Go to sign in</Button>
              </Link>
            </CardContent>
          ) : (
            <>
              <CardHeader className="border-b border-border/50">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{invite.organizationName}</CardTitle>
                  <Badge variant="secondary">{invite.role?.replace(/_/g, " ")}</Badge>
                </div>
                <CardDescription className="text-xs">
                  Invited as <strong>{invite.email}</strong>
                  {invite.cohortName ? ` · Cohort: ${invite.cohortName}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-5">
                <form onSubmit={handleAccept} className="space-y-3">
                  {error && (
                    <div className="p-2.5 rounded-md bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                      {error}
                    </div>
                  )}

                  {!invite.existingAccount && (
                    <Input
                      label="Display Name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      required
                    />
                  )}

                  <Input
                    label="Timezone"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Asia/Kolkata"
                    required
                  />

                  <Input
                    label={invite.existingAccount ? "Account Password (to confirm)" : "Create Password (8+ characters)"}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required={!invite.existingAccount}
                  />

                  <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={connectGitHubAfter}
                      onChange={(e) => setConnectGitHubAfter(e.target.checked)}
                      className="rounded border-border"
                    />
                    <Github className="w-3.5 h-3.5" />
                    <span>Connect my GitHub account right after joining</span>
                  </label>

                  <Button type="submit" className="w-full" loading={submitting}>
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Accept Invitation &amp; Join
                  </Button>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

