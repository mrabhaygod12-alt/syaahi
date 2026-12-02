/**
 * Canonical shared TypeScript contracts for AI Ink reports.
 *
 * Kept free of runtime and Node.js-only imports so both server pipelines
 * (`lib/ink/*`, `app/api/ink/*`) and client UI (`app/ink/*`) share one
 * source of truth while remaining backward-compatible with stored v1/v2 snapshots.
 */

export type DialectProfile =
  | "auto"
  | "academic"
  | "general"
  | "esl"
  | "hinglish"
  | "technical";

/**
 * Heuristic AI-writing-pattern score band (not a calibrated probability):
 * - `human-likely`: 0–35 pattern-signal points
 * - `uncertain`: 35–65 pattern-signal points
 * - `ai-likely`: 65–100 pattern-signal points
 * - `insufficient`: text too short or signal budget unavailable
 */
export type AiBand =
  | "human-likely"
  | "uncertain"
  | "ai-likely"
  | "insufficient";

export type DetectorSignalId =
  | "perplexity-burstiness"
  | "cross-perplexity-binoculars"
  | "probability-curvature"
  | "neural-classifier"
  | "stylometry"
  | "llm-forensic"
  | "adversarial-integrity";

export type DetectorSignalStatus = "active" | "unavailable" | "skipped";

export type DetectorTier =
  | "ensemble-neural-heuristic"
  /** @deprecated Historical stored-report identifier; not a calibration claim. */
  | "ensemble-neural-calibrated"
  | "ensemble-statistical-llm"
  | "statistical-stylometry";

export interface DetectorSignal {
  id: DetectorSignalId;
  name: string;
  category:
    | "statistical"
    | "neural"
    | "curvature"
    | "stylometry"
    | "forensic"
    | "integrity"
    | (string & {});
  available: boolean;
  /** 0–100 pattern-signal score, not a calibrated probability. */
  score: number | null;
  weight: number;
  /** @deprecated Legacy field; current reports do not publish an unvalidated confidence estimate. */
  confidence?: number;
  status: DetectorSignalStatus;
  summary: string;
  metrics: Record<string, number>;
  detail?: string;
}

export interface TokenHeatSpan {
  start: number;
  end: number;
  text: string;
  /** -1..1 where >0 pushes toward a higher pattern-signal band and <0 toward a lower band. */
  weight: number;
  reason: string;
}

export interface SentenceHeatItem {
  id: string;
  index: number;
  paragraphIndex: number;
  start: number;
  end: number;
  text: string;
  words: number;
  /** 0–100 sentence-level pattern signal, not a probability. */
  aiProbability: number;
  band: AiBand;
  perplexityProxy: number;
  burstinessDelta: number;
  curvatureProxy: number;
  stylometryScore: number;
  signals: string[];
  reasons: string[];
  sourceMatchIds: string[];
  paraphraseMatchIds: string[];
  tokenSpans: TokenHeatSpan[];
}

export interface ParagraphHeatItem {
  id: string;
  index: number;
  start: number;
  end: number;
  words: number;
  /** 0–100 paragraph-level pattern signal, not a probability. */
  aiProbability: number;
  band: AiBand;
  /** @deprecated Legacy field from old reports; current scans do not estimate paragraph confidence. */
  confidence?: number;
  summary: string;
  dominantSignals: string[];
}

export interface AttackEvasionFlag {
  code: string;
  label: string;
  severity: "low" | "medium" | "high";
  count: number;
  detail: string;
  samples?: string[];
}

export interface AiCalibrationMeta {
  method: string;
  notes: string[];
  /** False for current rule-weighted scoring; no per-report empirical calibration is applied. */
  empiricallyValidated?: boolean;
  /** @deprecated Fields from legacy score calibration; current reports omit them. */
  temperature?: number;
  ece?: number;
  targetFpr?: number;
  fairnessAdjustment?: number;
}

export interface AiAttackAudit {
  riskScore: number;
  homoglyphCount: number;
  zeroWidthCount: number;
  bidiCount: number;
  mixedScriptWords: number;
  punctuationJitterScore: number;
  paraphraseRiskScore: number;
  flags: AttackEvasionFlag[];
}

export interface AiDetectionReport {
  version: string;
  /** 0–100 weighted pattern-signal score, not a calibrated probability. */
  overallScore: number;
  /** Legacy field retained for old reports only; current scans do not estimate a confidence interval. */
  confidenceInterval?: [number, number];
  band: AiBand;
  verdictLabel: string;
  summary: string;
  dialectDetected: Exclude<DialectProfile, "auto">;
  dialectRequested: DialectProfile;
  detectorTier: DetectorTier;
  calibration: AiCalibrationMeta;
  signals: DetectorSignal[];
  paragraphs: ParagraphHeatItem[];
  sentences: SentenceHeatItem[];
  attackAudit: AiAttackAudit;
  disclaimer?: string;
  mlServiceAvailable?: boolean;
}

export interface InkSignal {
  id: string;
  label: string;
  value: number;
  reading: string;
  why: string;
  weight: number;
}

export interface InkSpan {
  start: number;
  end: number;
  text: string;
  reason: string;
  severity: "low" | "medium" | "high";
}

export interface InkStyle {
  words: number;
  sentences: number;
  paragraphs: number;
  signals: InkSignal[];
  footprint: number;
  band: "clear" | "watch" | "elevated";
  spans: InkSpan[];
  vocabulary: {
    uniqueRatio: number;
    averageWordLength: number;
    longWordRatio: number;
  };
  sentenceStats: {
    mean: number;
    median: number;
    stdDev: number;
    min: number;
    max: number;
    shortRatio: number;
    longRatio: number;
  };
}

export type InkStyleReport = InkStyle;

export interface InkSourceDoc {
  provider?: string;
  scope?: "supplied-text" | "page-text" | "abstract" | "snippet";
  truncated?: boolean;
  id: string;
  title: string;
  url?: string;
  kind: "web" | "upload" | "corpus";
  text: string;
  retrievedAt?: string;
}

export interface InkMatchedSpan {
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number;
  words: number;
  text: string;
  sourceText: string;
}

export interface InkSourceMatch {
  source: InkSourceDoc;
  spans: InkMatchedSpan[];
  matchedWords: number;
  coverage: number;
  longestRun: number;
}

export type InkMatchSource = InkSourceMatch;

export interface InkMatch {
  limited?: boolean;
  sources: InkSourceMatch[];
  matchedWords: number;
  coverage: number;
  sourceCount: number;
}

export type InkMatchReport = InkMatch;

export interface InkFilter {
  bibliography: boolean;
  quotes: boolean;
  minWords: number;
  excludedSources: string[];
}

export type InkFilters = InkFilter;

export interface InkCitationReference {
  id: string;
  text: string;
  start: number;
  end: number;
  number?: number;
  author?: string;
  year?: string;
  dois: string[];
}

export interface InkCitationIssue {
  kind:
    | "missing-reference"
    | "unused-reference"
    | "duplicate-reference"
    | (string & {});
  text: string;
  start: number;
  end: number;
}

export interface InkCitation {
  references?: InkCitationReference[];
  issues?: InkCitationIssue[];
  uncited: Array<{ start: number; end: number; text: string; reason: string }>;
  cited: number;
  totalClaims: number;
  score: number;
}

export interface InkSearch {
  provider: "tavily" | "brave" | "none";
  queries: number;
  results: number;
  status: "complete" | "skipped" | "unavailable" | "partial";
  message: string;
}

export interface InkIntegrityFlag {
  kind: string;
  count: number;
  message: string;
  severity?: "low" | "medium" | "high";
  samples?: string[];
}

export interface InkIntegrityReport {
  flags: InkIntegrityFlag[];
  method: string;
  message: string;
  homoglyphCount?: number;
  zeroWidthCount?: number;
  bidiCount?: number;
  mixedScriptWords?: number;
  punctuationJitterScore?: number;
}

export interface InkSourceEvidence {
  id: string;
  title: string;
  url?: string;
  kind: InkSourceDoc["kind"];
  provider: string;
  scope: NonNullable<InkSourceDoc["scope"]>;
  retrievedAt?: string;
  sha256: string;
  characters: number;
  truncated: boolean;
  matchedWords: number;
}

export interface InkResearchTrace {
  provider: string;
  status:
    | "compared"
    | "partial"
    | "unavailable"
    | "not-configured"
    | "not-requested"
    | "manual-only";
  discovered: number;
  compared: number;
  message: string;
}

export interface InkScholarlyRecord {
  doi: string;
  status: "found" | "not-found" | "unavailable" | (string & {});
  title?: string;
  year?: number;
  publisher?: string;
  scopus:
    | "not-configured"
    | "indexed"
    | "not-found"
    | "unavailable"
    | (string & {});
}

export interface InkScholarlyTrace {
  enabled: boolean;
  provider: "Crossref" | (string & {});
  records: InkScholarlyRecord[];
  totalDois: number;
  limited: boolean;
  message: string;
}

export interface ParaphraseMatchSource {
  id: string;
  title: string;
  url?: string;
  text: string;
  provider?: string;
  scope?: InkSourceDoc["scope"];
}

export interface ParaphraseMatchItem {
  id?: string;
  start: number;
  end: number;
  text: string;
  source: ParaphraseMatchSource;
  /** 0–1 combined paraphrase/semantic similarity score. */
  similarity?: number;
  /** 0–1 lexical n-gram overlap ratio. */
  lexicalOverlap?: number;
  /** 0–1 semantic/embedding cosine similarity. */
  semanticSimilarity?: number;
  kind?: "paraphrase" | "mosaic" | "patchwriting" | "structural" | "semantic";
  confidence?: number;
  reason: string;
  sourceStart?: number;
  sourceEnd?: number;
}

export interface SemanticMatchSummary {
  candidates: ParaphraseMatchItem[];
  comparisons: number;
  limited: boolean;
  method: string;
  coverage?: number;
  matchedSentences?: number;
  sourceCount?: number;
  embeddingModel?: string;
  available?: boolean;
  message?: string;
}

export type DocumentFileType =
  | "pdf"
  | "docx"
  | "pptx"
  | "txt"
  | "md"
  | "tex"
  | "paste"
  | "unknown";

export interface DocumentScriptProfile {
  primaryScript: "latin" | "devanagari" | "mixed" | "other";
  latinRatio: number;
  devanagariRatio: number;
  otherScriptRatio: number;
  hasNonAscii: boolean;
}

export interface DocumentExtractionMeta {
  fileName: string;
  fileType: DocumentFileType;
  byteSize: number;
  pageCount: number | null;
  wordCount: number;
  charCount?: number;
  encoding?: string;
  truncated?: boolean;
  scriptProfile?: DocumentScriptProfile;
  warnings: string[];
}

export interface InkImportResult {
  text: string;
  name: string;
  meta: DocumentExtractionMeta;
}

export interface InkReport {
  methodVersion?: string;
  evidence?: InkSourceEvidence[];
  coverage?: InkResearchTrace[];
  integrity?: InkIntegrityReport;
  phrasing?: SemanticMatchSummary;
  ai?: AiDetectionReport;
  documentMeta?: DocumentExtractionMeta;
  shareToken?: string;
  dialect?: DialectProfile;
  id: string;
  owner: string;
  kind: string;
  updatedAt: string;
  createdAt: string;
  title: string;
  text: string;
  words: number;
  characters: number;
  comparedSources: number;
  style: InkStyle;
  match: InkMatch;
  citations: InkCitation;
  scholarly?: InkScholarlyTrace;
  index?: {
    indexed: number;
    candidates: number;
    compared: number;
    limited: boolean;
  };
  search: InkSearch;
  checks: {
    web: boolean;
    uploads: boolean;
    corpus: boolean;
    citations: boolean;
    ai?: boolean;
  };
}

export interface InkSummary {
  id: string;
  title: string;
  words: number;
  footprint: number;
  band: InkStyle["band"];
  matched: number;
  sources: number;
  citations: number;
  createdAt: string;
  search: InkSearch["status"];
  aiScore?: number | null;
  aiBand?: AiBand;
  dialect?: DialectProfile;
  integrityFlags?: number;
  fileType?: DocumentFileType;
  shareToken?: string;
}

export type BatchJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";

export type BatchItemStatus =
  | "queued"
  | "extracting"
  | "analysing"
  | "completed"
  | "failed"
  | "skipped";

export interface BatchJobItem {
  id: string;
  index: number;
  fileName: string;
  title: string;
  fileType?: DocumentFileType;
  byteSize?: number;
  words?: number;
  characters?: number;
  status: BatchItemStatus;
  reportId?: string;
  error?: string;
  similarityScore?: number;
  aiScore?: number | null;
  aiBand?: AiBand;
  styleBand?: InkStyle["band"];
  citationsScore?: number;
  integrityFlags?: number;
  documentMeta?: DocumentExtractionMeta;
  startedAt?: string;
  completedAt?: string;
}

export interface BatchJobSummaryStats {
  total: number;
  queued: number;
  processing: number;
  completed: number;
  failed: number;
  avgSimilarity: number;
  avgAiScore: number | null;
  highRiskCount: number;
  totalWords: number;
}

export interface BatchJobReport {
  id: string;
  owner: string;
  kind?: string;
  title: string;
  status: BatchJobStatus;
  dialect: DialectProfile;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  options?: {
    allowWeb?: boolean;
    useIndex?: boolean;
    verifyScholarly?: boolean;
    allowResearch?: boolean;
    useLlmForensic?: boolean;
    allowExternalDetection?: boolean;
    dialect?: DialectProfile;
    sourceIds?: string[];
  };
  items: BatchJobItem[];
  summary: BatchJobSummaryStats;
  crossSubmissionOverlaps?: Array<{
    itemAId: string;
    itemBId: string;
    titleA: string;
    titleB: string;
    overlapRatio: number;
    matchedWords: number;
  }>;
  error?: string;
}

export interface CompareMetricDelta {
  label: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  unit?: "%" | "words" | "count" | "score";
}

export interface CompareSentenceDiff {
  status: "unchanged" | "modified" | "added" | "removed";
  beforeText?: string;
  afterText?: string;
  beforeAiScore?: number | null;
  afterAiScore?: number | null;
  beforeMatched?: boolean;
  afterMatched?: boolean;
}

export interface CompareReportResult {
  baseReportId: string;
  targetReportId: string;
  baseTitle: string;
  targetTitle: string;
  baseCreatedAt: string;
  targetCreatedAt: string;
  createdAt: string;
  metrics: {
    words: CompareMetricDelta;
    similarity: CompareMetricDelta;
    aiScore: CompareMetricDelta;
    styleFootprint: CompareMetricDelta;
    citations: CompareMetricDelta;
    integrityFlags: CompareMetricDelta;
  };
  textOverlap?: {
    sharedWords: number;
    jaccardSimilarity: number;
    levenshteinTokenRatio?: number;
  };
  signalDeltas: Array<{
    id: string;
    name: string;
    before: number | null;
    after: number | null;
    delta: number | null;
  }>;
  sentenceDiffs?: CompareSentenceDiff[];
  summary: string;
}

export interface BenchmarkReliabilityBin {
  binIndex: number;
  lower: number;
  upper: number;
  avgScore: number;
  aiLabelShare: number;
  count: number;
}

export interface BenchmarkSubgroupMetrics {
  slice: string;
  groupType: "dialect" | "domain" | "attack" | "model-family";
  total: number;
  humanCount: number;
  aiCount: number;
  auroc: number | null;
  f1: number;
  precision: number;
  recall: number;
  fpr: number;
  tprAt1Fpr: number | null;
  tprAt5Fpr: number | null;
  meanScoreHuman: number | null;
  meanScoreAi: number | null;
}

export interface BenchmarkReportSnapshot {
  version: string;
  generatedAt: string;
  corpusName: string;
  detectorTier: DetectorTier;
  modelVersions: Record<string, string>;
  sampleCount: number;
  humanCount: number;
  aiCount: number;
  overall: {
    auroc: number;
    accuracy: number;
    f1: number;
    precision: number;
    recall: number;
    fpr: number;
    tprAt1Fpr: number;
    tprAt5Fpr: number;
    /** Mean absolute gap between normalized heuristic score and AI-label share; not probability calibration. */
    scoreLabelGap: number;
    threshold: number;
  };
  reliabilityBins: BenchmarkReliabilityBin[];
  byDialect: BenchmarkSubgroupMetrics[];
  byDomain: BenchmarkSubgroupMetrics[];
  byAttack: BenchmarkSubgroupMetrics[];
  byModelFamily?: BenchmarkSubgroupMetrics[];
  fairnessSummary?: {
    maxDialectFprGap: number;
    eslFalsePositiveRate: number | null;
    hinglishFalsePositiveRate: number | null;
    nativeFalsePositiveRate: number | null;
    notes: string[];
  };
  limitations: string[];
}

export interface ShareVerificationRecord {
  id: string;
  shareToken: string;
  reportId: string;
  owner?: string;
  title: string;
  createdAt: string;
  reportCreatedAt: string;
  expiresAt?: string | null;
  revoked?: boolean;
  revokedAt?: string;
  methodVersion: string;
  textSha256: string;
  words: number;
  characters: number;
  similarityCoverage: number;
  comparedSources: number;
  matchingSources: number;
  citationsScore: number;
  integrityFlagsCount: number;
  styleFootprint: number;
  styleBand: InkStyle["band"];
  ai?: Pick<
    AiDetectionReport,
    | "version"
    | "overallScore"
    | "confidenceInterval"
    | "band"
    | "verdictLabel"
    | "summary"
    | "dialectDetected"
    | "detectorTier"
  >;
  documentMeta?: DocumentExtractionMeta;
  includeExcerpt?: boolean;
  excerpt?: string;
  disclaimer: string;
}
