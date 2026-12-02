import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy | OpenSourceHQ",
  description: "Privacy Policy and Google/GitHub data usage disclosures for OpenSourceHQ.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-background text-foreground py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-2 border-b border-border pb-6">
          <Link href="/" className="text-xs font-medium text-primary hover:underline">
            &larr; Back to OpenSourceHQ
          </Link>
          <h1 className="text-3xl font-bold tracking-tight">Privacy Policy</h1>
          <p className="text-xs text-muted-foreground">Last updated: December 2, 2026</p>
        </header>

        <section className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">1. Information We Collect</h2>
          <p>
            OpenSourceHQ collects only the information needed to operate mentorship cohorts for your organization:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong className="text-foreground">Account &amp; Organization Data:</strong> Name, email address, timezone,
              organization membership role, and cohort assignments.
            </li>
            <li>
              <strong className="text-foreground">Mentorship Activity:</strong> Daily progress reports, blockers, task
              submissions, mentor reviews, feedback, and event attendance records.
            </li>
            <li>
              <strong className="text-foreground">GitHub Integration Data:</strong> GitHub username, profile URL,
              verified email, and repository activity (commits, pull requests, issues, and reviews) for repositories
              linked to your organization or profile.
            </li>
            <li>
              <strong className="text-foreground">Google Mail Integration Data:</strong> Your Google email address and
              OAuth 2.0 refresh token when you connect Google Mail.
            </li>
          </ul>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">2. How We Use Google User Data</h2>
          <p>
            OpenSourceHQ requests only the <code className="text-foreground">openid</code>,{" "}
            <code className="text-foreground">userinfo.email</code>, and{" "}
            <code className="text-foreground">https://www.googleapis.com/auth/gmail.send</code> scopes.
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              We <strong className="text-foreground">only send emails</strong> on your behalf—we do{" "}
              <strong className="text-foreground">not</strong> request permission to read, list, search, or modify your
              Gmail inbox or existing messages.
            </li>
            <li>
              Organization admin Gmail connections are used strictly to deliver invitations, reminders, and review
              notifications.
            </li>
            <li>
              Mentee Gmail connections are used strictly to send submitted daily logs and blockers from the mentee&apos;s
              connected address to their assigned cohort mentor(s) only.
            </li>
            <li>
              OpenSourceHQ&apos;s use of information received from Google APIs adheres to the{" "}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noreferrer"
                className="text-primary hover:underline"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements. We never sell Google user data or use it for advertising or AI
              model training.
            </li>
          </ul>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">3. Data Storage, Security &amp; Tenant Isolation</h2>
          <p>
            All OAuth refresh tokens are encrypted at rest using AES-256-GCM before storage in PostgreSQL and are never
            exposed to the browser. Organization data is strictly isolated per tenant and enforced by server-side
            authorization checks.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">4. Data Retention &amp; Revocation</h2>
          <p>
            You may revoke OpenSourceHQ&apos;s access to your Google or GitHub account at any time from your Google
            Account security settings, GitHub settings, or within OpenSourceHQ. Organization administrators can
            disconnect organization integrations or remove memberships at any time.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-muted-foreground border-t border-border pt-6">
          <h2 className="text-lg font-semibold text-foreground">5. Contact</h2>
          <p>
            For privacy questions or data deletion requests, contact your organization administrator or email{" "}
            <a href="mailto:nstsdc.marketing@gmail.com" className="text-primary hover:underline">
              nstsdc.marketing@gmail.com
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}

