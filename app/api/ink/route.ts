import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import {
  hasInkPlan,
  INK_BATCH_ITEM_COST,
  INK_SCAN_COST,
  inkAccessError,
  inkAccount,
  inkEntitled,
  refundInkCredits,
  reserveInkCredits,
} from "@/lib/ink/access";
import { balance } from "@/lib/credits/store";
import { rateLimit } from "@/lib/ratelimit";
import { analyse, type AnalyseInput } from "@/lib/ink/analyse";
import {
  deleteReport,
  getReport,
  listReportsPage,
  reportId,
  reportSummary,
  saveReport,
} from "@/lib/ink/store";
import { loadReferenceSources } from "@/lib/ink/batch";
import { querySourceIndex } from "@/lib/ink/source-index";
import { hasAcceptedCurrentInkTerms } from "@/lib/ink/terms-consent";
import { InputValidationError } from "@/lib/security/validation";
import type { DialectProfile, DocumentExtractionMeta } from "@/lib/ink/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/** How many integrity runs a user may start per hour. */
const RUNS_PER_HOUR = 12;
/** How many uploaded reference sources a single run may include. */
const MAX_SOURCES = 10;

const VALID_DIALECTS = new Set<DialectProfile>([
  "auto",
  "academic",
  "general",
  "esl",
  "hinglish",
  "technical",
]);

function normalizeDialect(raw: unknown): DialectProfile {
  return typeof raw === "string" && VALID_DIALECTS.has(raw as DialectProfile)
    ? (raw as DialectProfile)
    : "auto";
}

function sanitizeDocumentMeta(raw: unknown): DocumentExtractionMeta | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.fileName !== "string" || typeof obj.fileType !== "string") {
    return undefined;
  }
  const allowedTypes = new Set([
    "pdf",
    "docx",
    "pptx",
    "txt",
    "md",
    "tex",
    "paste",
    "unknown",
  ]);
  const fileType = allowedTypes.has(obj.fileType)
    ? (obj.fileType as DocumentExtractionMeta["fileType"])
    : "unknown";
  return {
    fileName: obj.fileName.slice(0, 160),
    fileType,
    byteSize:
      typeof obj.byteSize === "number" && Number.isFinite(obj.byteSize)
        ? Math.max(0, Math.floor(obj.byteSize))
        : 0,
    pageCount:
      typeof obj.pageCount === "number" && Number.isInteger(obj.pageCount)
        ? obj.pageCount
        : null,
    wordCount:
      typeof obj.wordCount === "number" && Number.isFinite(obj.wordCount)
        ? Math.max(0, Math.floor(obj.wordCount))
        : 0,
    charCount:
      typeof obj.charCount === "number" && Number.isFinite(obj.charCount)
        ? Math.max(0, Math.floor(obj.charCount))
        : undefined,
    encoding:
      typeof obj.encoding === "string" ? obj.encoding.slice(0, 40) : undefined,
    truncated: obj.truncated === true,
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings
          .filter((w): w is string => typeof w === "string")
          .slice(0, 20)
          .map((w) => w.slice(0, 240))
      : [],
  };
}

async function handleGET(req: NextRequest) {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;
  const params = new URL(req.url).searchParams;

  if (params.has("access")) {
    const [planAccess, credits, searchConfigured] = await Promise.all([
      hasInkPlan(user.id),
      balance(user.id),
      (await import("@/lib/ink/search")).searchConfigured(),
    ]);
    const entitled = planAccess || credits >= 1;
    return NextResponse.json({
      entitled,
      planAccess,
      credits,
      scanCost: INK_SCAN_COST,
      batchCostPerFile: INK_BATCH_ITEM_COST,
      workspace: user.workspace || "student",
      searchConfigured,
    });
  }

  const id = params.get("id");
  if (id) {
    const report = await getReport(user.id, id);
    if (!report) {
      const planCheck = await inkAccessError(user, true, 1);
      if (planCheck) return planCheck;
      return NextResponse.json({ error: "Unknown report." }, { status: 404 });
    }
    return NextResponse.json({ report });
  }

  const rawPage = Number(params.get("page") || "1");
  const rawLimit = Number(params.get("limit") || "20");
  const paged = await listReportsPage(user.id, {
    page: Number.isFinite(rawPage) ? rawPage : 1,
    limit: Number.isFinite(rawLimit) ? rawLimit : 20,
    band: params.get("band") || "all",
    q: params.get("q") || params.get("search") || "",
    sort: params.get("sort") || "newest",
  });

  if (paged.total === 0 && !(await inkEntitled(user, 1))) {
    const planCheck = await inkAccessError(user, true, 1);
    if (planCheck) return planCheck;
  }

  return NextResponse.json({
    reports: paged.items,
    total: paged.total,
    page: paged.page,
    totalPages: paged.totalPages,
    limits: { runsPerHour: RUNS_PER_HOUR, maxSources: MAX_SOURCES },
  });
}

async function handlePOST(req: NextRequest) {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Provide a JSON object." },
      { status: 400 },
    );
  }

  const action = String(body.action || "analyse");

  if (action === "analyse") {
    if (!(await hasAcceptedCurrentInkTerms(user.id))) {
      return NextResponse.json(
        {
          error: "Review and accept the current AI Ink Terms before starting an analysis.",
          code: "INK_TERMS_REQUIRED",
        },
        { status: 428 },
      );
    }
    const denied = await rateLimit(req, "ink", RUNS_PER_HOUR, 3600000);
    if (denied) return denied;

    const cleanRequestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : undefined;

    if (cleanRequestId) {
      const existing = await getReport(
        user.id,
        reportId(user.id, cleanRequestId),
      );
      if (existing) {
        return NextResponse.json({
          report: existing,
          summary: reportSummary(existing),
          replayed: true,
        });
      }
    }

    const planCheck = await inkAccessError(user, true, INK_SCAN_COST);
    if (planCheck) return planCheck;

    const text = typeof body.text === "string" ? body.text : "";
    if (!text.trim()) {
      return NextResponse.json(
        { error: "Paste the text you want checked." },
        { status: 400 },
      );
    }

    if (text.trim().length < 200 || text.length > 120000) {
      return NextResponse.json(
        { error: "Use 200–120,000 characters per check." },
        { status: 400 },
      );
    }

    const sourceIds: string[] = Array.isArray(body.sourceIds)
      ? body.sourceIds
          .filter((x: unknown): x is string => typeof x === "string")
          .slice(0, MAX_SOURCES)
      : [];
    const lessonIds: string[] = Array.isArray(body.lessonIds)
      ? body.lessonIds
          .filter((x: unknown): x is string => typeof x === "string")
          .slice(0, MAX_SOURCES)
      : [];

    const sources =
      sourceIds.length || lessonIds.length
        ? await loadReferenceSources(user.id, { sourceIds, lessonIds })
        : [];

    if (typeof body.referenceText === "string" && body.referenceText.trim()) {
      if (body.referenceText.length > 60000) {
        throw new InputValidationError(
          "Keep a pasted reference under 60,000 characters.",
        );
      }
      sources.push({
        id: "pasted-reference",
        title: "Your pasted reference",
        kind: "upload",
        scope: "supplied-text",
        text: body.referenceText,
      });
    }

    const indexed =
      body.useIndex === true
        ? await querySourceIndex(
            user.id,
            text,
            Math.max(0, MAX_SOURCES - sources.length),
          )
        : undefined;

    const dialect = normalizeDialect(body.dialect);
    const useLlmForensic = body.useLlmForensic === true;
    const allowExternalDetection = body.allowExternalDetection === true;
    const documentMeta = sanitizeDocumentMeta(body.documentMeta);

    let creditSpend: {
      charged: number;
      remaining: number | null;
      mode: "plan" | "credits";
    };
    try {
      creditSpend = await reserveInkCredits(user.id, INK_SCAN_COST);
    } catch {
      return NextResponse.json(
        {
          error: `AI Ink requires an active plan, a purchased pack, or at least ${INK_SCAN_COST} credits.`,
          code: "INK_PLAN_REQUIRED",
          requiredCredits: INK_SCAN_COST,
        },
        { status: 402 },
      );
    }

    try {
      const analysePayload: AnalyseInput & {
        dialect?: DialectProfile;
        useLlmForensic?: boolean;
        allowExternalDetection?: boolean;
        documentMeta?: DocumentExtractionMeta;
      } = {
        text,
        sources: [...sources, ...(indexed?.sources || [])],
        // Sending unpublished excerpts to search requires an explicit opt-in.
        allowWeb: body.allowWeb === true,
        verifyScholarly: body.verifyScholarly === true,
        allowResearch: body.allowResearch === true,
        indexTrace: indexed?.trace,
        dialect,
        useLlmForensic,
        allowExternalDetection,
        documentMeta,
      };

      const analysis = await analyse(analysePayload);
      const report = await saveReport({
        owner: user.id,
        title:
          typeof body.title === "string" && body.title.trim()
            ? body.title
            : documentMeta?.fileName || "Untitled submission",
        analysis,
        requestId: cleanRequestId,
      });

      return NextResponse.json({
        report,
        summary: reportSummary(report),
        creditsCharged: creditSpend.charged,
        creditsRemaining: creditSpend.remaining,
      });
    } catch (error) {
      if (creditSpend.charged > 0) {
        await refundInkCredits(
          user.id,
          creditSpend.charged,
          `ink-scan-refund:${cleanRequestId || randomUUID()}`,
        ).catch(() => {});
      }
      throw error;
    }
  }

  if (action === "delete") {
    const id = String(body.id || "");
    const existing = id ? await getReport(user.id, id) : null;
    if (!existing) {
      const planCheck = await inkAccessError(user, true, 1);
      if (planCheck) return planCheck;
      return NextResponse.json({ error: "Unknown report." }, { status: 404 });
    }
    await deleteReport(user.id, id);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json(
    { error: "action must be 'analyse' or 'delete'." },
    { status: 400 },
  );
}

export const GET = apiHandler(handleGET);
export const POST = apiHandler(handlePOST);
