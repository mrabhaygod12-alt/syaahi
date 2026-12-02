import { randomUUID } from "node:crypto";
import { analyse, MAX_CHARS, type AnalyseInput } from "./analyse";
import { matchSources, type SourceDocument } from "./match";
import { querySourceIndex } from "./source-index";
import { saveBatchJob, saveReport } from "./store";
import { refundInkCredits, INK_BATCH_ITEM_COST } from "./access";
import { extractPdf, ExtractionError } from "@/lib/documents/extract";
import { officeExtract } from "@/lib/intake/office";
import { wordCount } from "./text";
import { InputValidationError } from "@/lib/security/validation";
import type {
  BatchJobItem,
  BatchJobReport,
  BatchJobStatus,
  BatchJobSummaryStats,
  DialectProfile,
  DocumentExtractionMeta,
  DocumentFileType,
  DocumentScriptProfile,
} from "./types";

export const MAX_BATCH_ITEMS = 20;
export const MAX_CONCURRENT_BATCH_ITEMS = 2;
export const MAX_BATCH_SOURCES = 10;

export interface BatchCohortStats extends BatchJobSummaryStats {
  aiLikelyCount: number;
  uncertainCount: number;
  humanLikelyCount: number;
  maxSimilarity: number;
  flaggedIntegrityCount: number;
}

export interface BatchSourceOptions {
  allowWeb?: boolean;
  useIndex?: boolean;
  verifyScholarly?: boolean;
  allowResearch?: boolean;
  useLlmForensic?: boolean;
  allowExternalDetection?: boolean;
  dialect?: DialectProfile;
  sourceIds?: string[];
  lessonIds?: string[];
}

export type BatchInputItem =
  | {
      kind: "text";
      title: string;
      fileName: string;
      text: string;
      fileType?: DocumentFileType;
      byteSize?: number;
      documentMeta?: DocumentExtractionMeta;
    }
  | {
      kind: "file";
      title: string;
      fileName: string;
      fileType: DocumentFileType;
      byteSize: number;
      bytes: Uint8Array;
    };

let pdfExtractQueue: Promise<unknown> = Promise.resolve();

function runSerializedPdf<T>(fn: () => Promise<T>): Promise<T> {
  const next = pdfExtractQueue.then(fn, fn);
  pdfExtractQueue = next.catch(() => {});
  return next;
}

function hasExcessiveControlBytes(bytes: Uint8Array): boolean {
  let controls = 0;
  const sampleLen = Math.min(bytes.length, 65536);
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c) {
      controls++;
    }
  }
  return controls > 4 && controls / Math.max(1, sampleLen) > 0.01;
}

function isLikelyReadableText(text: string): boolean {
  if (!text || text.includes("\0")) return false;
  let valid = 0;
  const sample = text.slice(0, 4096);
  for (const ch of sample) {
    const cp = ch.codePointAt(0)!;
    if (
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d ||
      (cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp <= 0x9f))
    ) {
      valid++;
    }
  }
  return valid / Math.max(1, [...sample].length) >= 0.85;
}

export function decodePlainText(bytes: Uint8Array): {
  text: string;
  encoding: string;
  warnings: string[];
} {
  const warnings: string[] = [];

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary input");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-8-bom",
      warnings,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    if (bytes.length % 2 !== 0) throw new Error("Invalid UTF-16LE byte length");
    const text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    if (!isLikelyReadableText(text)) throw new Error("Binary input");
    warnings.push("Converted UTF-16LE text file to UTF-8.");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-16le",
      warnings,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    if (bytes.length % 2 !== 0) throw new Error("Invalid UTF-16BE byte length");
    const text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    if (!isLikelyReadableText(text)) throw new Error("Binary input");
    warnings.push("Converted UTF-16BE text file to UTF-8.");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-16be",
      warnings,
    };
  }

  if (bytes.length >= 4 && bytes.length % 2 === 0 && bytes.includes(0)) {
    const pairs = Math.min(bytes.length, 4096) / 2;
    let evenNulls = 0;
    let oddNulls = 0;
    for (let i = 0; i < pairs * 2; i += 2) {
      if (bytes[i] === 0) evenNulls++;
      if (bytes[i + 1] === 0) oddNulls++;
    }
    if (oddNulls / pairs >= 0.3 && evenNulls / pairs < 0.05) {
      const text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
      if (isLikelyReadableText(text)) {
        warnings.push("Detected BOM-less UTF-16LE text and converted to UTF-8.");
        return {
          text: text.replace(/\r\n?/g, "\n"),
          encoding: "utf-16le",
          warnings,
        };
      }
    } else if (evenNulls / pairs >= 0.3 && oddNulls / pairs < 0.05) {
      const text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
      if (isLikelyReadableText(text)) {
        warnings.push("Detected BOM-less UTF-16BE text and converted to UTF-8.");
        return {
          text: text.replace(/\r\n?/g, "\n"),
          encoding: "utf-16be",
          warnings,
        };
      }
    }
    throw new Error("Binary input");
  }

  if (hasExcessiveControlBytes(bytes)) {
    throw new Error("Binary input");
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary input");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-8",
      warnings,
    };
  } catch {
    let text = new TextDecoder("windows-1252", { fatal: false }).decode(bytes);
    let encoding = "windows-1252";
    if (text.includes("\ufffd")) {
      text = new TextDecoder("iso-8859-1", { fatal: false }).decode(bytes);
      encoding = "iso-8859-1";
    }
    if (text.includes("\0")) throw new Error("Binary input");
    warnings.push(
      `File was not valid UTF-8; decoded using ${encoding === "windows-1252" ? "Windows-1252" : "Latin-1"} fallback.`,
    );
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding,
      warnings,
    };
  }
}

export function detectScriptProfile(text: string): DocumentScriptProfile {
  let latin = 0;
  let devanagari = 0;
  let other = 0;
  let hasNonAscii = false;
  const limit = Math.min(text.length, 40000);
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    if (ch.charCodeAt(0) > 0x7f) hasNonAscii = true;
    if (!/\p{L}/u.test(ch)) continue;
    if (/\p{Script=Latin}/u.test(ch)) latin++;
    else if (/\p{Script=Devanagari}/u.test(ch)) devanagari++;
    else other++;
  }
  const total = latin + devanagari + other || 1;
  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  const latinRatio = round3(latin / total);
  const devanagariRatio = round3(devanagari / total);
  const otherScriptRatio = round3(other / total);
  let primaryScript: DocumentScriptProfile["primaryScript"] = "latin";
  if (
    latin > 0 &&
    devanagari > 0 &&
    latinRatio >= 0.1 &&
    devanagariRatio >= 0.1
  ) {
    primaryScript = "mixed";
  } else if (devanagari > latin && devanagari >= other) {
    primaryScript = "devanagari";
  } else if (other > latin && other > devanagari) {
    primaryScript = "other";
  } else if (latin === 0 && devanagari === 0 && other === 0) {
    primaryScript = "other";
  }
  return {
    primaryScript,
    latinRatio,
    devanagariRatio,
    otherScriptRatio,
    hasNonAscii,
  };
}

export function resolveInkFileType(fileName: string): DocumentFileType {
  const ext = fileName.split(".").pop()?.toLowerCase();
  if (
    ext === "pdf" ||
    ext === "docx" ||
    ext === "txt" ||
    ext === "md" ||
    ext === "tex"
  ) {
    return ext;
  }
  return "unknown";
}

export async function extractBatchFile(
  fileName: string,
  fileType: DocumentFileType,
  bytes: Uint8Array,
): Promise<{ text: string; meta: DocumentExtractionMeta }> {
  const safeName = fileName.slice(0, 160) || "document";
  const warnings: string[] = [];
  let pageCount: number | null = null;
  let encoding = "utf-8";
  let text = "";

  if (fileType === "pdf") {
    if (bytes.byteLength > 10 * 1024 * 1024) {
      throw new Error("PDF exceeds the 10 MB limit.");
    }
    const parsed = await runSerializedPdf(async () => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await extractPdf(bytes, {
            timeoutMs: 40000,
            maxCharacters: MAX_CHARS,
          });
        } catch (err) {
          lastErr = err;
          if (err instanceof ExtractionError && err.status === 503) {
            await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    });
    text = parsed.pages
      .map((p) => p.text)
      .filter(Boolean)
      .join("\n\n");
    pageCount = parsed.pageCount;
    warnings.push(...parsed.warnings);
  } else if (fileType === "docx") {
    if (bytes.byteLength > 10 * 1024 * 1024) {
      throw new Error("DOCX exceeds the 10 MB limit.");
    }
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) {
      throw new Error("Invalid DOCX archive.");
    }
    const extracted = await officeExtract(buf, "docx", {
      maxText: MAX_CHARS,
      rejectTruncation: true,
    });
    text = extracted.text;
    warnings.push(...extracted.warnings);
  } else if (fileType === "txt" || fileType === "md" || fileType === "tex") {
    if (bytes.byteLength > 500000) {
      throw new Error("Text files must be under 500 KB.");
    }
    const decoded = decodePlainText(bytes);
    text = decoded.text;
    encoding = decoded.encoding;
    warnings.push(...decoded.warnings);
  } else {
    throw new Error("Unsupported file type. Use PDF, DOCX, TXT, MD, or TEX.");
  }

  if (text.trim().length < 200 || text.length > MAX_CHARS) {
    throw new Error(
      "Document must contain 200–120,000 readable characters after extraction.",
    );
  }

  const meta: DocumentExtractionMeta = {
    fileName: safeName,
    fileType,
    byteSize: bytes.byteLength,
    pageCount,
    wordCount: wordCount(text),
    charCount: text.length,
    encoding,
    truncated: false,
    scriptProfile: detectScriptProfile(text),
    warnings,
  };

  return { text, meta };
}

/**
 * Shared loader for owned StudyDocuments (`originalPages` preferred over overlapping chunks)
 * and owned Lesson notes (`jobs`).
 */
export async function loadReferenceSources(
  owner: string,
  options: {
    sourceIds?: string[];
    lessonIds?: string[];
  },
): Promise<SourceDocument[]> {
  const out: SourceDocument[] = [];
  const sourceIds = (options.sourceIds || []).slice(0, MAX_BATCH_SOURCES);
  const lessonIds = (options.lessonIds || []).slice(
    0,
    Math.max(0, MAX_BATCH_SOURCES - sourceIds.length),
  );

  if (sourceIds.length) {
    const { getDocument } = await import("@/lib/documents/store");
    for (const id of sourceIds) {
      try {
        const doc = await getDocument(owner, id);
        if (!doc) {
          throw new Error(
            "An attached source is unavailable. Remove it and retry.",
          );
        }
        const text = doc.originalPages?.length
          ? doc.originalPages
              .map((p) => p.text)
              .filter(Boolean)
              .join("\n\n")
              .slice(0, 60000)
          : (doc.chunks || [])
              .map((c) => c.text)
              .join("\n")
              .slice(0, 60000);
        if (text.trim().length < 200) continue;
        out.push({
          id: `upload-${doc.id}`,
          title: doc.name || "Uploaded source",
          kind: "upload",
          scope: doc.originalPages?.length ? "page-text" : "supplied-text",
          text,
          retrievedAt: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InputValidationError) throw err;
        throw new InputValidationError(
          "An attached source could not be loaded. Remove it and retry.",
        );
      }
    }
  }

  if (lessonIds.length) {
    const { getJob } = await import("@/lib/jobs/store");
    for (const id of lessonIds) {
      try {
        const job = await getJob(id);
        if (!job || job.user !== owner) {
          throw new Error("An attached lesson is unavailable.");
        }
        const text = (job.pages || [])
          .map((p) => (p.topic ? `${p.topic}\n\n${p.markdown}` : p.markdown))
          .filter(Boolean)
          .join("\n\n")
          .slice(0, 60000);
        if (text.trim().length < 200) continue;
        out.push({
          id: `lesson-${job.id}`,
          title: job.title || job.topics?.[0] || "Saved lesson notes",
          kind: "upload",
          scope: "supplied-text",
          text,
          retrievedAt: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InputValidationError) throw err;
        throw new InputValidationError(
          "An attached lesson could not be loaded. Remove it and retry.",
        );
      }
    }
  }

  return out;
}

export function computeBatchSummary(items: BatchJobItem[]): BatchCohortStats {
  const completed = items.filter((i) => i.status === "completed");
  const processing = items.filter(
    (i) => i.status === "extracting" || i.status === "analysing",
  );
  const queued = items.filter((i) => i.status === "queued");
  const failed = items.filter(
    (i) => i.status === "failed" || i.status === "skipped",
  );

  const sims = completed
    .map((i) => i.similarityScore)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const avgSimilarity = sims.length
    ? Math.round((sims.reduce((a, b) => a + b, 0) / sims.length) * 10) / 10
    : 0;
  const maxSimilarity = sims.length ? Math.max(...sims) : 0;

  const aiScores = completed
    .map((i) => i.aiScore)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const avgAiScore = aiScores.length
    ? Math.round((aiScores.reduce((a, b) => a + b, 0) / aiScores.length) * 10) /
      10
    : null;

  const aiLikelyCount = completed.filter(
    (i) =>
      i.aiBand === "ai-likely" ||
      (typeof i.aiScore === "number" && i.aiScore >= 65),
  ).length;
  const uncertainCount = completed.filter(
    (i) =>
      i.aiBand === "uncertain" ||
      (typeof i.aiScore === "number" && i.aiScore >= 35 && i.aiScore < 65),
  ).length;
  const humanLikelyCount = completed.filter(
    (i) =>
      i.aiBand === "human-likely" ||
      (typeof i.aiScore === "number" && i.aiScore < 35),
  ).length;

  const highRiskCount = completed.filter(
    (i) =>
      i.aiBand === "ai-likely" ||
      (typeof i.aiScore === "number" && i.aiScore >= 65) ||
      i.styleBand === "elevated" ||
      (typeof i.similarityScore === "number" && i.similarityScore >= 35),
  ).length;

  const flaggedIntegrityCount = completed.filter(
    (i) => (i.integrityFlags || 0) > 0,
  ).length;

  const totalWords = completed.reduce((sum, i) => sum + (i.words || 0), 0);

  return {
    total: items.length,
    queued: queued.length,
    processing: processing.length,
    completed: completed.length,
    failed: failed.length,
    avgSimilarity,
    avgAiScore,
    highRiskCount,
    totalWords,
    aiLikelyCount,
    uncertainCount,
    humanLikelyCount,
    maxSimilarity,
    flaggedIntegrityCount,
  };
}

function computeCrossSubmissionOverlaps(
  texts: Array<{ id: string; title: string; text: string }>,
): NonNullable<BatchJobReport["crossSubmissionOverlaps"]> {
  if (texts.length < 2) return [];
  const overlaps: NonNullable<BatchJobReport["crossSubmissionOverlaps"]> = [];
  for (let i = 0; i < texts.length; i++) {
    const a = texts[i];
    if (a.text.trim().length < 200) continue;
    const peers: SourceDocument[] = texts
      .slice(i + 1)
      .filter((b) => b.text.trim().length >= 200)
      .map((b) => ({
        id: b.id,
        title: b.title,
        kind: "upload",
        scope: "supplied-text",
        text: b.text,
      }));
    if (!peers.length) continue;
    const matched = matchSources(a.text, peers);
    for (const src of matched.sources) {
      if (src.matchedWords < 12) continue;
      overlaps.push({
        itemAId: a.id,
        itemBId: src.source.id,
        titleA: a.title,
        titleB: src.source.title,
        overlapRatio: Math.round(src.coverage * 1000) / 1000,
        matchedWords: src.matchedWords,
      });
    }
  }
  return overlaps
    .sort((x, y) => y.overlapRatio - x.overlapRatio)
    .slice(0, 30);
}

export function createInitialBatchJob(params: {
  owner: string;
  title: string;
  inputs: BatchInputItem[];
  options: BatchSourceOptions;
}): BatchJobReport {
  const now = new Date().toISOString();
  const id = `ink-batch-${randomUUID()}`;
  const dialect: DialectProfile = params.options.dialect || "auto";
  const items: BatchJobItem[] = params.inputs.map((entry, index) => ({
    id: `item-${index + 1}-${randomUUID().slice(0, 8)}`,
    index,
    fileName: entry.fileName.slice(0, 160),
    title: (entry.title || entry.fileName || `Document ${index + 1}`).slice(
      0,
      160,
    ),
    fileType:
      entry.kind === "file" ? entry.fileType : entry.fileType || "paste",
    byteSize: entry.byteSize,
    status: "queued",
    ...(entry.kind === "text" && entry.documentMeta
      ? { documentMeta: entry.documentMeta }
      : {}),
  }));

  return {
    id,
    owner: params.owner,
    kind: "ink-batch",
    title: params.title.trim().slice(0, 160) || `Batch scan (${items.length})`,
    status: "processing",
    dialect,
    createdAt: now,
    updatedAt: now,
    options: {
      allowWeb: params.options.allowWeb === true,
      useIndex: params.options.useIndex === true,
      verifyScholarly: params.options.verifyScholarly === true,
      allowResearch: params.options.allowResearch === true,
      useLlmForensic: params.options.useLlmForensic === true,
      allowExternalDetection: params.options.allowExternalDetection === true,
      dialect,
      sourceIds: params.options.sourceIds?.slice(0, MAX_BATCH_SOURCES),
    },
    items,
    summary: computeBatchSummary(items),
  };
}

export async function runBatchJob(params: {
  batch: BatchJobReport;
  inputs: BatchInputItem[];
  baseSources: SourceDocument[];
  options: BatchSourceOptions;
  chargedCredits?: number;
}): Promise<BatchJobReport> {
  const { batch, inputs, baseSources, options } = params;
  const items = batch.items.map((item) => ({ ...item }));
  const completedTexts: Array<{ id: string; title: string; text: string }> = [];

  // Serialize persistence mutations across concurrent workers so progress updates never overwrite each other.
  let persistChain: Promise<void> = Promise.resolve();
  const persistSnapshot = (
    statusOverride?: BatchJobStatus,
    completedAt?: string,
    overlaps?: BatchJobReport["crossSubmissionOverlaps"],
  ) => {
    const jobSnapshot: BatchJobReport = {
      ...batch,
      status: statusOverride || batch.status,
      updatedAt: new Date().toISOString(),
      ...(completedAt ? { completedAt } : {}),
      ...(overlaps ? { crossSubmissionOverlaps: overlaps } : {}),
      items: items.map((i) => ({ ...i })),
      summary: computeBatchSummary(items),
    };
    persistChain = persistChain.then(async () => {
      await saveBatchJob(batch.owner, jobSnapshot);
    });
    return persistChain;
  };

  let cursor = 0;
  const workerCount = Math.min(MAX_CONCURRENT_BATCH_ITEMS, inputs.length);

  const worker = async () => {
    for (;;) {
      const idx = cursor++;
      if (idx >= inputs.length) break;
      const input = inputs[idx];
      const item = items[idx];

      try {
        let text = "";
        let meta: DocumentExtractionMeta | undefined =
          input.kind === "text" ? input.documentMeta : undefined;

        if (input.kind === "file") {
          item.status = "extracting";
          item.startedAt = new Date().toISOString();
          await persistSnapshot("processing");
          const extracted = await extractBatchFile(
            input.fileName,
            input.fileType,
            input.bytes,
          );
          text = extracted.text;
          meta = extracted.meta;
          item.documentMeta = meta;
        } else {
          item.startedAt = new Date().toISOString();
          text = input.text;
          if (!meta) {
            meta = {
              fileName: input.fileName,
              fileType: input.fileType || "paste",
              byteSize: input.byteSize ?? Buffer.byteLength(text, "utf8"),
              pageCount: null,
              wordCount: wordCount(text),
              charCount: text.length,
              encoding: "utf-8",
              truncated: false,
              scriptProfile: detectScriptProfile(text),
              warnings: [],
            };
            item.documentMeta = meta;
          }
        }

        const trimmed = text.trim();
        if (trimmed.length < 200 || text.length > MAX_CHARS) {
          throw new Error(
            "Submission must contain 200–120,000 characters for analysis.",
          );
        }

        item.status = "analysing";
        item.words = wordCount(text);
        item.characters = text.length;
        await persistSnapshot("processing");

        const indexed =
          options.useIndex === true
            ? await querySourceIndex(
                batch.owner,
                text,
                Math.max(0, MAX_BATCH_SOURCES - baseSources.length),
              )
            : undefined;

        const analysePayload: AnalyseInput & {
          dialect?: DialectProfile;
          useLlmForensic?: boolean;
          allowExternalDetection?: boolean;
          documentMeta?: DocumentExtractionMeta;
        } = {
          text,
          sources: [...baseSources, ...(indexed?.sources || [])],
          allowWeb: options.allowWeb === true,
          verifyScholarly: options.verifyScholarly === true,
          allowResearch: options.allowResearch === true,
          indexTrace: indexed?.trace,
          dialect: options.dialect || "auto",
          useLlmForensic: options.useLlmForensic,
          allowExternalDetection: options.allowExternalDetection === true,
          documentMeta: meta,
        };

        const analysis = await analyse(analysePayload);
        const report = await saveReport({
          owner: batch.owner,
          title: item.title,
          analysis,
          requestId: `${batch.id}:${item.id}`,
        });

        item.status = "completed";
        item.reportId = report.id;
        item.words = report.words;
        item.characters = report.characters;
        item.similarityScore = Math.round(report.match.coverage * 100);
        item.aiScore = report.ai ? report.ai.overallScore : null;
        item.aiBand = report.ai?.band;
        item.styleBand = report.style.band;
        item.citationsScore = report.citations.score;
        item.integrityFlags = report.integrity?.flags?.length ?? 0;
        item.completedAt = new Date().toISOString();
        completedTexts.push({
          id: item.id,
          title: item.title,
          text: report.text,
        });
        await persistSnapshot("processing");
      } catch (err) {
        item.status = "failed";
        item.error =
          err instanceof Error &&
          /characters|MB|KB|DOCX|PDF|Unsupported|Text files|readable/i.test(
            err.message,
          )
            ? err.message
            : "This item could not be analysed. Verify the file or text length and retry.";
        item.completedAt = new Date().toISOString();
        await persistSnapshot("processing");
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const finalSummary = computeBatchSummary(items);
  const finalStatus: BatchJobStatus =
    finalSummary.failed === 0
      ? "completed"
      : finalSummary.completed === 0
        ? "failed"
        : "partial";
  const overlaps = computeCrossSubmissionOverlaps(completedTexts);
  const completedAt = new Date().toISOString();

  if ((params.chargedCredits || 0) > 0 && finalSummary.failed > 0) {
    const refundAmount = Math.min(
      params.chargedCredits || 0,
      finalSummary.failed * INK_BATCH_ITEM_COST,
    );
    await refundInkCredits(
      batch.owner,
      refundAmount,
      `ink-batch-refund:${batch.id}`,
    ).catch(() => {});
  }

  await persistSnapshot(finalStatus, completedAt, overlaps);

  return {
    ...batch,
    status: finalStatus,
    updatedAt: completedAt,
    completedAt,
    items,
    summary: finalSummary,
    crossSubmissionOverlaps: overlaps,
  };
}
