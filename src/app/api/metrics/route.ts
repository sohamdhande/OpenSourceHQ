import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = process.env.METRICS_TOKEN;
  if (!token) {
    return NextResponse.json({ error: "METRICS_TOKEN is not configured." }, { status: 503 });
  }
  const authHeader = req.headers.get("authorization") || "";
  const expected = `Bearer ${token}`;
  const authBuf = Buffer.from(authHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (authBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(authBuf, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const [usersActive, orgsActive, cohortsActive, reportsTotal, openBlockers] = await Promise.all([
      prisma.user.count({ where: { status: "ACTIVE" } }),
      prisma.organization.count({ where: { archivedAt: null } }),
      prisma.cohort.count({ where: { status: "ACTIVE" } }),
      prisma.dailyReport.count(),
      prisma.blocker.count({ where: { status: { in: ["OPEN", "IN_PROGRESS", "REOPENED"] } } }),
    ]);

    const mem = process.memoryUsage();
    const lines = [
      "# HELP opensourcehq_users_active Number of active users",
      "# TYPE opensourcehq_users_active gauge",
      `opensourcehq_users_active ${usersActive}`,
      "# HELP opensourcehq_organizations_active Number of active organizations",
      "# TYPE opensourcehq_organizations_active gauge",
      `opensourcehq_organizations_active ${orgsActive}`,
      "# HELP opensourcehq_cohorts_active Number of active cohorts",
      "# TYPE opensourcehq_cohorts_active gauge",
      `opensourcehq_cohorts_active ${cohortsActive}`,
      "# HELP opensourcehq_daily_reports_total Total daily progress reports",
      "# TYPE opensourcehq_daily_reports_total counter",
      `opensourcehq_daily_reports_total ${reportsTotal}`,
      "# HELP opensourcehq_blockers_open Open or in-progress blockers",
      "# TYPE opensourcehq_blockers_open gauge",
      `opensourcehq_blockers_open ${openBlockers}`,
      "# HELP opensourcehq_process_uptime_seconds Process uptime in seconds",
      "# TYPE opensourcehq_process_uptime_seconds gauge",
      `opensourcehq_process_uptime_seconds ${Math.floor(process.uptime())}`,
      "# HELP opensourcehq_process_resident_memory_bytes Resident set size in bytes",
      "# TYPE opensourcehq_process_resident_memory_bytes gauge",
      `opensourcehq_process_resident_memory_bytes ${mem.rss}`,
    ];

    return new NextResponse(lines.join("\n") + "\n", {
      status: 200,
      headers: {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Metrics collection failed:", err);
    return NextResponse.json({ error: "Metrics unavailable" }, { status: 503 });
  }
}

