import { notFound, redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";

export default async function MentorLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { orgSlug: string };
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
    select: { id: true },
  });
  if (!org) notFound();

  if (!session.isPlatformSuperAdmin) {
    const membership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: org.id, userId: session.id } },
      select: { role: true, status: true },
    });
    if (
      membership?.status !== "ACTIVE" ||
      (membership.role !== "MENTOR" && membership.role !== "ORG_ADMIN")
    ) {
      redirect("/unauthorized");
    }
  }

  return <>{children}</>;
}
