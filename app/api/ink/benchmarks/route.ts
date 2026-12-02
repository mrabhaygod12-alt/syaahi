import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { rateLimit } from "@/lib/ratelimit";
import { getBenchmarksPayload } from "@/lib/ink/benchmarks";

export const runtime = "nodejs";

export const GET = apiHandler(async (req: NextRequest) => {
  const limited = await rateLimit(req, "ink-benchmarks", 60, 60000);
  if (limited) return limited;

  const payload = await getBenchmarksPayload();
  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
    },
  });
});
