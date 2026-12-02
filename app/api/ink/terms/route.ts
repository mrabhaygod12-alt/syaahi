import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { inkAccount } from "@/lib/ink/access";
import {
  acceptCurrentInkTerms,
  currentInkTermsDescriptor,
  getInkTermsAcceptance,
  hasAcceptedCurrentInkTerms,
} from "@/lib/ink/terms-consent";

export const runtime = "nodejs";

export const GET = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;
  const [descriptor, acceptance, accepted] = await Promise.all([
    Promise.resolve(currentInkTermsDescriptor()),
    getInkTermsAcceptance(user.id),
    hasAcceptedCurrentInkTerms(user.id),
  ]);
  return NextResponse.json({
    ...descriptor,
    accepted,
    acceptedAt: accepted ? acceptance?.acceptedAt || null : null,
  });
});

export const POST = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Review and accept the current AI Ink Terms." },
      { status: 400 },
    );
  }
  if (body.accept !== true) {
    return NextResponse.json(
      { error: "An explicit acceptance is required before analysis." },
      { status: 400 },
    );
  }
  if (
    typeof body.version !== "string" ||
    typeof body.contentHash !== "string" ||
    body.contentHash.length !== 64
  ) {
    return NextResponse.json(
      { error: "The terms version could not be verified. Reload and try again." },
      { status: 409 },
    );
  }
  const acceptance = await acceptCurrentInkTerms(
    access.user!.id,
    body.version,
    body.contentHash,
  );
  if (!acceptance) {
    return NextResponse.json(
      {
        error: "These terms have changed. Review the current version before accepting.",
        code: "INK_TERMS_VERSION_CHANGED",
        ...currentInkTermsDescriptor(),
      },
      { status: 409 },
    );
  }
  return NextResponse.json({
    ...currentInkTermsDescriptor(),
    accepted: true,
    acceptedAt: acceptance.acceptedAt,
  });
});
