import prisma from "@/lib/db";
import { SessionUser } from "@/server/auth/session";
import { canViewMentee } from "@/server/authorization/policies";
import { logAudit } from "@/lib/audit";

async function assertMentorOrAdminForMentee(
  user: SessionUser,
  organizationId: string,
  menteeId: string
) {
  if (user.isPlatformSuperAdmin) return;
  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId: user.id } },
  });
  if (
    !membership ||
    membership.status !== "ACTIVE" ||
    (membership.role !== "ORG_ADMIN" && membership.role !== "MENTOR")
  ) {
    throw new Error("Only active mentors and organization admins can access 1:1 meeting notes.");
  }
  const canView = await canViewMentee(user, menteeId, organizationId);
  if (!canView) {
    throw new Error("Unauthorized to access meeting notes for this mentee.");
  }
}

export async function listMeetingNotes(
  user: SessionUser,
  organizationId: string,
  menteeId: string
) {
  await assertMentorOrAdminForMentee(user, organizationId, menteeId);

  return prisma.meetingNote.findMany({
    where: { organizationId, menteeId },
    include: {
      mentor: { select: { id: true, name: true, email: true } },
      cohort: { select: { id: true, name: true } },
    },
    orderBy: { meetingDate: "desc" },
  });
}

export async function createMeetingNote(
  user: SessionUser,
  input: {
    organizationId: string;
    menteeId: string;
    cohortId?: string | null;
    meetingDate?: string | Date;
    agenda?: string | null;
    notes: string;
    actionItems?: string | null;
    nextMeetingAt?: string | Date | null;
  }
) {
  await assertMentorOrAdminForMentee(user, input.organizationId, input.menteeId);
  if (!input.notes.trim()) {
    throw new Error("Meeting notes cannot be empty.");
  }

  const note = await prisma.meetingNote.create({
    data: {
      organizationId: input.organizationId,
      cohortId: input.cohortId || null,
      menteeId: input.menteeId,
      mentorId: user.id,
      meetingDate: input.meetingDate ? new Date(input.meetingDate) : new Date(),
      agenda: input.agenda?.trim() || null,
      notes: input.notes.trim(),
      actionItems: input.actionItems?.trim() || null,
      nextMeetingAt: input.nextMeetingAt ? new Date(input.nextMeetingAt) : null,
    },
    include: {
      mentor: { select: { id: true, name: true, email: true } },
      cohort: { select: { id: true, name: true } },
    },
  });

  await logAudit({
    organizationId: input.organizationId,
    actorId: user.id,
    action: "MEETING_NOTE_CREATED",
    targetType: "MeetingNote",
    targetId: note.id,
    metadata: { menteeId: input.menteeId },
  });

  return note;
}

export async function deleteMeetingNote(user: SessionUser, noteId: string) {
  const note = await prisma.meetingNote.findUnique({ where: { id: noteId } });
  if (!note) throw new Error("Meeting note not found.");

  await assertMentorOrAdminForMentee(user, note.organizationId, note.menteeId);

  if (note.mentorId !== user.id && !user.isPlatformSuperAdmin) {
    const membership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: note.organizationId, userId: user.id } },
    });
    if (membership?.role !== "ORG_ADMIN") {
      throw new Error("Only the author or an organization admin can delete this note.");
    }
  }

  await prisma.meetingNote.delete({ where: { id: noteId } });
  await logAudit({
    organizationId: note.organizationId,
    actorId: user.id,
    action: "MEETING_NOTE_DELETED",
    targetType: "MeetingNote",
    targetId: noteId,
    metadata: { menteeId: note.menteeId },
  });
}

