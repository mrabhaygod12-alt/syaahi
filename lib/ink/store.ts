import { createHash, randomUUID } from "node:crypto";
import {
  assertQueryString,
  InputValidationError,
} from "@/lib/security/validation";
import {
  deleteRecord,
  findRecordByPayloadField,
  mutateRecord,
  record,
  records,
  type WorkspaceRecord,
} from "@/lib/workspace-records";
import type { InkAnalysis } from "./analyse";
import type {
  AiDetectionReport,
  BatchJobReport,
  DialectProfile,
  DocumentExtractionMeta,
  InkSummary,
  SemanticMatchSummary,
  ShareVerificationRecord,
} from "./types";

/**
 * Persistence for integrity snapshots, batch jobs, and public share verifications.
 * A report snapshot's core analysis is immutable after creation — re-analysing produces
 * a new snapshot, while shareToken metadata can link a verification token.
 */

export interface InkReport extends WorkspaceRecord, InkAnalysis {
  title: string;
  createdAt: string;
  ai?: AiDetectionReport;
  documentMeta?: DocumentExtractionMeta;
  dialect?: DialectProfile;
  shareToken?: string;
  phrasing?: SemanticMatchSummary;
  semanticMatch?: SemanticMatchSummary;
  checks: InkAnalysis["checks"] & { ai?: boolean };
}

export interface SaveInput {
  owner: string;
  title: string;
  analysis: InkAnalysis;
  /** Optional client-supplied id so a retried request cannot duplicate a report. */
  requestId?: string;
}

export interface ListReportsOptions {
  band?: string;
  search?: string;
  q?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export interface ListReportsPageResult {
  items: InkSummary[];
  total: number;
  page: number;
  totalPages: number;
}

export interface StoredBatchJob extends WorkspaceRecord, BatchJobReport {
  kind: "ink-batch";
}

export interface StoredShareVerification
  extends WorkspaceRecord, ShareVerificationRecord {
  owner: string;
  kind: "ink-share";
}

export function reportId(owner: string, requestId?: string): string {
  if (!requestId) return `ink-report-${randomUUID()}`;
  const digest = createHash("sha256")
    .update(`${owner}\n${requestId}`)
    .digest("hex")
    .slice(0, 32);
  return `ink-report-${digest}`;
}

export async function saveReport(input: SaveInput): Promise<InkReport> {
  const id = reportId(input.owner, input.requestId);
  const now = new Date().toISOString();
  return mutateRecord<InkReport>(id, (old) => {
    // Idempotent replay: the first snapshot wins.
    if (old) return old;
    return {
      ...(input.analysis as InkAnalysis),
      id,
      owner: input.owner,
      kind: "ink-report",
      updatedAt: now,
      createdAt: now,
      title: input.title.slice(0, 160) || "Untitled submission",
    } as InkReport;
  });
}

export async function getReport(
  owner: string,
  id: string,
): Promise<InkReport | null> {
  assertQueryString(owner);
  assertQueryString(id);
  const found = await record<InkReport>(id);
  if (!found || found.kind !== "ink-report") return null;
  if (found.owner !== owner) return null;
  return found;
}

export async function updateReportShareToken(
  owner: string,
  id: string,
  shareToken?: string,
): Promise<InkReport | null> {
  assertQueryString(owner);
  assertQueryString(id);
  const existing = await getReport(owner, id);
  if (!existing) return null;
  return mutateRecord<InkReport>(id, (old) => {
    if (!old || old.kind !== "ink-report" || old.owner !== owner) {
      throw new InputValidationError("Unknown report.");
    }
    const next: InkReport = {
      ...old,
      updatedAt: new Date().toISOString(),
    };
    if (shareToken) next.shareToken = shareToken;
    else delete next.shareToken;
    return next;
  });
}

async function fetchAllReports(owner: string): Promise<InkReport[]> {
  assertQueryString(owner);
  const all: InkReport[] = [];
  const pageSize = 500;
  for (let offset = 0; offset < 2000; offset += pageSize) {
    const chunk = await records<InkReport>("ink-report", owner, {
      limit: pageSize,
      offset,
    });
    for (const row of chunk) {
      if (row.kind === "ink-report") all.push(row);
    }
    if (chunk.length < pageSize) break;
  }
  return all;
}

export async function listReports(owner: string): Promise<InkReport[]> {
  const all = await fetchAllReports(owner);
  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function listReportsPage(
  owner: string,
  opts: ListReportsOptions = {},
): Promise<ListReportsPageResult> {
  const all = await fetchAllReports(owner);
  const search = (opts.search ?? opts.q ?? "").trim().toLowerCase();
  const band = (opts.band || "all").trim().toLowerCase();
  const sort = (opts.sort || "newest").trim().toLowerCase();

  let filtered = all.map((r) => ({
    report: r,
    summary: reportSummary(r),
  }));

  if (search) {
    filtered = filtered.filter(({ report, summary }) => {
      const hay = [
        summary.title,
        summary.id,
        report.documentMeta?.fileName || "",
        summary.dialect || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(search);
    });
  }

  if (band && band !== "all") {
    filtered = filtered.filter(
      ({ summary }) =>
        summary.aiBand?.toLowerCase() === band ||
        summary.band.toLowerCase() === band,
    );
  }

  filtered.sort((a, b) => {
    const sa = a.summary;
    const sb = b.summary;
    switch (sort) {
      case "ai":
      case "ai-desc":
      case "ai_desc":
      case "highest-ai": {
        const diff = (sb.aiScore ?? -1) - (sa.aiScore ?? -1);
        if (diff !== 0) return diff;
        break;
      }
      case "ai-asc":
      case "ai_asc":
      case "lowest-ai": {
        const diff = (sa.aiScore ?? 999) - (sb.aiScore ?? 999);
        if (diff !== 0) return diff;
        break;
      }
      case "matched":
      case "similarity-desc":
      case "similarity_desc":
      case "highest-similarity":
      case "matched-desc": {
        const diff = sb.matched - sa.matched;
        if (diff !== 0) return diff;
        break;
      }
      case "words-desc":
      case "words_desc": {
        const diff = sb.words - sa.words;
        if (diff !== 0) return diff;
        break;
      }
      case "oldest":
        return sa.createdAt < sb.createdAt
          ? -1
          : sa.createdAt > sb.createdAt
            ? 1
            : 0;
      case "recent":
      case "newest":
      default:
        break;
    }
    return sa.createdAt < sb.createdAt
      ? 1
      : sa.createdAt > sb.createdAt
        ? -1
        : 0;
  });

  const limit =
    typeof opts.limit === "number" && Number.isFinite(opts.limit)
      ? Math.max(1, Math.min(100, Math.floor(opts.limit)))
      : 20;
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const rawPage =
    typeof opts.page === "number" && Number.isFinite(opts.page)
      ? Math.floor(opts.page)
      : 1;
  const page = Math.max(1, Math.min(totalPages, rawPage));
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map((x) => x.summary);

  return { items, total, page, totalPages };
}

export async function deleteReport(owner: string, id: string): Promise<void> {
  const found = await getReport(owner, id);
  if (!found) throw new Error("Unknown report.");
  await revokeShareVerification(owner, id).catch(() => false);
  await deleteRecord("ink-report", owner, id);
}

/** Header payload for list views — never ships the full submission text. */
export function reportSummary(report: InkReport): InkSummary {
  return {
    id: report.id,
    title: report.title,
    words: report.words,
    footprint: report.style.footprint,
    band: report.style.band,
    matched: Math.round(report.match.coverage * 100),
    sources: report.match.sourceCount,
    citations: report.citations.score,
    createdAt: report.createdAt,
    search: report.search.status,
    aiScore: report.ai ? report.ai.overallScore : null,
    aiBand: report.ai?.band,
    dialect:
      report.dialect ??
      report.ai?.dialectRequested ??
      report.ai?.dialectDetected,
    integrityFlags: report.integrity?.flags?.length ?? 0,
    fileType: report.documentMeta?.fileType,
    shareToken: report.shareToken,
  };
}

export const summarizeReport = reportSummary;

// ------------------------------------------------------------------ Batch Jobs

export async function saveBatchJob(
  owner: string,
  batch: BatchJobReport,
): Promise<BatchJobReport> {
  assertQueryString(owner);
  assertQueryString(batch.id);
  const now = new Date().toISOString();
  const saved = await mutateRecord<StoredBatchJob>(batch.id, (old) => {
    if (old && old.owner !== owner) {
      throw new InputValidationError("Forbidden batch access.");
    }
    return {
      ...batch,
      owner,
      kind: "ink-batch",
      updatedAt: now,
    };
  });
  return saved;
}

export async function getBatchJob(
  owner: string,
  id: string,
): Promise<BatchJobReport | null> {
  assertQueryString(owner);
  assertQueryString(id);
  const found = await record<StoredBatchJob>(id);
  if (!found || found.kind !== "ink-batch" || found.owner !== owner) {
    return null;
  }
  return found;
}

export async function listBatchJobs(
  owner: string,
  limit = 30,
): Promise<BatchJobReport[]> {
  assertQueryString(owner);
  const capped = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = await records<StoredBatchJob>("ink-batch", owner, {
    limit: capped,
  });
  return rows
    .filter((b) => b.kind === "ink-batch")
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

// --------------------------------------------------------- Share Verifications

export async function saveShareVerification(
  owner: string,
  share: ShareVerificationRecord,
): Promise<ShareVerificationRecord> {
  assertQueryString(owner);
  assertQueryString(share.id);
  assertQueryString(share.shareToken);
  const now = new Date().toISOString();
  return mutateRecord<StoredShareVerification>(share.id, (old) => {
    if (old && old.owner !== owner) {
      throw new InputValidationError("Forbidden share access.");
    }
    return {
      ...share,
      owner,
      kind: "ink-share",
      updatedAt: now,
    };
  });
}

export async function getShareVerificationByReport(
  owner: string,
  reportIdValue: string,
): Promise<ShareVerificationRecord | null> {
  assertQueryString(owner);
  assertQueryString(reportIdValue);
  const rows = await records<StoredShareVerification>("ink-share", owner, {
    limit: 200,
  });
  return (
    rows.find(
      (s) =>
        s.kind === "ink-share" &&
        s.reportId === reportIdValue &&
        !s.revoked &&
        (!s.expiresAt || Date.parse(s.expiresAt) > Date.now()),
    ) || null
  );
}

export async function getShareVerificationByToken(
  token: string,
): Promise<ShareVerificationRecord | null> {
  assertQueryString(token);
  if (!/^[A-Za-z0-9._-]{12,160}$/.test(token)) return null;
  const found = await findRecordByPayloadField<StoredShareVerification>(
    "ink-share",
    "shareToken",
    token,
  );
  if (!found || found.kind !== "ink-share") return null;
  if (found.revoked) return null;
  if (found.expiresAt && Date.parse(found.expiresAt) <= Date.now()) return null;
  const { owner: _owner, ...publicView } = found;
  return publicView;
}

export async function revokeShareVerification(
  owner: string,
  idOrReportId: string,
): Promise<boolean> {
  assertQueryString(owner);
  assertQueryString(idOrReportId);
  const now = new Date().toISOString();
  let revokedAny = false;
  const reportIdsToClear = new Set<string>();

  const direct = await record<StoredShareVerification>(idOrReportId);
  if (direct && direct.kind === "ink-share" && direct.owner === owner) {
    if (!direct.revoked) {
      await mutateRecord<StoredShareVerification>(direct.id, (old) => ({
        ...old!,
        revoked: true,
        revokedAt: now,
        updatedAt: now,
      }));
    }
    reportIdsToClear.add(direct.reportId);
    revokedAny = true;
  }

  const allShares = await records<StoredShareVerification>("ink-share", owner, {
    limit: 500,
  });
  for (const s of allShares) {
    if (s.kind !== "ink-share") continue;
    if (s.id === idOrReportId || s.reportId === idOrReportId) {
      if (!s.revoked) {
        await mutateRecord<StoredShareVerification>(s.id, (old) => ({
          ...old!,
          revoked: true,
          revokedAt: now,
          updatedAt: now,
        }));
        revokedAny = true;
      }
      reportIdsToClear.add(s.reportId);
    }
  }

  for (const repId of reportIdsToClear) {
    await updateReportShareToken(owner, repId, undefined).catch(() => null);
  }
  return revokedAny;
}
