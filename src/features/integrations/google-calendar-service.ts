import prisma from "@/lib/db";
import { getGmailAccessToken, GmailSettings } from "./gmail-service";
import { getUserGmailAccessToken } from "./user-gmail-service";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

async function resolveCalendarAccessToken(
  orgId: string,
  preferredUserId?: string
): Promise<string | null> {
  if (preferredUserId) {
    const userAccount = await prisma.googleAccount.findUnique({
      where: { userId: preferredUserId },
      select: { status: true, scope: true },
    });
    if (userAccount?.status === "CONNECTED" && userAccount.scope.includes("calendar")) {
      try {
        const { accessToken } = await getUserGmailAccessToken(preferredUserId);
        return accessToken;
      } catch (err) {
        console.warn("User Google Calendar token unavailable, falling back to org account:", err);
      }
    }
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  const gmail = ((org?.settings as Record<string, unknown> | null)?.gmail as GmailSettings | undefined);
  if (!gmail?.connected || gmail.needsReconnect || !gmail.scope?.includes("calendar")) {
    return null;
  }

  try {
    const { accessToken } = await getGmailAccessToken(orgId);
    return accessToken;
  } catch (err) {
    console.warn("Org Google Calendar token unavailable:", err);
    return null;
  }
}

export async function createGoogleCalendarEvent(params: {
  orgId: string;
  organizerUserId: string;
  organizerEmail: string;
  title: string;
  description?: string | null;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  meetingUrl?: string | null;
  location?: string | null;
  attendeeEmails: string[];
}): Promise<{ id: string; htmlLink: string | null } | null> {
  const accessToken = await resolveCalendarAccessToken(params.orgId, params.organizerUserId);
  if (!accessToken) return null;

  const uniqueEmails = Array.from(
    new Set(
      [...params.attendeeEmails, params.organizerEmail]
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  );

  const descriptionParts = [
    params.description?.trim(),
    params.meetingUrl ? `Meeting Link: ${params.meetingUrl}` : null,
  ].filter(Boolean);

  try {
    const res = await fetch(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          summary: params.title,
          description: descriptionParts.join("\n\n") || undefined,
          location: params.meetingUrl || params.location || undefined,
          start: { dateTime: params.startsAt.toISOString(), timeZone: params.timezone },
          end: { dateTime: params.endsAt.toISOString(), timeZone: params.timezone },
          attendees: uniqueEmails.map((email) => ({ email })),
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.text();
      console.error("Google Calendar event creation failed:", res.status, errBody);
      return null;
    }

    const data = (await res.json()) as { id?: string; htmlLink?: string };
    return data.id ? { id: data.id, htmlLink: data.htmlLink ?? null } : null;
  } catch (err) {
    console.error("Google Calendar event creation error:", err);
    return null;
  }
}

export async function updateGoogleCalendarEvent(params: {
  orgId: string;
  organizerUserId: string;
  calendarEventId: string;
  meetingUrl?: string | null;
  location?: string | null;
}): Promise<void> {
  const accessToken = await resolveCalendarAccessToken(params.orgId, params.organizerUserId);
  if (!accessToken) return;

  try {
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(params.calendarEventId)}?sendUpdates=all`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          location: params.meetingUrl || params.location || "",
        }),
      }
    );
    if (!res.ok) {
      const errBody = await res.text();
      console.error("Google Calendar event update failed:", res.status, errBody);
    }
  } catch (err) {
    console.error("Google Calendar event update error:", err);
  }
}

export { CALENDAR_SCOPE };

