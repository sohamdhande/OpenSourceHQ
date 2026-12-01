import { Mail, ShieldAlert, AlertTriangle, ArrowRight, Github } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SignOutButton } from "@/components/layout/sign-out-button";

interface StudentGoogleGateProps {
  orgSlug: string;
  orgName: string;
  userName: string;
  userEmail: string;
  configured: boolean;
  githubConnected?: boolean;
  githubConfigured?: boolean;
  status?: string;
  lastError?: string | null;
}

export function StudentGoogleGate({
  orgSlug,
  orgName,
  userName,
  userEmail,
  configured,
  githubConnected = true,
  githubConfigured = false,
  status,
  lastError,
}: StudentGoogleGateProps) {
  const studentHome = `/org/${orgSlug}/student`;
  const connectGoogleUrl = `/api/auth/google?mode=user&orgSlug=${encodeURIComponent(orgSlug)}&returnTo=${encodeURIComponent(studentHome)}`;
  const connectBothUrl = `/api/auth/github?action=link&redirectUrl=${encodeURIComponent(studentHome)}`;
  const showCombined = configured && !githubConnected && githubConfigured;
  const isRevoked = status === "REVOKED" || status === "EXPIRED" || status === "ERROR";

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg space-y-4">
        <Card className="border-border shadow-sm">
          <CardHeader className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Mail className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-muted-foreground">{orgName}</span>
            </div>
            <div>
              <CardTitle className="text-xl">Connect Google Mail to Continue</CardTitle>
              <CardDescription className="mt-1.5 text-sm">
                Signed in as <span className="font-medium text-foreground">{userName}</span> ({userEmail}).
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground leading-relaxed">
              Every mentee in <span className="font-medium text-foreground">{orgName}</span> must connect their Google Mail
              account before accessing the mentee portal. Any daily logs or blockers you submit will be sent directly
              from your Google Mail to your assigned cohort mentor(s) only.
            </p>

            {isRevoked && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">Google Mail connection needs attention ({status})</p>
                  <p className="mt-0.5 opacity-90">
                    {lastError || "Your previous Google Mail authorization is no longer active. Please reconnect below."}
                  </p>
                </div>
              </div>
            )}

            {!configured ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">Google OAuth is not configured</p>
                  <p className="mt-0.5 opacity-90">
                    Ask your administrator to configure <code>GOOGLE_CLIENT_ID</code> and{" "}
                    <code>GOOGLE_CLIENT_SECRET</code> in the server environment.
                  </p>
                </div>
              </div>
            ) : showCombined ? (
              <div className="space-y-2">
                <a
                  href={connectBothUrl}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Github className="h-4 w-4" />
                  <span>Connect GitHub &amp; Google Mail</span>
                  <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href={connectGoogleUrl}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-secondary/40 px-4 py-2 text-xs font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Connect Google Mail only</span>
                </a>
              </div>
            ) : (
              <a
                href={connectGoogleUrl}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Mail className="h-4 w-4" />
                <span>Connect Google Mail</span>
                <ArrowRight className="h-4 w-4" />
              </a>
            )}

            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
              <span>Only your cohort mentors receive your logs &amp; blockers.</span>
              <SignOutButton />
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

