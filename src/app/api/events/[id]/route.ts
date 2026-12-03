import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import { getSession } from "@/server/auth/session";
import { logAudit } from "@/lib/audit";
import { httpUrlSchema } from "@/lib/schemas";
import { updateGoogleCalendarEvent } from "@/features/integrations/google-calendar-service";

const UpdateEventSchema = z.object({
  meetingUrl: httpUrlSchema.optional().nullable().or(z.literal("")),
  location: z.string().trim().max(200).optional().nullable(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }, { status: 401 });
  }

  try {
    const parsed = UpdateEventSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "Invalid input" } },
        { status: 400 }
      );
    }

    const event = await prisma.event.findUnique({ where: { id: params.id } });
    if (!event) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Event not found" } }, { status: 404 });
    }

    const membership = session.isPlatformSuperAdmin
      ? null
      : await prisma.organizationMembership.findUnique({
          where: { organizationId_userId: { organizationId: event.organizationId, userId: session.id } },
        });

    let allowed = session.isPlatformSuperAdmin || (membership?.status === "ACTIVE" && membership.role === "ORG_ADMIN");
    if (!allowed && membership?.status === "ACTIVE" && membership.role === "MENTOR") {
      if (event.createdById === session.id) {
        allowed = true;
      } else if (event.cohortId) {
        const assignment = await prisma.cohortMentor.findFirst({
          where: { cohortId: event.cohortId, mentorId: session.id, cohort: { organizationId: event.organizationId, status: "ACTIVE" } },
        });
        allowed = Boolean(assignment);
      }
    }

    if (!allowed) {
      return NextResponse.json(
        { error: { code: "FORBIDDEN", message: "Only the mentor or an organization admin can update this event's meeting link." } },
        { status: 403 }
      );
    }

    const updated = await prisma.event.update({
      where: { id: event.id },
      data: {
        ...(parsed.data.meetingUrl !== undefined ? { meetingUrl: parsed.data.meetingUrl || null } : {}),
        ...(parsed.data.location !== undefined ? { location: parsed.data.location || null } : {}),
      },
    });

    if (event.googleCalendarEventId) {
      updateGoogleCalendarEvent({
        orgId: event.organizationId,
        organizerUserId: event.createdById,
        calendarEventId: event.googleCalendarEventId,
        meetingUrl: updated.meetingUrl,
        location: updated.location,
      }).catch((err) => console.error("Failed to sync Google Calendar update:", err));
    }

    await logAudit({
      organizationId: event.organizationId,
      actorId: session.id,
      action: "EVENT_UPDATED",
      targetType: "Event",
      targetId: event.id,
      metadata: { meetingUrlUpdated: parsed.data.meetingUrl !== undefined },
    });

    return NextResponse.json({ success: true, event: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update event";
    return NextResponse.json({ error: { code: "UPDATE_FAILED", message: msg } }, { status: 400 });
  }
}

