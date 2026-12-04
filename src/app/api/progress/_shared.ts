import { NextResponse } from "next/server";

export function progressErrorResponse(err: unknown, fallback = "Request failed") {
  const message = err instanceof Error ? err.message : fallback;
  const lower = message.toLowerCase();
  const status =
    lower.includes("unauthorized") ||
    lower.includes("forbidden") ||
    lower.includes("only ") ||
    lower.includes("restricted") ||
    lower.includes("not enabled")
      ? 403
      : lower.includes("not found")
      ? 404
      : 400;

  const code = status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : "BAD_REQUEST";
  return NextResponse.json({ error: { code, message } }, { status });
}

export function unauthorizedResponse() {
  return NextResponse.json(
    { error: { code: "UNAUTHORIZED", message: "Sign in required" } },
    { status: 401 }
  );
}

