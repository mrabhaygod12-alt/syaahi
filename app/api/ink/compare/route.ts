import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { inkAccessError, inkAccount } from "@/lib/ink/access";
import { rateLimit } from "@/lib/ratelimit";
import { getReport } from "@/lib/ink/store";
import { compareReports } from "@/lib/ink/compare";

export const runtime = "nodejs";
export const maxDuration = 30;

async function handleCompare(
  req: NextRequest,
  leftId: unknown,
  rightId: unknown,
) {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  const limited = await rateLimit(req, "ink-compare", 30, 3600000);
  if (limited) return limited;

  if (
    typeof leftId !== "string" ||
    typeof rightId !== "string" ||
    !leftId.trim() ||
    !rightId.trim() ||
    leftId.length > 120 ||
    rightId.length > 120
  ) {
    return NextResponse.json(
      { error: "Select two valid reports to compare (leftId and rightId)." },
      { status: 400 },
    );
  }

  const [left, right] = await Promise.all([
    getReport(user.id, leftId.trim()),
    getReport(user.id, rightId.trim()),
  ]);

  if (!left || !right) {
    const planCheck = await inkAccessError(user, true, 1);
    if (planCheck) return planCheck;
    return NextResponse.json(
      { error: "One or both selected reports could not be found." },
      { status: 404 },
    );
  }

  const comparison = compareReports(left, right);
  return NextResponse.json({ comparison });
}

export const GET = apiHandler(async (req: NextRequest) => {
  const params = new URL(req.url).searchParams;
  const leftId = params.get("leftId") || params.get("baseReportId");
  const rightId = params.get("rightId") || params.get("targetReportId");
  return handleCompare(req, leftId, rightId);
});

export const POST = apiHandler(async (req: NextRequest) => {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Provide leftId and rightId in a JSON object." },
      { status: 400 },
    );
  }
  const leftId = body.leftId ?? body.baseReportId;
  const rightId = body.rightId ?? body.targetReportId;
  return handleCompare(req, leftId, rightId);
});
