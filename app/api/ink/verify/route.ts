import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { rateLimit } from "@/lib/ratelimit";
import { getShareVerificationByToken } from "@/lib/ink/store";

export const runtime = "nodejs";

export const GET = apiHandler(async (req: NextRequest) => {
  const limited = await rateLimit(req, "public-share", 60, 60000);
  if (limited) return limited;

  const token = new URL(req.url).searchParams.get("token")?.trim() || "";
  if (!token || token.length < 12 || token.length > 160) {
    return NextResponse.json(
      { error: "Provide a valid verification token." },
      { status: 400 },
    );
  }

  const verification = await getShareVerificationByToken(token);
  if (!verification) {
    return NextResponse.json(
      { error: "Verification record not found or revoked." },
      { status: 404 },
    );
  }

  // Defensive strip so no owner/PII can ever leak on public verification reads.
  const { owner: _owner, ...publicRecord } = verification;
  if (!publicRecord.includeExcerpt) {
    delete publicRecord.excerpt;
  }

  return NextResponse.json(
    {
      verified: true,
      verification: publicRecord,
    },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
});
