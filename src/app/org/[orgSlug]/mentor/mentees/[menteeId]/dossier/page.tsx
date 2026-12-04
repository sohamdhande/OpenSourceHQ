import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { canViewMenteeProgress } from "@/server/authorization/policies";
import { buildImpactDossier } from "@/features/progress/dossier-service";
import { ImpactDossierView } from "@/components/progress/impact-dossier-view";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default async function MentorMenteeDossierPage({
  params,
}: {
  params: { orgSlug: string; menteeId: string };
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const org = await prisma.organization.findUnique({
    where: { slug: params.orgSlug },
    select: { id: true, slug: true },
  });
  if (!org) redirect("/unauthorized");

  const allowed = await canViewMenteeProgress(session, params.menteeId, org.id);
  if (!allowed) redirect("/unauthorized");

  const dossier = await buildImpactDossier(session, org.id, params.menteeId);

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <Link href={`/org/${org.slug}/mentor/mentees/${params.menteeId}`}>
          <Button size="sm" variant="ghost" className="gap-1.5 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Mentee Profile
          </Button>
        </Link>
      </div>
      <ImpactDossierView dossier={dossier} />
    </div>
  );
}

