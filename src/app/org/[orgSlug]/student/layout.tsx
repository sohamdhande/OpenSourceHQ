import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { getUserGoogleStatus } from "@/features/integrations/user-gmail-service";
import { isGitHubOAuthConfigured } from "@/features/github/github-auth-service";
import { StudentGoogleGate } from "@/components/student/student-google-gate";

export default async function StudentAreaLayout({ children, params }: { children: React.ReactNode; params: { orgSlug: string } }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.isPlatformSuperAdmin) redirect(`/org/${params.orgSlug}/admin`);
  const organization = await prisma.organization.findUnique({ where: { slug: params.orgSlug }, select: { id: true, name: true } });
  if (!organization) redirect("/unauthorized");
  const membership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: organization.id, userId: session.id } } });
  if (membership?.status !== "ACTIVE" || membership.role !== "MENTEE") redirect("/unauthorized");

  if (process.env.NODE_ENV !== "development") {
    const [googleStatus, githubAccount] = await Promise.all([
      getUserGoogleStatus(session.id),
      prisma.gitHubAccount.findFirst({
        where: { userId: session.id, connectionStatus: "CONNECTED" },
        select: { id: true },
      }),
    ]);
    if (!googleStatus.connected) {
      return (
        <StudentGoogleGate
          orgSlug={params.orgSlug}
          orgName={organization.name}
          userName={session.name}
          userEmail={session.email}
          configured={googleStatus.configured}
          githubConnected={Boolean(githubAccount)}
          githubConfigured={isGitHubOAuthConfigured()}
          status={"status" in googleStatus ? googleStatus.status : undefined}
          lastError={"lastError" in googleStatus ? googleStatus.lastError : null}
        />
      );
    }
  }

  return <>{children}</>;
}
