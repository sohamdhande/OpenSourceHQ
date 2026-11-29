import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession, SESSION_COOKIE_NAME } from "@/server/auth/session";

export async function POST() {
  const session = await getSession();
  if (session) {
    await prisma.user
      .update({ where: { id: session.id }, data: { sessionRevokedAt: new Date() } })
      .catch(() => undefined);
  }

  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
