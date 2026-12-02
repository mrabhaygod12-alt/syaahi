import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { inkAccessError, inkAccount } from "@/lib/ink/access";
import { rateLimit } from "@/lib/ratelimit";
import {
  getReport,
  getShareVerificationByReport,
  revokeShareVerification,
  saveShareVerification,
  updateReportShareToken,
} from "@/lib/ink/store";
import type { ShareVerificationRecord } from "@/lib/ink/types";

export const runtime = "nodejs";

let ephemeralSecret: string | undefined;

function signingSecret(): string {
  const envSecret =
    process.env.SESSION_SECRET ||
    process.env.BACKEND_PROXY_SECRET ||
    process.env.RAZORPAY_KEY_SECRET;
  if (envSecret) return envSecret;
  ephemeralSecret ||= randomBytes(32).toString("hex");
  return ephemeralSecret;
}

function createSignedShareToken(reportId: string): string {
  const nonce = randomBytes(18).toString("base64url");
  const sig = createHmac("sha256", signingSecret())
    .update(`${reportId}:${nonce}`)
    .digest("base64url")
    .slice(0, 16);
  return `${nonce}.${sig}`;
}

function sanitizeExcerpt(reportText: string, aiSentences?: Array<{ text: string; aiProbability: number }>): string {
  let raw = "";
  if (aiSentences?.length) {
    const top = [...aiSentences]
      .sort((a, b) => b.aiProbability - a.aiProbability)
      .slice(0, 2)
      .map((s) => s.text.trim())
      .filter(Boolean);
    raw = top.join(" … ");
  }
  if (!raw) {
    raw = reportText.slice(0, 480).trim();
  }
  return raw
    .slice(0, 520)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/(?:\+?\d[\d\s\-().]{8,}\d)/g, "[redacted-number]");
}

function publicSharePayload(record: ShareVerificationRecord) {
  const { owner: _owner, ...rest } = record;
  return rest;
}

export const POST = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  const limited = await rateLimit(req, "ink-share", 30, 3600000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.reportId !== "string" ||
    !body.reportId.trim() ||
    body.reportId.length > 120
  ) {
    return NextResponse.json(
      { error: "Provide a valid reportId to share." },
      { status: 400 },
    );
  }

  const reportId = body.reportId.trim();
  const includeExcerpt = body.includeExcerpt === true;
  const report = await getReport(user.id, reportId);

  if (!report) {
    const planCheck = await inkAccessError(user, true, 1);
    if (planCheck) return planCheck;
    return NextResponse.json({ error: "Unknown report." }, { status: 404 });
  }

  const existing = await getShareVerificationByReport(user.id, report.id);
  if (existing && Boolean(existing.includeExcerpt) === includeExcerpt) {
    if (report.shareToken !== existing.shareToken) {
      await updateReportShareToken(user.id, report.id, existing.shareToken);
    }
    return NextResponse.json({
      share: publicSharePayload(existing),
      verifyUrl: `/ink/verify/${existing.shareToken}`,
    });
  }

  const shareToken = existing?.shareToken || createSignedShareToken(report.id);
  const shareId = existing?.id || `ink-share-${randomUUID()}`;
  const now = new Date().toISOString();
  const textSha256 = createHash("sha256").update(report.text).digest("hex");

  const shareRecord: ShareVerificationRecord = {
    id: shareId,
    shareToken,
    reportId: report.id,
    owner: user.id,
    title: report.title,
    createdAt: existing?.createdAt || now,
    reportCreatedAt: report.createdAt,
    expiresAt: null,
    revoked: false,
    methodVersion: report.methodVersion || "ink-evidence-2",
    textSha256,
    words: report.words,
    characters: report.characters,
    similarityCoverage: Math.round(report.match.coverage * 1000) / 10,
    comparedSources: report.comparedSources,
    matchingSources: report.match.sourceCount,
    citationsScore: report.citations.score,
    integrityFlagsCount: report.integrity?.flags?.length ?? 0,
    styleFootprint: report.style.footprint,
    styleBand: report.style.band,
    ...(report.ai
      ? {
          ai: {
            version: report.ai.version,
            overallScore: report.ai.overallScore,
            confidenceInterval: report.ai.confidenceInterval,
            band: report.ai.band,
            verdictLabel: report.ai.verdictLabel,
            summary: report.ai.summary,
            dialectDetected: report.ai.dialectDetected,
            detectorTier: report.ai.detectorTier,
          },
        }
      : {}),
    ...(report.documentMeta ? { documentMeta: report.documentMeta } : {}),
    includeExcerpt,
    ...(includeExcerpt
      ? { excerpt: sanitizeExcerpt(report.text, report.ai?.sentences) }
      : {}),
    disclaimer:
      "Verified AI Ink integrity snapshot. Probabilistic AI-authorship and text-similarity signals require human editorial judgement and do not constitute standalone proof of misconduct.",
  };

  await saveShareVerification(user.id, shareRecord);
  await updateReportShareToken(user.id, report.id, shareToken);

  return NextResponse.json({
    share: publicSharePayload(shareRecord),
    verifyUrl: `/ink/verify/${shareToken}`,
  });
});

export const DELETE = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  const limited = await rateLimit(req, "ink-share", 30, 3600000);
  if (limited) return limited;

  const params = new URL(req.url).searchParams;
  let reportId = params.get("reportId") || params.get("id") || "";
  if (!reportId) {
    const body = await req.json().catch(() => null);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      reportId = String(body.reportId || body.id || "");
    }
  }
  reportId = reportId.trim();
  if (!reportId || reportId.length > 120) {
    return NextResponse.json(
      { error: "Provide reportId to revoke." },
      { status: 400 },
    );
  }

  const report = await getReport(user.id, reportId);
  const revoked = await revokeShareVerification(user.id, reportId);
  if (!report && !revoked) {
    return NextResponse.json({ error: "Unknown report." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, revoked: true });
});
