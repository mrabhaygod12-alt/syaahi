import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { analyse, MAX_CHARS } from "../lib/ink/analyse";
import type {
  BenchmarkReliabilityBin,
  BenchmarkReportSnapshot,
  BenchmarkSubgroupMetrics,
  DetectorTier,
} from "../lib/ink/types";

interface EvalSample {
  id: string;
  label: "human" | "ai";
  domain: string;
  dialect: string;
  attack: string;
  source: string;
  model_family: string;
  text: string;
}

interface ScoredSample {
  sample: EvalSample;
  score: number; // 0..100
  normalizedScore: number; // score / 100; not a probability
  band: string;
  tier: DetectorTier;
  detectedDialect: string;
  attackRiskScore: number;
}

interface CliOptions {
  inputPath: string;
  outPath: string;
  withMlService: boolean;
  withLlm: boolean;
  threshold: number;
  corpusName?: string;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;

function parseArgs(argv: string[]): CliOptions {
  let inputPath = "data/ink-eval-corpus.jsonl";
  let outPath = "lib/ink/benchmark-snapshot.json";
  let withMlService = false;
  let withLlm = false;
  let threshold = 65;
  let corpusName: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: tsx scripts/ink-benchmark.ts [options]",
          "",
          "Options:",
          "  --input <path>        Path to JSONL evaluation corpus (default: data/ink-eval-corpus.jsonl)",
          "  --out <path>          Destination JSON snapshot (default: lib/ink/benchmark-snapshot.json)",
          "  --with-ml-service     Use configured INK_DETECTOR_URL / HF_API_TOKEN neural bridge",
          "  --with-llm            Enable LLM forensic critic when provider keys are configured",
          "  --threshold <0-100>   Decision threshold for classification metrics (default: 65)",
          "  --corpus-name <str>   Optional display name for corpusName field",
        ].join("\n"),
      );
      process.exit(0);
    } else if (arg === "--input" && argv[i + 1]) {
      inputPath = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === "--with-ml-service") {
      withMlService = true;
    } else if (arg === "--with-llm") {
      withLlm = true;
    } else if (arg === "--threshold" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        throw new Error(`Invalid --threshold value: ${argv[i]}`);
      }
      threshold = parsed;
    } else if (arg === "--corpus-name" && argv[i + 1]) {
      corpusName = argv[++i];
    }
  }

  return {
    inputPath,
    outPath,
    withMlService,
    withLlm,
    threshold,
    corpusName,
  };
}

/** Exact tie-aware AUROC via average-rank Mann-Whitney U statistic. */
function computeAuroc(rows: ScoredSample[]): number | null {
  const aiCount = rows.filter((r) => r.sample.label === "ai").length;
  const humanCount = rows.length - aiCount;
  if (aiCount === 0 || humanCount === 0) return null;

  const sorted = [...rows].sort((a, b) => a.score - b.score);
  let rankSumAi = 0;
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].score === sorted[i].score) {
      j += 1;
    }
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k += 1) {
      if (sorted[k].sample.label === "ai") {
        rankSumAi += avgRank;
      }
    }
    i = j;
  }

  const u = rankSumAi - (aiCount * (aiCount + 1)) / 2;
  return round4(u / (aiCount * humanCount));
}

function confusionAtThreshold(rows: ScoredSample[], threshold: number) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const r of rows) {
    const predAi = r.score >= threshold;
    const isAi = r.sample.label === "ai";
    if (isAi && predAi) tp += 1;
    else if (!isAi && predAi) fp += 1;
    else if (!isAi && !predAi) tn += 1;
    else fn += 1;
  }
  const total = rows.length || 1;
  const accuracy = (tp + tn) / total;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const binaryF1 =
    precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const f1Neg = 2 * tn + fp + fn > 0 ? (2 * tn) / (2 * tn + fp + fn) : 0;
  const macroF1 =
    tp + fn > 0 && tn + fp > 0 ? (binaryF1 + f1Neg) / 2 : binaryF1;

  return {
    tp,
    fp,
    tn,
    fn,
    accuracy: round4(accuracy),
    precision: round4(precision),
    recall: round4(recall),
    fpr: round4(fpr),
    binaryF1: round4(binaryF1),
    macroF1: round4(macroF1),
  };
}

/** Conservative step-ROC TPR at FPR <= targetFpr across integer thresholds 0..101. */
function computeTprAtFpr(
  rows: ScoredSample[],
  targetFpr: number,
): number | null {
  const aiRows = rows.filter((r) => r.sample.label === "ai");
  const humanRows = rows.filter((r) => r.sample.label === "human");
  if (!aiRows.length || !humanRows.length) return null;

  let bestTpr = 0;
  const thresholds = new Set<number>([101]);
  for (const r of rows) {
    thresholds.add(r.score);
    thresholds.add(r.score + 0.001);
  }

  for (const t of thresholds) {
    let fp = 0;
    for (const h of humanRows) {
      if (h.score >= t) fp += 1;
    }
    const fpr = fp / humanRows.length;
    if (fpr <= targetFpr + 1e-12) {
      let tp = 0;
      for (const a of aiRows) {
        if (a.score >= t) tp += 1;
      }
      const tpr = tp / aiRows.length;
      if (tpr > bestTpr) bestTpr = tpr;
    }
  }
  return round4(bestTpr);
}

function findOptimalF1Thresholds(rows: ScoredSample[]) {
  let bestBinary = { threshold: 65, f1: -1, macroF1: -1, fpr: 0, recall: 0, precision: 0 };
  let bestMacro = { threshold: 65, f1: -1, macroF1: -1, fpr: 0, recall: 0, precision: 0 };

  for (let t = 0; t <= 100; t += 1) {
    const m = confusionAtThreshold(rows, t);
    if (
      m.binaryF1 > bestBinary.f1 ||
      (m.binaryF1 === bestBinary.f1 && m.fpr < bestBinary.fpr)
    ) {
      bestBinary = {
        threshold: t,
        f1: m.binaryF1,
        macroF1: m.macroF1,
        fpr: m.fpr,
        recall: m.recall,
        precision: m.precision,
      };
    }
    if (
      m.macroF1 > bestMacro.macroF1 ||
      (m.macroF1 === bestMacro.macroF1 && m.fpr < bestMacro.fpr)
    ) {
      bestMacro = {
        threshold: t,
        f1: m.binaryF1,
        macroF1: m.macroF1,
        fpr: m.fpr,
        recall: m.recall,
        precision: m.precision,
      };
    }
  }
  return { bestBinary, bestMacro };
}

function computeScoreLabelGap(rows: ScoredSample[]): {
  scoreLabelGap: number;
  bins: BenchmarkReliabilityBin[];
} {
  const buckets: ScoredSample[][] = Array.from({ length: 10 }, () => []);

  for (const r of rows) {
    const binIdx = Math.min(9, Math.max(0, Math.floor(r.normalizedScore * 10)));
    buckets[binIdx].push(r);
  }

  const total = rows.length || 1;
  let scoreLabelGap = 0;
  const bins: BenchmarkReliabilityBin[] = buckets.map((bucket, idx) => {
    const lower = Math.round(idx * 10) / 100;
    const upper = Math.round((idx + 1) * 10) / 100;
    if (!bucket.length) {
      return {
        binIndex: idx,
        lower,
        upper,
        avgScore: 0,
        aiLabelShare: 0,
        count: 0,
      };
    }
    const avgScore =
      bucket.reduce((s, x) => s + x.normalizedScore, 0) / bucket.length;
    const aiLabelShare =
      bucket.filter((x) => x.sample.label === "ai").length / bucket.length;
    scoreLabelGap += (bucket.length / total) * Math.abs(aiLabelShare - avgScore);
    return {
      binIndex: idx,
      lower,
      upper,
      avgScore: round4(avgScore),
      aiLabelShare: round4(aiLabelShare),
      count: bucket.length,
    };
  });

  return {
    scoreLabelGap: round4(scoreLabelGap),
    bins,
  };
}

function buildSubgroupMetrics(
  rows: ScoredSample[],
  groupType: BenchmarkSubgroupMetrics["groupType"],
  keyFn: (s: EvalSample) => string,
  preferredOrder: string[],
  threshold: number,
): BenchmarkSubgroupMetrics[] {
  const grouped = new Map<string, ScoredSample[]>();
  for (const r of rows) {
    const key = keyFn(r.sample) || "unknown";
    const list = grouped.get(key);
    if (list) list.push(r);
    else grouped.set(key, [r]);
  }

  const keys = [...grouped.keys()].sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  return keys.map((slice) => {
    const sliceRows = grouped.get(slice)!;
    const humans = sliceRows.filter((x) => x.sample.label === "human");
    const ais = sliceRows.filter((x) => x.sample.label === "ai");
    const conf = confusionAtThreshold(sliceRows, threshold);

    const meanScoreHuman = humans.length
      ? round2(humans.reduce((s, x) => s + x.score, 0) / humans.length)
      : null;
    const meanScoreAi = ais.length
      ? round2(ais.reduce((s, x) => s + x.score, 0) / ais.length)
      : null;

    return {
      slice,
      groupType,
      total: sliceRows.length,
      humanCount: humans.length,
      aiCount: ais.length,
      auroc: computeAuroc(sliceRows),
      f1: conf.binaryF1,
      precision: conf.precision,
      recall: conf.recall,
      fpr: conf.fpr,
      tprAt1Fpr: computeTprAtFpr(sliceRows, 0.01),
      tprAt5Fpr: computeTprAtFpr(sliceRows, 0.05),
      meanScoreHuman,
      meanScoreAi,
    };
  });
}

function resolveConsensusTier(rows: ScoredSample[]): DetectorTier {
  const counts = new Map<DetectorTier, number>();
  for (const r of rows) {
    counts.set(r.tier, (counts.get(r.tier) || 0) + 1);
  }
  if (
    (counts.get("ensemble-neural-heuristic") || 0) > 0 ||
    (counts.get("ensemble-neural-calibrated") || 0) > 0
  ) {
    return "ensemble-neural-heuristic";
  }
  if ((counts.get("ensemble-statistical-llm") || 0) > 0) {
    return "ensemble-statistical-llm";
  }
  return "statistical-stylometry";
}

async function runBenchmark(opts: CliOptions) {
  const absInput = resolve(process.cwd(), opts.inputPath);
  const absOut = resolve(process.cwd(), opts.outPath);
  const relInput = relative(process.cwd(), absInput).replace(/\\/g, "/");

  const rawText = await readFile(absInput, "utf8");
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const samples: EvalSample[] = [];
  let skippedShort = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = JSON.parse(lines[i]) as Partial<EvalSample>;
    if (
      !parsed ||
      (parsed.label !== "human" && parsed.label !== "ai") ||
      typeof parsed.text !== "string"
    ) {
      throw new Error(`Invalid sample at line ${i + 1} in ${relInput}`);
    }
    const text = parsed.text.trim();
    if (text.length < 200) {
      skippedShort += 1;
      continue;
    }
    samples.push({
      id: String(parsed.id || `sample-${i + 1}`),
      label: parsed.label,
      domain: String(parsed.domain || "general"),
      dialect: String(parsed.dialect || "native"),
      attack: String(parsed.attack || "none"),
      source: String(parsed.source || "unknown"),
      model_family: String(
        parsed.model_family || (parsed.label === "human" ? "human" : "unknown"),
      ),
      text: text.slice(0, MAX_CHARS),
    });
  }

  if (samples.length === 0) {
    throw new Error(`No eligible (>=200 chars) samples found in ${relInput}`);
  }

  // Keep benchmark runs offline unless --with-ml-service is explicitly supplied.
  const prevDetectorUrl = process.env.INK_DETECTOR_URL;
  const prevHfToken = process.env.HF_API_TOKEN;
  if (!opts.withMlService) {
    delete process.env.INK_DETECTOR_URL;
    delete process.env.HF_API_TOKEN;
  }

  const startedAt = Date.now();
  const scored: ScoredSample[] = [];
  try {
    for (const sample of samples) {
      const result = await analyse({
        text: sample.text,
        allowWeb: false,
        allowResearch: false,
        verifyScholarly: false,
        useLlmForensic: opts.withLlm,
      });
      if (!result.ai) {
        throw new Error(`analyse() omitted ai report for sample ${sample.id}`);
      }
      scored.push({
        sample,
        score: result.ai.overallScore,
        normalizedScore: result.ai.overallScore / 100,
        band: result.ai.band,
        tier: result.ai.detectorTier,
        detectedDialect: result.ai.dialectDetected,
        attackRiskScore: result.ai.attackAudit.riskScore,
      });
    }
  } finally {
    if (!opts.withMlService) {
      if (prevDetectorUrl !== undefined) {
        process.env.INK_DETECTOR_URL = prevDetectorUrl;
      }
      if (prevHfToken !== undefined) {
        process.env.HF_API_TOKEN = prevHfToken;
      }
    }
  }

  const elapsedMs = Date.now() - startedAt;
  const humanCount = scored.filter((r) => r.sample.label === "human").length;
  const aiCount = scored.length - humanCount;
  const detectorTier = resolveConsensusTier(scored);

  const auroc = computeAuroc(scored) ?? 0;
  const conf = confusionAtThreshold(scored, opts.threshold);
  const optimal = findOptimalF1Thresholds(scored);
  const tprAt1Fpr = computeTprAtFpr(scored, 0.01) ?? 0;
  const tprAt5Fpr = computeTprAtFpr(scored, 0.05) ?? 0;
  const scoreDiagnostics = computeScoreLabelGap(scored);

  const byDialect = buildSubgroupMetrics(
    scored,
    "dialect",
    (s) => s.dialect,
    ["native", "esl", "hinglish"],
    opts.threshold,
  );
  const byDomain = buildSubgroupMetrics(
    scored,
    "domain",
    (s) => s.domain,
    ["academic", "technical", "general", "creative"],
    opts.threshold,
  );
  const byAttack = buildSubgroupMetrics(
    scored,
    "attack",
    (s) => s.attack,
    ["none", "paraphrased", "humanizer", "homoglyph"],
    opts.threshold,
  );
  const byModelFamily = buildSubgroupMetrics(
    scored,
    "model-family",
    (s) => s.model_family,
    [
      "human",
      "gpt-family",
      "gemini-family",
      "claude-family",
      "llama-family",
      "paraphrased-llm",
    ],
    opts.threshold,
  );

  const nativeFpr =
    byDialect.find((d) => d.slice === "native")?.fpr ?? null;
  const eslFpr = byDialect.find((d) => d.slice === "esl")?.fpr ?? null;
  const hinglishFpr =
    byDialect.find((d) => d.slice === "hinglish")?.fpr ?? null;
  const dialectFprs = byDialect
    .filter((d) => d.humanCount > 0)
    .map((d) => d.fpr);
  const maxDialectFprGap =
    dialectFprs.length >= 2
      ? round4(Math.max(...dialectFprs) - Math.min(...dialectFprs))
      : 0;

  const isCuratedDefault = relInput === "data/ink-eval-corpus.jsonl";
  const corpusName =
    opts.corpusName ||
    (isCuratedDefault
      ? "AI Ink Curated Evaluation Suite (data/ink-eval-corpus.jsonl)"
      : relInput);

  const limitations: string[] = [
    `Measured on ${scored.length} samples (${humanCount} human, ${aiCount} AI) from ${relInput} in ${elapsedMs}ms under detectorTier="${detectorTier}".`,
    "This corpus evaluation is a diagnostic of the named sample set, not an independent validation study or a general-purpose guarantee. The 0–100 output is a heuristic score, not a probability.",
  ];
  if (isCuratedDefault) {
    limitations.push(
      "data/ink-eval-corpus.jsonl is an in-repo curated stress-test suite (120–174 words/sample), NOT a third-party RAID, HC3, or MGT-Bench split. Use scripts/prepare-public-benchmarks.py + --input to benchmark external corpora.",
    );
  }
  if (detectorTier === "statistical-stylometry") {
    limitations.push(
      "Only local statistical and writing-style signals ran in this snapshot; external detector models were not evaluated. Results may not transfer to other languages, domains, model families, editing styles, or newer generators.",
    );
  }
  if (skippedShort > 0) {
    limitations.push(
      `Skipped ${skippedShort} input sample(s) under AI Ink's 200-character minimum.`,
    );
  }
  limitations.push(
    "Short excerpts (<50 words) carry high statistical variance and are placed in the 'insufficient' band in production.",
  );

  const snapshot: BenchmarkReportSnapshot = {
    version: "ai-ink-3.1-score-diagnostic",
    generatedAt: new Date().toISOString(),
    corpusName,
    detectorTier,
    modelVersions: {
      ensemble: "ai-ink-3.1",
      perplexity: "zlib-markov-ts-v1",
      stylometry: "stylometry-writing-pattern-v2",
      integrity: "unicode-integrity-v2",
      neuralBridge:
        detectorTier === "ensemble-neural-heuristic" ||
        detectorTier === "ensemble-neural-calibrated"
          ? process.env.INK_HF_MODEL || "external-ml-service"
          : "not-evaluated-in-snapshot",
      llmForensic: opts.withLlm ? "enabled" : "disabled",
    },
    sampleCount: scored.length,
    humanCount,
    aiCount,
    overall: {
      auroc,
      accuracy: conf.accuracy,
      f1: conf.binaryF1,
      precision: conf.precision,
      recall: conf.recall,
      fpr: conf.fpr,
      tprAt1Fpr,
      tprAt5Fpr,
      scoreLabelGap: scoreDiagnostics.scoreLabelGap,
      threshold: opts.threshold,
    },
    reliabilityBins: scoreDiagnostics.bins,
    byDialect,
    byDomain,
    byAttack,
    byModelFamily,
    fairnessSummary: {
      maxDialectFprGap,
      eslFalsePositiveRate: eslFpr,
      hinglishFalsePositiveRate: hinglishFpr,
      nativeFalsePositiveRate: nativeFpr,
      notes: [
        `At score threshold >=${opts.threshold}/100: Binary F1=${(conf.binaryF1 * 100).toFixed(1)}%, Macro F1=${(conf.macroF1 * 100).toFixed(1)}%, Precision=${(conf.precision * 100).toFixed(1)}%, Recall=${(conf.recall * 100).toFixed(1)}%, Overall FPR=${(conf.fpr * 100).toFixed(1)}%.`,
        `Threshold sweep (0..100): best Binary F1=${(optimal.bestBinary.f1 * 100).toFixed(1)}% at score >=${optimal.bestBinary.threshold}/100 (Recall=${(optimal.bestBinary.recall * 100).toFixed(1)}%, FPR=${(optimal.bestBinary.fpr * 100).toFixed(1)}%); best Macro F1=${(optimal.bestMacro.macroF1 * 100).toFixed(1)}% at score >=${optimal.bestMacro.threshold}/100. Threshold selection on this same corpus is exploratory, not independent validation.`,
        `Dialect FPR at score >=${opts.threshold}/100: native=${nativeFpr !== null ? `${(nativeFpr * 100).toFixed(1)}%` : "n/a"}, esl=${eslFpr !== null ? `${(eslFpr * 100).toFixed(1)}%` : "n/a"}, hinglish=${hinglishFpr !== null ? `${(hinglishFpr * 100).toFixed(1)}%` : "n/a"} (max gap ${(maxDialectFprGap * 100).toFixed(1)} pts).`,
      ],
    },
    limitations,
  };

  await mkdir(dirname(absOut), { recursive: true });
  await writeFile(absOut, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  console.log(`AI Ink Benchmark Complete (${elapsedMs}ms)`);
  console.log(`  Corpus       : ${relInput} (${scored.length} samples: ${humanCount} human / ${aiCount} AI)`);
  console.log(`  Detector Tier: ${detectorTier}`);
  console.log(`  Snapshot Out : ${relative(process.cwd(), absOut).replace(/\\/g, "/")}`);
  console.log(
    `  Overall @${opts.threshold} : AUROC=${auroc.toFixed(4)} | BinaryF1=${conf.binaryF1.toFixed(4)} | MacroF1=${conf.macroF1.toFixed(4)} | Acc=${conf.accuracy.toFixed(4)} | P=${conf.precision.toFixed(4)} | R=${conf.recall.toFixed(4)} | FPR=${conf.fpr.toFixed(4)}`,
  );
  console.log(
    `  ROC / Score gap: TPR@1%FPR=${tprAt1Fpr.toFixed(4)} | TPR@5%FPR=${tprAt5Fpr.toFixed(4)} | mean normalized-score / AI-label gap=${scoreDiagnostics.scoreLabelGap.toFixed(4)}`,
  );
  console.log(
    `  Optimal Sweep: BestBinaryF1=${optimal.bestBinary.f1.toFixed(4)} @t=${optimal.bestBinary.threshold} | BestMacroF1=${optimal.bestMacro.macroF1.toFixed(4)} @t=${optimal.bestMacro.threshold}`,
  );
  console.log("  By Dialect:");
  for (const d of byDialect) {
    console.log(
      `    - ${d.slice.padEnd(10)} n=${String(d.total).padStart(3)} (H=${d.humanCount}, AI=${d.aiCount}) | FPR=${d.fpr.toFixed(4)} | F1=${d.f1.toFixed(4)} | AUROC=${d.auroc !== null ? d.auroc.toFixed(4) : "null"} | meanH=${d.meanScoreHuman ?? "null"} | meanAI=${d.meanScoreAi ?? "null"}`,
    );
  }
  console.log("  By Domain:");
  for (const d of byDomain) {
    console.log(
      `    - ${d.slice.padEnd(10)} n=${String(d.total).padStart(3)} (H=${d.humanCount}, AI=${d.aiCount}) | FPR=${d.fpr.toFixed(4)} | F1=${d.f1.toFixed(4)} | AUROC=${d.auroc !== null ? d.auroc.toFixed(4) : "null"}`,
    );
  }
  console.log("  By Attack:");
  for (const a of byAttack) {
    console.log(
      `    - ${a.slice.padEnd(12)} n=${String(a.total).padStart(3)} (H=${a.humanCount}, AI=${a.aiCount}) | Recall=${a.recall.toFixed(4)} | F1=${a.f1.toFixed(4)} | AUROC=${a.auroc !== null ? a.auroc.toFixed(4) : "null"} | meanAI=${a.meanScoreAi ?? "null"}`,
    );
  }
  console.log("  By Model Family:");
  for (const m of byModelFamily) {
    console.log(
      `    - ${m.slice.padEnd(16)} n=${String(m.total).padStart(3)} (H=${m.humanCount}, AI=${m.aiCount}) | Recall=${m.recall.toFixed(4)} | FPR=${m.fpr.toFixed(4)} | meanAI=${m.meanScoreAi ?? "null"} | meanH=${m.meanScoreHuman ?? "null"}`,
    );
  }
}

runBenchmark(parseArgs(process.argv.slice(2))).catch((err) => {
  console.error(err);
  process.exit(1);
});
