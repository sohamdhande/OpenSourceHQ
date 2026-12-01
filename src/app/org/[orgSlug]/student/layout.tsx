import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { getUserGoogleStatus } from "@/features/integrations/user-gmail-service";
import { StudentGoogleGate } from "@/components/student/student-google-gate";

export default async function StudentAreaLayout({ children, params }: { children: React.ReactNode; params: { orgSlug: string } }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.isPlatformSuperAdmin) redirect(`/org/${params.orgSlug}/admin`);
  const organization = await prisma.organization.findUnique({ where: { slug: params.orgSlug }, select: { id: true, name: true } });
  if (!organization) redirect("/unauthorized");
  const membership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: organization.id, userId: session.id } } });
  if (membership?.status !== "ACTIVE" || membership.role !== "MENTEE") redirect("/unauthorized");

  const googleStatus = await getUserGoogleStatus(session.id);
  if (!googleStatus.connected) {
    return (
      <StudentGoogleGate
        orgSlug={params.orgSlug}
        orgName={organization.name}
        userName={session.name}
        userEmail={session.email}
        configured={googleStatus.configured}
        status={"status" in googleStatus ? googleStatus.status : undefined}
        lastError={"lastError" in googleStatus ? googleStatus.lastError : null}
      />
    );
  }

  return <>{children}</>;
}
