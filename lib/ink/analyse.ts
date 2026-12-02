import { analyseStyle, type StyleReport } from "./style";
import {
  matchSources,
  searchExcerpts,
  type MatchReport,
  type SourceDocument,
} from "./match";
import { discoverSources, searchConfigured, type SearchTrace } from "./search";
import { auditCitations, type CitationCoverage } from "./citations";
import { segment } from "./text";
import { verifyDois, type ScholarlyTrace } from "./scholarly";
import { findSemanticMatches } from "./semantic-match";
import {
  discoverResearch,
  externalCoverage,
  sourceEvidence,
  type SourceEvidence,
  type ResearchTrace,
} from "./research";
import { auditIntegrity } from "./integrity";
import {
  analysePerplexity,
  analyseStylometry,
  buildEnsembleReport,
  queryNeuralBridge,
  runLlmForensic,
} from "./detector";
import type {
  AiDetectionReport,
  DialectProfile,
  DocumentExtractionMeta,
  InkIntegrityReport,
  SemanticMatchSummary,
} from "./types";

/**
 * The analysis core: pure functions over text, with no storage or auth
 * coupling. `lib/ink/store.ts` wraps this with persistence; keeping them apart
 * means the engine can be exercised without a database.
 */

export interface InkAnalysis {
  methodVersion?: string;
  evidence?: SourceEvidence[];
  coverage?: ResearchTrace[];
  integrity?: InkIntegrityReport;
  ai?: AiDetectionReport;
  documentMeta?: DocumentExtractionMeta;
  dialect?: DialectProfile;
  /** Normalised submission text, so spans can be highlighted later. */
  text: string;
  words: number;
  characters: number;
  comparedSources: number;
  style: StyleReport;
  match: MatchReport;
  citations: CitationCoverage;
  scholarly?: ScholarlyTrace;
  phrasing?: SemanticMatchSummary;
  semanticMatch?: SemanticMatchSummary;
  index?: {
    indexed: number;
    candidates: number;
    compared: number;
    limited: boolean;
  };
  search: SearchTrace;
  checks: {
    web: boolean;
    uploads: boolean;
    corpus: boolean;
    citations: boolean;
    ai?: boolean;
  };
}

export const MAX_CHARS = 120000;

export interface AnalyseInput {
  text: string;
  /** Sources the learner uploaded or the caller already retrieved. */
  sources?: SourceDocument[];
  /** Disable web discovery for a fast, offline-only pass. */
  allowWeb?: boolean;
  verifyScholarly?: boolean;
  allowResearch?: boolean;
  /** Explicit user opt-in before sending text to configured external detectors. */
  allowExternalDetection?: boolean;
  indexTrace?: InkAnalysis["index"];
  dialect?: DialectProfile;
  useLlmForensic?: boolean;
  documentMeta?: DocumentExtractionMeta;
}

export async function analyse(input: AnalyseInput): Promise<InkAnalysis> {
  const raw = input.text.trim();
  if (raw.length < 200)
    throw new Error(
      "Paste at least a paragraph (about 200 characters) to analyse.",
    );
  if (raw.length > MAX_CHARS)
    throw new Error(
      `Analyse up to ${MAX_CHARS.toLocaleString()} characters at a time. Split longer documents into chapters or sections.`,
    );

  const doc = segment(raw);
  const style = analyseStyle(raw);
  const integrity = auditIntegrity(raw);
  const citations = auditCitations(doc.text);
  const dialectRequested: DialectProfile = input.dialect || "auto";

  const perplexity = analysePerplexity(raw, doc);
  const stylometry = analyseStylometry(raw, {
    dialect: dialectRequested,
    segment: doc,
  });

  const allowWeb = input.allowWeb === true;
  const webConfigured = allowWeb && searchConfigured();

  const [researched, scholarly, webDiscovery, neural, llm] = await Promise.all([
    discoverResearch(doc.text, input.allowResearch === true),
    verifyDois(doc.text, input.verifyScholarly === true),
    webConfigured
      ? discoverSources(searchExcerpts(doc.text, 6))
      : Promise.resolve(null),
    queryNeuralBridge(
      doc.text,
      doc.sentences,
      stylometry.dialect.active,
      input.allowExternalDetection === true,
    ),
    runLlmForensic(doc.text, {
      useLlmForensic: input.useLlmForensic,
      dialect: stylometry.dialect.active,
    }),
  ]);

  let webSources: SourceDocument[] = [];
  let search: SearchTrace = {
    provider: "none",
    queries: 0,
    results: 0,
    status: "skipped",
    message: "Web matching was turned off for this run.",
  };

  if (webDiscovery) {
    webSources = webDiscovery.sources;
    search = webDiscovery.trace;
  } else if (allowWeb) {
    // No provider configured: report that honestly rather than implying a search.
    search = {
      provider: "none",
      queries: 0,
      results: 0,
      status: "skipped",
      message:
        "Web matching is not configured on this server, so only your uploaded sources were compared.",
    };
  }

  const supplied = input.sources || [];
  const eligible = [...supplied, ...webSources, ...researched.sources]
    .filter((s) => s.text?.trim().length >= 200)
    .filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i)
    .slice(0, 34);

  const match = matchSources(doc.text, eligible);
  const semanticMatch = findSemanticMatches(doc.text, eligible, match);
  const ai = buildEnsembleReport({
    doc,
    perplexity,
    stylometry,
    integrity,
    neural,
    llm,
    dialectRequested,
    match,
    semanticMatch,
  });

  const evidence = eligible.map((s) =>
    sourceEvidence(
      s,
      match.sources.find((m) => m.source.id === s.id)?.matchedWords || 0,
    ),
  );

  const comparedWeb = eligible.filter(
    (s) =>
      s.kind === "web" &&
      !["OpenAlex", "Crossref abstracts"].includes(s.provider || ""),
  ).length;
  if (search.results > comparedWeb) {
    search = {
      ...search,
      message: `Retrieved ${search.results} web sources; compared ${comparedWeb} within this report’s source budget.`,
      results: comparedWeb,
    };
  }

  // Retain only the evidence excerpts, not entire third-party pages in every report.
  match.sources = match.sources.map((row) => ({
    ...row,
    source: { ...row.source, text: "" },
  }));

  const activeSignals = ai.signals.filter((s) => s.available);
  const aiCoverageMessage = `Active (${ai.detectorTier}): ${activeSignals.map((s) => s.name).join(", ")}. ${
    ai.mlServiceAvailable
      ? "External neural detectors contributed to this ensemble."
      : "No external neural detector output contributed. Check each signal status for whether it was not enabled, not configured, or unavailable; the remaining results use local statistical, stylometric, citation, and integrity signals."
  }`;

  const coverage: ResearchTrace[] = [
    {
      ...researched.trace,
      compared: eligible.filter((s) =>
        ["OpenAlex", "Crossref abstracts"].includes(s.provider || ""),
      ).length,
    },
    ...externalCoverage().map((entry) =>
      entry.provider === "AI text detection"
        ? {
            provider: "AI text detection",
            status: "compared" as const,
            discovered: activeSignals.length,
            compared: ai.signals.length,
            message: aiCoverageMessage,
          }
        : entry,
    ),
  ];

  return {
    methodVersion: "ink-evidence-3",
    evidence,
    integrity,
    ai,
    documentMeta: input.documentMeta,
    dialect:
      dialectRequested !== "auto" ? dialectRequested : ai.dialectDetected,
    coverage,
    text: doc.text,
    words: doc.words,
    characters: doc.characters,
    comparedSources: eligible.length,
    style,
    match,
    citations,
    phrasing: semanticMatch,
    semanticMatch,
    scholarly,
    index: input.indexTrace,
    search,
    checks: {
      web: search.status === "complete" || search.status === "partial",
      uploads: supplied.some((s) => s.kind === "upload"),
      corpus: supplied.some((s) => s.kind === "corpus"),
      citations: true,
      ai: true,
    },
  };
}
