import { auditIntegrity } from "../integrity";
import type { MatchReport } from "../match";
import { segment, type Segment } from "../text";
import type {
  AiDetectionReport,
  DialectProfile,
  InkIntegrityReport,
  SemanticMatchSummary,
} from "../types";
import { buildEnsembleReport } from "./ensemble";
import { runLlmForensic } from "./llm-forensic";
import { queryNeuralBridge } from "./neural-bridge";
import { analysePerplexity } from "./perplexity";
import { analyseStylometry, detectDialectProfile } from "./stylometry";

export interface DetectAiOptions {
  dialect?: DialectProfile;
  useLlmForensic?: boolean;
  segment?: Segment;
  integrity?: InkIntegrityReport;
  match?: MatchReport;
  semanticMatch?: SemanticMatchSummary;
}

export async function detectAi(
  rawText: string,
  opts: DetectAiOptions = {},
): Promise<AiDetectionReport> {
  const doc = opts.segment || segment(rawText);
  const dialectRequested = opts.dialect || "auto";
  const integrity = opts.integrity || auditIntegrity(rawText);

  const perplexity = analysePerplexity(rawText, doc);
  const stylometry = analyseStylometry(rawText, {
    dialect: dialectRequested,
    segment: doc,
  });

  const [neural, llm] = await Promise.all([
    queryNeuralBridge(doc.text, doc.sentences, stylometry.dialect.active),
    runLlmForensic(doc.text, {
      useLlmForensic: opts.useLlmForensic,
      dialect: stylometry.dialect.active,
    }),
  ]);

  return buildEnsembleReport({
    doc,
    perplexity,
    stylometry,
    integrity,
    neural,
    llm,
    dialectRequested,
    match: opts.match,
    semanticMatch: opts.semanticMatch,
  });
}

export {
  analysePerplexity,
  analyseStylometry,
  buildEnsembleReport,
  detectDialectProfile,
  queryNeuralBridge,
  runLlmForensic,
};
