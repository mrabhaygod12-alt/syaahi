import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import {
  INK_BATCH_ITEM_COST,
  inkAccessError,
  inkAccount,
  reserveInkCredits,
} from "@/lib/ink/access";
import { rateLimit } from "@/lib/ratelimit";
import { getBatchJob, listBatchJobs, saveBatchJob } from "@/lib/ink/store";
import {
  createInitialBatchJob,
  loadReferenceSources,
  MAX_BATCH_ITEMS,
  MAX_BATCH_SOURCES,
  resolveInkFileType,
  runBatchJob,
  type BatchInputItem,
  type BatchSourceOptions,
} from "@/lib/ink/batch";
import type { DialectProfile } from "@/lib/ink/types";
import { hasAcceptedCurrentInkTerms } from "@/lib/ink/terms-consent";

export const runtime = "nodejs";
export const maxDuration = 60;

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

function normalizeStringArray(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .slice(0, max);
}

export const GET = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    const batch = await getBatchJob(user.id, id);
    if (!batch) {
      return NextResponse.json(
        { error: "Unknown batch job." },
        { status: 404 },
      );
    }
    return NextResponse.json({ batch });
  }

  const batches = await listBatchJobs(user.id, 30);
  if (!batches.length) {
    const planCheck = await inkAccessError(user, true, 1);
    if (planCheck) return planCheck;
  }

  return NextResponse.json({
    batches,
    limits: {
      maxItems: MAX_BATCH_ITEMS,
      costPerItem: INK_BATCH_ITEM_COST,
    },
  });
});

export const POST = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req, false);
  if (access.response) return access.response;
  const user = access.user!;

  if (!(await hasAcceptedCurrentInkTerms(user.id))) {
    return NextResponse.json(
      {
        error: "Review and accept the current AI Ink Terms before starting a batch analysis.",
        code: "INK_TERMS_REQUIRED",
      },
      { status: 428 },
    );
  }

  const limited = await rateLimit(req, "ink-batch", 6, 3600000);
  if (limited) return limited;

  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  const url = new URL(req.url);
  let waitForCompletion = url.searchParams.get("wait") === "1";

  let batchTitle = "";
  let options: BatchSourceOptions = {};
  const inputs: BatchInputItem[] = [];

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json(
        { error: "Upload files or provide batch items in form data." },
        { status: 400 },
      );
    }

    const rawOptions = form.get("options");
    let parsedOptions: Record<string, unknown> = {};
    if (typeof rawOptions === "string" && rawOptions.trim()) {
      try {
        const parsed = JSON.parse(rawOptions);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedOptions = parsed as Record<string, unknown>;
        }
      } catch {
        return NextResponse.json(
          { error: "Invalid batch options JSON." },
          { status: 400 },
        );
      }
    }

    batchTitle = String(
      form.get("title") || parsedOptions.title || "",
    ).trim();
    if (form.get("wait") === "1" || parsedOptions.wait === true) {
      waitForCompletion = true;
    }

    options = {
      allowWeb:
        form.get("allowWeb") === "true" || parsedOptions.allowWeb === true,
      useIndex:
        form.get("useIndex") === "true" || parsedOptions.useIndex === true,
      verifyScholarly:
        form.get("verifyScholarly") === "true" ||
        parsedOptions.verifyScholarly === true,
      allowResearch:
        form.get("allowResearch") === "true" ||
        parsedOptions.allowResearch === true,
      useLlmForensic:
        parsedOptions.useLlmForensic === undefined
          ? form.get("useLlmForensic") === "true"
          : parsedOptions.useLlmForensic === true,
      allowExternalDetection:
        form.get("allowExternalDetection") === "true" ||
        parsedOptions.allowExternalDetection === true,
      dialect: normalizeDialect(form.get("dialect") ?? parsedOptions.dialect),
      sourceIds: normalizeStringArray(
        parsedOptions.sourceIds,
        MAX_BATCH_SOURCES,
      ),
      lessonIds: normalizeStringArray(
        parsedOptions.lessonIds,
        MAX_BATCH_SOURCES,
      ),
    };

    const rawFiles = [...form.getAll("files"), ...form.getAll("file")].filter(
      (f): f is File => f instanceof File,
    );

    const rawItemsField = form.get("items");
    let textItems: Array<Record<string, unknown>> = [];
    if (typeof rawItemsField === "string" && rawItemsField.trim()) {
      try {
        const parsed = JSON.parse(rawItemsField);
        if (Array.isArray(parsed)) textItems = parsed;
      } catch {
        return NextResponse.json(
          { error: "Invalid batch items JSON." },
          { status: 400 },
        );
      }
    }

    if (rawFiles.length + textItems.length === 0) {
      return NextResponse.json(
        { error: "Upload at least 1 document or text item to scan." },
        { status: 400 },
      );
    }
    if (rawFiles.length + textItems.length > MAX_BATCH_ITEMS) {
      return NextResponse.json(
        { error: `Up to ${MAX_BATCH_ITEMS} items are supported per batch.` },
        { status: 400 },
      );
    }

    for (const file of rawFiles) {
      const fileType = resolveInkFileType(file.name);
      if (fileType === "unknown") {
        return NextResponse.json(
          {
            error: `Unsupported file "${file.name.slice(0, 60)}". Upload PDF, DOCX, TXT, MD, or TEX files.`,
          },
          { status: 400 },
        );
      }
      if (file.size > 10 * 1024 * 1024) {
        return NextResponse.json(
          { error: `"${file.name.slice(0, 60)}" exceeds the 10 MB limit.` },
          { status: 413 },
        );
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      inputs.push({
        kind: "file",
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 160) || file.name,
        fileName: file.name.slice(0, 160),
        fileType,
        byteSize: file.size,
        bytes,
      });
    }

    for (let i = 0; i < textItems.length; i++) {
      const row = textItems[i];
      if (!row || typeof row !== "object" || typeof row.text !== "string") {
        return NextResponse.json(
          { error: `Batch item ${i + 1} must include text.` },
          { status: 400 },
        );
      }
      const title =
        typeof row.title === "string" && row.title.trim()
          ? row.title.trim()
          : `Submission ${inputs.length + 1}`;
      inputs.push({
        kind: "text",
        title,
        fileName:
          typeof row.fileName === "string" && row.fileName.trim()
            ? row.fileName.trim().slice(0, 160)
            : `${title}.txt`,
        text: row.text,
        fileType: "paste",
        byteSize: Buffer.byteLength(row.text, "utf8"),
      });
    }
  } else {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Provide a JSON batch payload or multipart form data." },
        { status: 400 },
      );
    }
    if (body.wait === true) waitForCompletion = true;
    batchTitle = typeof body.title === "string" ? body.title.trim() : "";

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: "Include 1–20 items in the batch." },
        { status: 400 },
      );
    }
    if (rawItems.length > MAX_BATCH_ITEMS) {
      return NextResponse.json(
        { error: `Up to ${MAX_BATCH_ITEMS} items are supported per batch.` },
        { status: 400 },
      );
    }

    options = {
      allowWeb: body.allowWeb === true,
      useIndex: body.useIndex === true,
      verifyScholarly: body.verifyScholarly === true,
      allowResearch: body.allowResearch === true,
      useLlmForensic: body.useLlmForensic === true,
      allowExternalDetection: body.allowExternalDetection === true,
      dialect: normalizeDialect(body.dialect),
      sourceIds: normalizeStringArray(body.sourceIds, MAX_BATCH_SOURCES),
      lessonIds: normalizeStringArray(body.lessonIds, MAX_BATCH_SOURCES),
    };

    for (let i = 0; i < rawItems.length; i++) {
      const row = rawItems[i];
      if (
        !row ||
        typeof row !== "object" ||
        Array.isArray(row) ||
        typeof row.text !== "string"
      ) {
        return NextResponse.json(
          { error: `Item ${i + 1} must provide a text string.` },
          { status: 400 },
        );
      }
      const title =
        typeof row.title === "string" && row.title.trim()
          ? row.title.trim()
          : `Submission ${i + 1}`;
      inputs.push({
        kind: "text",
        title,
        fileName:
          typeof row.fileName === "string" && row.fileName.trim()
            ? row.fileName.trim().slice(0, 160)
            : `${title}.txt`,
        text: row.text,
        fileType:
          typeof row.fileType === "string"
            ? resolveInkFileType(`a.${row.fileType}`) === "unknown"
              ? "paste"
              : resolveInkFileType(`a.${row.fileType}`)
            : "paste",
        byteSize: Buffer.byteLength(row.text, "utf8"),
        documentMeta:
          row.documentMeta && typeof row.documentMeta === "object"
            ? row.documentMeta
            : undefined,
      });
    }
  }

  const requiredCost = inputs.length * INK_BATCH_ITEM_COST;
  const planCheck = await inkAccessError(user, true, requiredCost);
  if (planCheck) return planCheck;

  const baseSources = await loadReferenceSources(user.id, {
    sourceIds: options.sourceIds,
    lessonIds: options.lessonIds,
  });

  let creditSpend: {
    charged: number;
    remaining: number | null;
    mode: "plan" | "credits";
  };
  try {
    creditSpend = await reserveInkCredits(user.id, requiredCost);
  } catch {
    return NextResponse.json(
      {
        error: `This batch requires ${requiredCost} credits or an active plan.`,
        code: "INK_PLAN_REQUIRED",
        requiredCredits: requiredCost,
      },
      { status: 402 },
    );
  }

  const initial = createInitialBatchJob({
    owner: user.id,
    title: batchTitle || `Batch scan (${inputs.length} files)`,
    inputs,
    options,
  });
  await saveBatchJob(user.id, initial);

  const task = runBatchJob({
    batch: initial,
    inputs,
    baseSources,
    options,
    chargedCredits: creditSpend.charged,
  });

  if (waitForCompletion) {
    const completed = await task;
    return NextResponse.json({
      batch: completed,
      creditsCharged: creditSpend.charged,
    });
  }

  void task.catch((err) => {
    console.error("Ink batch background failure", err instanceof Error ? err.name : "unknown");
  });

  return NextResponse.json(
    {
      batch: initial,
      creditsCharged: creditSpend.charged,
      creditsRemaining: creditSpend.remaining,
    },
    { status: 202 },
  );
});
