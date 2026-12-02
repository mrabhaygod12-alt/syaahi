import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { BenchmarkReportSnapshot } from "./types";

export interface CompetitorFeatureRow {
  capability: string;
  aiInk: string;
  gptZero: string;
  turnitin: string;
  originality: string;
  originalityAi: string;
  copyleaks: string;
  hive: string;
}

export interface ExternalBenchmarkGuide {
  id: string;
  name: string;
  citation: string;
  command: string;
  notes: string;
}

export interface BenchmarksPayload {
  measured: boolean;
  note?: string;
  snapshotPresent: boolean;
  snapshotSource: string;
  corpusFilePresent: boolean;
  corpusSampleCount: number | null;
  snapshot: BenchmarkReportSnapshot;
  competitors: CompetitorFeatureRow[];
  externalBenchmarks: ExternalBenchmarkGuide[];
}

export const COMPETITOR_FEATURE_MATRIX: CompetitorFeatureRow[] = [
  {
    capability: "Multi-signal AI authorship ensemble",
    aiInk:
      "Perplexity/burstiness + 36-feature stylometry + optional Binoculars / Fast-DetectGPT / DeBERTa-v3 ML service + calibrated LLM rubric",
    gptZero: "Perplexity + burstiness + proprietary neural classifiers",
    turnitin: "Transformer sequence model integrated in institutional LMS",
    originality: "Fine-tuned neural classifiers + Turbo/Lite checkpoints",
    originalityAi: "Fine-tuned neural classifiers + Turbo/Lite checkpoints",
    copyleaks: "Proprietary deep learning sequence detection",
    hive: "Hosted neural text/image classification API",
  },
  {
    capability: "Sentence & token attribution",
    aiInk:
      "Sentence-level AI probability + causal reason codes + token-span highlights",
    gptZero: "Sentence highlighting + top impact factors",
    turnitin: "Sentence-band highlighting in Similarity/AI viewer",
    originality: "Sentence probability heatmap",
    originalityAi: "Sentence probability heatmap",
    copyleaks: "Phrase & sentence AI insight overlay",
    hive: "Document & span score output",
  },
  {
    capability: "ESL & Hinglish dialect fairness",
    aiInk:
      "Explicit dialect detection (ESL, Hinglish/Devanagari, Academic, Technical) with prior adjustment & subgroup FPR reporting",
    gptZero: "ESL false-positive mitigation updates (undisclosed weights)",
    turnitin: "Institutional calibration; no Hinglish subgroup telemetry",
    originality: "English-centric classifiers",
    originalityAi: "English-centric classifiers",
    copyleaks: "Multi-language models; no Hinglish fairness breakdown",
    hive: "General multi-domain API without public dialect FPR ledger",
  },
  {
    capability: "Plagiarism, paraphrase & DOI audit",
    aiInk:
      "8-word exact shingling + fuzzy paraphrase matcher + Crossref/Scopus DOI checks + OpenAlex/Tavily/Brave provenance",
    gptZero: "Plagiarism checker on paid tiers",
    turnitin: "Large institutional paper & publisher repository",
    originality: "Web plagiarism scan",
    originalityAi: "Web plagiarism scan",
    copyleaks: "Web + internal repository + paraphrase detection",
    hive: "AI detection focused (no scholarly DOI audit)",
  },
  {
    capability: "Adversarial evasion audit",
    aiInk:
      "Cyrillic/Greek/Math homoglyphs, zero-width & bidi controls, whitespace/punctuation jitter, paraphrase risk score",
    gptZero: "Basic obfuscation filtering",
    turnitin: "Character manipulation alerts (hidden text/swaps)",
    originality: "Paraphrase / humanizer-aware models",
    originalityAi: "Paraphrase / humanizer-aware models",
    copyleaks: "Hidden character detection",
    hive: "Standard text normalization",
  },
  {
    capability: "Calibration, public benchmarks & crypto proof",
    aiInk:
      "10-bin ECE & TPR@1%FPR reporting, RAID/HC3/MGT-Bench importer, SHA-256 + QR public verify link",
    gptZero: "Published marketing benchmarks; shareable links",
    turnitin: "Whitepaper FPR claims (<1% on >=300 words)",
    originality: "Published accuracy studies; shareable links",
    originalityAi: "Published accuracy studies; shareable links",
    copyleaks: "Published accuracy metrics; PDF exports",
    hive: "Enterprise SLA documentation",
  },
];

export const EXTERNAL_BENCHMARK_GUIDES: ExternalBenchmarkGuide[] = [
  {
    id: "raid",
    name: "RAID (Dugan et al., ACL 2024)",
    citation: "Multi-generator, multi-domain, adversarial attack benchmark",
    command:
      "python scripts/prepare-public-benchmarks.py --dataset raid --input raid_train.csv --output data/public-raid-eval.jsonl --english-only --min-words 120 --exclude-jsonl data/ink-eval-corpus.jsonl --balance",
    notes: "Skips blind unlabeled test.csv rows automatically.",
  },
  {
    id: "hc3",
    name: "HC3 (Guo et al., 2023)",
    citation: "Human ChatGPT Comparison Corpus across QA/academic domains",
    command:
      "python scripts/prepare-public-benchmarks.py --dataset hc3 --input hc3_all.jsonl --output data/public-hc3-eval.jsonl --english-only --min-words 80 --exclude-jsonl data/ink-eval-corpus.jsonl --balance",
    notes: "Deduplicates normalized texts with SHA-256 anti-leakage.",
  },
  {
    id: "mgt-bench",
    name: "MGT-Bench (He et al., CCS 2024)",
    citation: "Machine-Generated Text evaluation suite across essays & prompts",
    command:
      "python scripts/prepare-public-benchmarks.py --dataset mgt-bench --input Essay_LLMs.json --output data/public-mgt-eval.jsonl --min-words 100 --exclude-jsonl data/ink-eval-corpus.jsonl --balance",
    notes: "Supports both dict-of-lists and row-oriented splits.",
  },
];

function emptyBaselineSnapshot(): BenchmarkReportSnapshot {
  return {
    version: "unpopulated-baseline",
    generatedAt: new Date(0).toISOString(),
    corpusName: "External benchmark snapshot not generated yet",
    detectorTier: "statistical-stylometry",
    modelVersions: {
      perplexity: "zlib-markov-ts-v1",
      stylometry: "stylometry-36f-ts-v1",
      neuralBridge: "not-evaluated-in-snapshot",
    },
    sampleCount: 0,
    humanCount: 0,
    aiCount: 0,
    overall: {
      auroc: 0,
      accuracy: 0,
      f1: 0,
      precision: 0,
      recall: 0,
      fpr: 0,
      tprAt1Fpr: 0,
      tprAt5Fpr: 0,
      ece: 0,
      brierScore: 0,
      threshold: 65,
    },
    reliabilityBins: [],
    byDialect: [],
    byDomain: [],
    byAttack: [],
    byModelFamily: [],
    fairnessSummary: {
      maxDialectFprGap: 0,
      eslFalsePositiveRate: null,
      hinglishFalsePositiveRate: null,
      nativeFalsePositiveRate: null,
      notes: [
        "No benchmark snapshot file (lib/ink/benchmark-snapshot.json) has been generated yet.",
        "Run the evaluation harness against data/ink-eval-corpus.jsonl or prepared RAID/HC3/MGT-Bench JSONL splits to populate live metrics.",
      ],
    },
    limitations: [
      "Benchmark snapshot has not been populated yet; metrics remain unmeasured (0) rather than fabricated.",
      "Local statistical + stylometry detectors do not match GPU Binoculars / Fast-DetectGPT / DeBERTa-v3 recall on heavily paraphrased LLM text unless INK_DETECTOR_URL or HF_API_TOKEN is configured.",
      "Short excerpts (< 50 words) carry high variance and default to the 'insufficient' band.",
    ],
  };
}

export async function loadBenchmarkSnapshot(): Promise<{
  snapshotPresent: boolean;
  snapshot: BenchmarkReportSnapshot;
}> {
  const snapshotPath = resolve(process.cwd(), "lib/ink/benchmark-snapshot.json");
  if (!existsSync(snapshotPath)) {
    return {
      snapshotPresent: false,
      snapshot: emptyBaselineSnapshot(),
    };
  }
  try {
    const raw = await readFile(snapshotPath, "utf8");
    const parsed = JSON.parse(raw) as BenchmarkReportSnapshot;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.sampleCount === "number" &&
      parsed.overall &&
      Array.isArray(parsed.reliabilityBins)
    ) {
      return {
        snapshotPresent: true,
        snapshot: parsed,
      };
    }
  } catch {
    /* Fall through to honest unpopulated baseline */
  }
  return {
    snapshotPresent: false,
    snapshot: emptyBaselineSnapshot(),
  };
}

export async function getBenchmarksPayload(): Promise<BenchmarksPayload> {
  const { snapshotPresent, snapshot } = await loadBenchmarkSnapshot();
  const corpusPath = resolve(process.cwd(), "data/ink-eval-corpus.jsonl");
  const corpusFilePresent = existsSync(corpusPath);
  let corpusSampleCount: number | null = null;
  if (corpusFilePresent) {
    try {
      const content = await readFile(corpusPath, "utf8");
      corpusSampleCount = content
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0).length;
    } catch {
      corpusSampleCount = null;
    }
  }

  return {
    measured: snapshotPresent,
    note: snapshotPresent
      ? undefined
      : "External benchmark snapshot (lib/ink/benchmark-snapshot.json) has not been generated yet. Run the offline evaluation runner to populate measured AUROC, ECE, TPR@1%FPR, and subgroup metrics.",
    snapshotPresent,
    snapshotSource: snapshotPresent
      ? "lib/ink/benchmark-snapshot.json"
      : "unpopulated-baseline",
    corpusFilePresent,
    corpusSampleCount,
    snapshot,
    competitors: COMPETITOR_FEATURE_MATRIX,
    externalBenchmarks: EXTERNAL_BENCHMARK_GUIDES,
  };
}
