import { requestJson as request, ServiceRequestError } from "@/lib/http-client";
import type { MatchFilters } from "@/lib/ink/filters";
import type {
  AiBand,
  BatchJobReport,
  BenchmarkReportSnapshot,
  CompareReportResult,
  DialectProfile,
  DocumentExtractionMeta,
  InkImportResult,
  InkReport,
  InkSummary,
  ShareVerificationRecord,
} from "./types";

export { ServiceRequestError };

export async function requestJson<T = Record<string, any>>(
  path: string,
  init: RequestInit = {},
  timeout = 45000,
) {
  const result = await request<T>(path, init, timeout);
  if (!result.response.ok) {
    const body = result.data as Record<string, unknown> | undefined;
    const message =
      typeof body?.error === "string"
        ? body.error
        : "This request could not be completed.";
    const err = new ServiceRequestError(message, result.response.status);
    if (typeof body?.code === "string") {
      (err as ServiceRequestError & { code?: string }).code = body.code;
    }
    throw err;
  }
  return result;
}

export interface InkAccessStatus {
  entitled: boolean;
  searchConfigured: boolean;
  workspace?: "student" | "writer" | string;
  credits?: number;
  planAccess?: boolean;
  scanCost?: number;
  batchCostPerFile?: number;
}

export interface InkTermsStatus {
  version: string;
  updatedAt: string;
  contentHash: string;
  accepted: boolean;
  acceptedAt: string | null;
}

export async function getInkTermsStatus(
  signal?: AbortSignal,
): Promise<InkTermsStatus> {
  const { data } = await requestJson<InkTermsStatus>("/api/ink/terms", {
    signal,
  });
  return data;
}

export async function acceptInkTerms(input: {
  version: string;
  contentHash: string;
}): Promise<InkTermsStatus> {
  const { data } = await requestJson<InkTermsStatus>("/api/ink/terms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accept: true, ...input }),
  });
  return data;
}

export interface InkReportsQueryParams {
  page?: number;
  limit?: number;
  band?: AiBand | "all" | string;
  q?: string;
  sort?: "recent" | "matched" | "ai" | string;
}

export interface InkReportsListResult {
  reports: InkSummary[];
  total: number;
  page: number;
  totalPages: number;
  limits?: {
    runsPerHour: number;
    maxSources: number;
  };
}

export interface InkAnalysisPayload {
  title?: string;
  text: string;
  dialect?: DialectProfile;
  lessonIds?: string[];
  sourceIds?: string[];
  referenceText?: string;
  useIndex?: boolean;
  allowWeb?: boolean;
  verifyScholarly?: boolean;
  allowResearch?: boolean;
  useLlmForensic?: boolean;
  allowExternalDetection?: boolean;
  documentMeta?: DocumentExtractionMeta;
  requestId?: string;
}

export interface InkPrivateSourceSummary {
  id: string;
  title: string;
  words: number;
  createdAt: string;
  url?: string;
}

export interface InkBatchCreatePayload {
  title?: string;
  dialect?: DialectProfile;
  allowWeb?: boolean;
  useIndex?: boolean;
  verifyScholarly?: boolean;
  allowResearch?: boolean;
  useLlmForensic?: boolean;
  allowExternalDetection?: boolean;
  sourceIds?: string[];
  items: Array<{
    title: string;
    text: string;
    fileName?: string;
  }>;
}

export interface InkCompetitorMatrixRow {
  capability: string;
  aiInk: string;
  gptZero?: string;
  turnitin?: string;
  originalityAi?: string;
  copyleaks?: string;
  hive?: string;
  [key: string]: string | undefined;
}

export interface InkExternalBenchmarkGuide {
  id: string;
  name: string;
  citation: string;
  command: string;
  notes: string;
}

export interface InkBenchmarksResponse {
  snapshotPresent: boolean;
  snapshotSource: string;
  corpusFilePresent: boolean;
  corpusSampleCount: number | null;
  snapshot: BenchmarkReportSnapshot;
  measured: boolean;
  note?: string;
  competitors?: InkCompetitorMatrixRow[];
  externalBenchmarks?: InkExternalBenchmarkGuide[];
}

export interface OwnedDocumentOption {
  id: string;
  name: string;
  pageCount?: number;
}

export interface OwnedLessonOption {
  id: string;
  title: string;
  status: string;
  done: number;
  total: number;
  preview?: string;
  createdAt?: string;
}

export async function checkInkAccess(
  signal?: AbortSignal,
): Promise<InkAccessStatus> {
  const { data } = await requestJson<
    Partial<InkAccessStatus> & { entitled: boolean }
  >("/api/ink?access=1", { signal });
  return {
    ...data,
    entitled: data.entitled === true,
    searchConfigured: data.searchConfigured === true,
  };
}

export async function listInkReports(
  params?: InkReportsQueryParams,
  signal?: AbortSignal,
): Promise<InkReportsListResult> {
  const qs = new URLSearchParams();
  if (params?.page && params.page > 0) qs.set("page", String(params.page));
  if (params?.limit && params.limit > 0) qs.set("limit", String(params.limit));
  if (params?.band && params.band !== "all") qs.set("band", params.band);
  if (params?.q?.trim()) qs.set("q", params.q.trim());
  if (params?.sort) qs.set("sort", params.sort);
  const query = qs.toString();
  const { data } = await requestJson<{
    reports?: InkSummary[];
    items?: InkSummary[];
    total?: number;
    page?: number;
    totalPages?: number;
    limits?: { runsPerHour: number; maxSources: number };
  }>(`/api/ink${query ? `?${query}` : ""}`, { signal });
  const reports = Array.isArray(data.reports)
    ? data.reports
    : Array.isArray(data.items)
      ? data.items
      : [];
  const total = typeof data.total === "number" ? data.total : reports.length;
  const page = typeof data.page === "number" ? data.page : 1;
  const totalPages =
    typeof data.totalPages === "number" ? data.totalPages : Math.max(1, Math.ceil(total / (params?.limit || Math.max(1, reports.length))));
  return {
    reports,
    total,
    page,
    totalPages,
    limits: data.limits,
  };
}

export async function getInkReport(
  id: string,
  signal?: AbortSignal,
): Promise<InkReport> {
  const { data } = await requestJson<{ report: InkReport }>(
    `/api/ink?id=${encodeURIComponent(id)}`,
    { signal },
  );
  return data.report;
}

export async function deleteInkReport(id: string): Promise<{ ok: boolean }> {
  const { data } = await requestJson<{ ok: boolean }>("/api/ink", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete", id }),
  });
  return data;
}

export async function importInkFile(
  file: File,
  signal?: AbortSignal,
): Promise<InkImportResult> {
  const body = new FormData();
  body.set("file", file);
  const { data } = await requestJson<InkImportResult>(
    "/api/ink/import",
    { method: "POST", body, signal },
    55000,
  );
  return data;
}

export async function runInkAnalysis(
  payload: InkAnalysisPayload,
  signal?: AbortSignal,
): Promise<{ report: InkReport; summary?: InkSummary }> {
  const { data } = await requestJson<{
    report: InkReport;
    summary?: InkSummary;
  }>(
    "/api/ink",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "analyse",
        ...payload,
      }),
      signal,
    },
    90000,
  );
  return data;
}

export async function exportInkPdf(
  id: string,
  filters?: MatchFilters,
): Promise<Blob> {
  const response = await fetch("/api/ink/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, filters }),
    cache: "no-store",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ServiceRequestError(
      typeof data?.error === "string"
        ? data.error
        : "The PDF could not be generated. Please retry.",
      response.status,
    );
  }
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/pdf")) {
    const detail = await response.text().catch(() => "");
    if (/sign.?in|session|unauthori[sz]ed/i.test(detail)) {
      throw new ServiceRequestError(
        "Your sign-in expired. Sign in again, reopen this report, and retry the PDF download.",
        401,
      );
    }
    throw new ServiceRequestError(
      "The server did not return a PDF file. Please retry the export.",
      502,
    );
  }
  const blob = await response.blob();
  const signature = new TextDecoder().decode(
    await blob.slice(0, 5).arrayBuffer(),
  );
  if (blob.size < 5 || signature !== "%PDF-") {
    throw new ServiceRequestError(
      "The exported file is incomplete. Please retry the PDF download.",
      502,
    );
  }
  return blob;
}

export async function listInkSources(
  signal?: AbortSignal,
): Promise<{ sources: InkPrivateSourceSummary[]; limit: number }> {
  const { data } = await requestJson<{
    sources: InkPrivateSourceSummary[];
    limit?: number;
  }>("/api/ink/sources", { signal });
  return {
    sources: Array.isArray(data.sources) ? data.sources : [],
    limit: typeof data.limit === "number" ? data.limit : 20,
  };
}

export async function addInkSource(payload: {
  title: string;
  text: string;
}): Promise<{ id: string; title?: string; words?: number }> {
  const { data } = await requestJson<{
    id: string;
    title?: string;
    words?: number;
  }>("/api/ink/sources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "add", ...payload }),
  });
  return data;
}

export async function importInkSourceUrl(url: string): Promise<{
  id: string;
  title: string;
  url?: string;
  words?: number;
}> {
  const { data } = await requestJson<{
    id: string;
    title: string;
    url?: string;
    words?: number;
  }>(
    "/api/ink/sources",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "import-url", url }),
    },
    35000,
  );
  return data;
}

export async function deleteInkSource(id: string): Promise<{ ok: boolean }> {
  const { data } = await requestJson<{ ok: boolean }>("/api/ink/sources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete", id }),
  });
  return data;
}

export async function createInkBatch(
  formDataOrJson: FormData | InkBatchCreatePayload,
): Promise<BatchJobReport> {
  const isForm =
    typeof FormData !== "undefined" && formDataOrJson instanceof FormData;
  const { data } = await requestJson<
    BatchJobReport | { batch: BatchJobReport }
  >(
    "/api/ink/batch",
    {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? formDataOrJson : JSON.stringify(formDataOrJson),
    },
    120000,
  );
  return "batch" in data && data.batch ? data.batch : (data as BatchJobReport);
}

export async function listInkBatches(
  signal?: AbortSignal,
): Promise<BatchJobReport[]> {
  const { data } = await requestJson<{
    batches?: BatchJobReport[];
    items?: BatchJobReport[];
  }>("/api/ink/batch", { signal });
  if (Array.isArray(data.batches)) return data.batches;
  if (Array.isArray(data.items)) return data.items;
  return [];
}

export async function getInkBatch(
  id: string,
  signal?: AbortSignal,
): Promise<BatchJobReport> {
  const { data } = await requestJson<
    BatchJobReport | { batch: BatchJobReport }
  >(`/api/ink/batch?id=${encodeURIComponent(id)}`, { signal });
  return "batch" in data && data.batch ? data.batch : (data as BatchJobReport);
}

export async function compareInkReports(
  leftId: string,
  rightId: string,
): Promise<CompareReportResult> {
  const { data } = await requestJson<
    | CompareReportResult
    | { comparison?: CompareReportResult; result?: CompareReportResult }
  >("/api/ink/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leftId, rightId }),
  });
  if ("comparison" in data && data.comparison) return data.comparison;
  if ("result" in data && data.result) return data.result;
  return data as CompareReportResult;
}

export async function createInkShare(
  reportId: string,
  includeExcerpt = false,
): Promise<ShareVerificationRecord> {
  const { data } = await requestJson<
    ShareVerificationRecord | { share?: ShareVerificationRecord }
  >("/api/ink/share", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reportId, includeExcerpt }),
  });
  return "share" in data && data.share
    ? data.share
    : (data as ShareVerificationRecord);
}

export async function revokeInkShare(
  reportId: string,
): Promise<{ ok: boolean }> {
  const { data } = await requestJson<{ ok: boolean }>(
    `/api/ink/share?reportId=${encodeURIComponent(reportId)}`,
    { method: "DELETE" },
  );
  return data;
}

export async function verifyInkShare(
  token: string,
  signal?: AbortSignal,
): Promise<ShareVerificationRecord> {
  const { data } = await requestJson<
    | ShareVerificationRecord
    | {
        verification?: ShareVerificationRecord;
        share?: ShareVerificationRecord;
      }
  >(`/api/ink/verify?token=${encodeURIComponent(token)}`, { signal });
  if ("verification" in data && data.verification) return data.verification;
  if ("share" in data && data.share) return data.share;
  return data as ShareVerificationRecord;
}

export async function getInkBenchmarks(
  signal?: AbortSignal,
): Promise<InkBenchmarksResponse> {
  const { data } = await requestJson<
    | Partial<InkBenchmarksResponse>
    | (BenchmarkReportSnapshot & {
        snapshotPresent?: boolean;
        snapshotSource?: string;
        corpusFilePresent?: boolean;
        corpusSampleCount?: number | null;
        measured?: boolean;
        note?: string;
        competitors?: InkCompetitorMatrixRow[];
        externalBenchmarks?: InkExternalBenchmarkGuide[];
      })
  >("/api/ink/benchmarks", { signal });
  if ("snapshot" in data && data.snapshot) {
    const snapshotPresent = Boolean(data.snapshotPresent ?? data.measured);
    return {
      snapshotPresent,
      snapshotSource: data.snapshotSource || (snapshotPresent ? "lib/ink/benchmark-snapshot.json" : "unpopulated-baseline"),
      corpusFilePresent: Boolean(data.corpusFilePresent),
      corpusSampleCount: typeof data.corpusSampleCount === "number" ? data.corpusSampleCount : null,
      snapshot: data.snapshot,
      measured: snapshotPresent,
      note: data.note,
      competitors: data.competitors,
      externalBenchmarks: data.externalBenchmarks,
    };
  }
  const snap = data as BenchmarkReportSnapshot & {
    snapshotPresent?: boolean;
    snapshotSource?: string;
    corpusFilePresent?: boolean;
    corpusSampleCount?: number | null;
    measured?: boolean;
    note?: string;
    competitors?: InkCompetitorMatrixRow[];
    externalBenchmarks?: InkExternalBenchmarkGuide[];
  };
  const snapshotPresent = Boolean(snap.snapshotPresent ?? snap.measured);
  return {
    snapshotPresent,
    snapshotSource: snap.snapshotSource || (snapshotPresent ? "lib/ink/benchmark-snapshot.json" : "unpopulated-baseline"),
    corpusFilePresent: Boolean(snap.corpusFilePresent),
    corpusSampleCount: typeof snap.corpusSampleCount === "number" ? snap.corpusSampleCount : null,
    snapshot: snap,
    measured: snapshotPresent,
    note: snap.note,
    competitors: snap.competitors,
    externalBenchmarks: snap.externalBenchmarks,
  };
}

export async function listOwnedDocuments(
  signal?: AbortSignal,
): Promise<OwnedDocumentOption[]> {
  try {
    const { data } = await requestJson<{ documents?: OwnedDocumentOption[] }>(
      "/api/documents",
      { signal },
      15000,
    );
    return Array.isArray(data.documents) ? data.documents : [];
  } catch {
    return [];
  }
}

export async function listOwnedLessons(
  signal?: AbortSignal,
): Promise<OwnedLessonOption[]> {
  try {
    const { data } = await requestJson<{
      jobs?: Array<{
        id: string;
        title?: string | null;
        topics?: string[];
        status?: string;
        done?: number;
        total?: number;
        preview?: string;
        createdAt?: string;
      }>;
    }>("/api/jobs", { signal }, 15000);
    if (!Array.isArray(data.jobs)) return [];
    return data.jobs
      .filter((j) => typeof j.id === "string" && (j.done ?? 0) > 0)
      .map((j) => ({
        id: j.id,
        title:
          (typeof j.title === "string" && j.title.trim()) ||
          (Array.isArray(j.topics) && j.topics.slice(0, 2).join(", ")) ||
          "Saved lesson",
        status: String(j.status || "done"),
        done: Number(j.done || 0),
        total: Number(j.total || 0),
        preview: typeof j.preview === "string" ? j.preview : undefined,
        createdAt: typeof j.createdAt === "string" ? j.createdAt : undefined,
      }));
  } catch {
    return [];
  }
}

let pendingBatchFilesCache: File[] = [];

/** Stage dropped files in client memory for 1-click handoff from Scan Studio to Batch Queue. */
export function setPendingBatchFiles(files: File[]) {
  pendingBatchFilesCache = files.slice(0, 20);
}

/** Retrieve and clear staged files inside Batch Queue without losing File binary handles. */
export function consumePendingBatchFiles(): File[] {
  const files = pendingBatchFilesCache;
  pendingBatchFilesCache = [];
  return files;
}

export function peekPendingBatchFilesCount(): number {
  return pendingBatchFilesCache.length;
}
