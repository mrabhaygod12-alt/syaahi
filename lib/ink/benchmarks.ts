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
    capability: "What the AI-writing result is",
    aiInk:
      "Weighted local writing-pattern proxies plus an optional external detector response; not population-calibrated or proof of authorship",
    gptZero: "Vendor publishes a model card and benchmark material; implementation details are partly proprietary",
    turnitin: "Separate AI-writing report; model internals are proprietary",
    originality: "Versioned scores and passage highlights; model internals are proprietary",
    originalityAi: "Versioned scores and passage highlights; model internals are proprietary",
    copyleaks: "Section classifications and AI Logic explanations; model internals are proprietary",
    hive: "Product and model details depend on the configured API",
  },
  {
    capability: "Sentence & token attribution",
    aiInk:
      "Sentence-level writing-pattern signals and reason cues; these are associations, not causal explanations",
    gptZero: "Sentence highlighting + top impact factors",
    turnitin: "Sentence-band highlighting in Similarity/AI viewer",
    originality: "Passage highlights (see current product documentation)",
    originalityAi: "Passage highlights (see current product documentation)",
    copyleaks: "Phrase & sentence AI insight overlay",
    hive: "Document & span score output",
  },
  {
    capability: "Language and subgroup validation",
    aiInk:
      "Descriptive language/context profile; no score correction or subgroup fairness claim without a measured evaluation",
    gptZero: "Use its current model card for language-, domain-, and length-specific results",
    turnitin: "Supported languages and qualifying-text rules are documented by the vendor",
    originality: "Coverage varies by current model and language",
    originalityAi: "Coverage varies by current model and language",
    copyleaks: "Language and explanation coverage vary by feature",
    hive: "Coverage depends on configured model and API",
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
      "Separate Unicode and text-integrity checks; they do not establish AI authorship or detect every humanizer",
    gptZero: "Feature coverage depends on current product and scan mode",
    turnitin: "Current documentation describes AI paraphrase and bypasser categories",
    originality: "See the current model documentation for supported inputs",
    originalityAi: "See the current model documentation for supported inputs",
    copyleaks: "API documentation describes text-manipulation alerts",
    hive: "Feature coverage depends on configured product and API",
  },
  {
    capability: "Evaluation scope and result-sharing",
    aiInk:
      "Corpus-scoped discrimination and error metrics; no vendor head-to-head result; signed report sharing is separate from detector validity",
    gptZero: "Vendor-published evaluations are version and corpus specific",
    turnitin: "Vendor product guidance is not a shared benchmark with AI Ink",
    originality: "Vendor-published evaluations are version and corpus specific",
    originalityAi: "Vendor-published evaluations are version and corpus specific",
    copyleaks: "Vendor-published evaluations are version and corpus specific",
    hive: "No directly comparable Syaahii evaluation is available",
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
      stylometry: "stylometry-writing-pattern-v2",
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
      scoreLabelGap: 0,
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
      "This snapshot evaluates local statistical and writing-style heuristics only. An external model is included only when an explicitly configured detector endpoint or reviewed Hugging Face classifier actually returns a usable result.",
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
      : "No current benchmark snapshot is available. Run the offline evaluation runner on a documented, representative corpus before publishing accuracy or calibration claims.",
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
