import type { MatchReport } from "../match";
import { wordOffsets, type Segment } from "../text";
import type {
  AiAttackAudit,
  AiBand,
  AiDetectionReport,
  AttackEvasionFlag,
  DetectorSignal,
  DetectorTier,
  DialectProfile,
  InkIntegrityReport,
  ParagraphHeatItem,
  SemanticMatchSummary,
  SentenceHeatItem,
  TokenHeatSpan,
} from "../types";
import type { LlmForensicResult } from "./llm-forensic";
import type { NeuralBridgeResult } from "./neural-bridge";
import type { PerplexityAnalysis } from "./perplexity";
import type { StylometryAnalysis } from "./stylometry";

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

const FLAG_LABELS: Record<string, string> = {
  "invisible-characters": "Zero-width invisible characters",
  "latin-joiner-perturbation": "Latin-word ZWJ/ZWNJ injection",
  "direction-controls": "Bidirectional override controls",
  "mixed-script-words": "Mixed-script homoglyph words",
  "unicode-homoglyph-substitution": "Mathematical / fullwidth Unicode homoglyphs",
  "whitespace-steganography": "Unicode space / double-space steganography",
  "punctuation-jitter": "Punctuation jitter anomaly",
};

const SENTENCE_INVISIBLE_RE =
  /[\u200b\u2060\ufeff\u034f\u180e\u2061-\u2064\u202a-\u202e\u2066-\u2069]/g;
const SENTENCE_HOMOGLYPH_WORD_RE =
  /(?=[\p{L}\p{M}]*[a-zA-Z])(?=[\p{L}\p{M}]*[\u0370-\u052f\u{1D400}-\u{1D7FF}\uFF21-\uFF5A])[\p{L}\p{M}\u{1D400}-\u{1D7FF}\uFF21-\uFF5A]+/gu;
const SENTENCE_MATH_ALNUM_RE = /[\u{1D400}-\u{1D7FF}\uFF21-\uFF5A]+/gu;

export function scoreToBand(score: number): AiBand {
  if (score >= 65) return "ai-likely";
  if (score >= 35) return "uncertain";
  return "human-likely";
}

function bandVerdictLabel(band: AiBand): string {
  switch (band) {
    case "ai-likely":
      return "AI-likely pattern";
    case "uncertain":
      return "Uncertain / mixed signals";
    case "human-likely":
      return "Human-likely pattern";
    case "insufficient":
      return "Insufficient text (<50 words)";
  }
}

function buildAttackAudit(
  integrity: InkIntegrityReport,
  stylometry: StylometryAnalysis,
): { attackAudit: AiAttackAudit; signal: DetectorSignal } {
  const homoglyphCount = integrity.homoglyphCount ?? 0;
  const zeroWidthCount = integrity.zeroWidthCount ?? 0;
  const bidiCount = integrity.bidiCount ?? 0;
  const mixedScriptWords = integrity.mixedScriptWords ?? 0;
  const punctuationJitterScore = integrity.punctuationJitterScore ?? 0;
  const paraphraseRiskScore = stylometry.paraphraseRiskScore;

  const hasWhitespaceSteg = integrity.flags.some(
    (f) => f.kind === "whitespace-steganography",
  );
  const integrityBoost = Math.min(
    90,
    zeroWidthCount * 16 +
      bidiCount * 18 +
      homoglyphCount * 14 +
      mixedScriptWords * 12 +
      Math.round(punctuationJitterScore * 0.45) +
      (hasWhitespaceSteg ? 20 : 0),
  );

  const riskScore = Math.round(
    clamp(
      Math.max(
        integrityBoost,
        paraphraseRiskScore * 0.72 + integrityBoost * 0.35,
      ),
    ),
  );

  const flags: AttackEvasionFlag[] = integrity.flags.map((f) => ({
    code: f.kind,
    label: FLAG_LABELS[f.kind] || f.kind.replaceAll("-", " "),
    severity: f.severity || (f.count >= 3 ? "high" : "medium"),
    count: f.count,
    detail: f.message,
    ...(f.samples ? { samples: f.samples } : {}),
  }));

  if (paraphraseRiskScore >= 45) {
    flags.push({
      code: "synonym-swap-humanizer",
      label: "Synonym-swap humanizer pattern",
      severity: paraphraseRiskScore >= 70 ? "high" : "medium",
      count: Math.max(
        1,
        stylometry.sentences.filter((s) => s.hasHumanizerSwap).length,
      ),
      detail:
        "Elevated rare-synonym substitutions paired with formulaic scaffolding suggest automated paraphrasing or humanizer post-processing.",
    });
  }

  const effectiveWeight = riskScore >= 50 ? 0.1 : 0.01;
  const signal: DetectorSignal = {
    id: "adversarial-integrity",
    name: "Adversarial & Evasion Audit",
    category: "integrity",
    available: true,
    score: riskScore,
    weight: effectiveWeight,
    confidence: 0.9,
    status: "active",
    summary: flags.length
      ? `${flags.length} evasion/perturbation indicator${flags.length === 1 ? "" : "s"} detected (risk ${riskScore}%).`
      : "No Unicode homoglyphs, hidden controls, or humanizer perturbations detected.",
    metrics: {
      riskScore,
      homoglyphCount,
      zeroWidthCount,
      bidiCount,
      mixedScriptWords,
      punctuationJitterScore,
      paraphraseRiskScore,
    },
    detail:
      "Checks zero-width chars, Latin ZWJ/ZWNJ injection, bidi overrides, Cyrillic/Greek/Math homoglyphs, whitespace steganography, punctuation jitter, and synonym-swap evasion.",
  };

  return {
    attackAudit: {
      riskScore,
      homoglyphCount,
      zeroWidthCount,
      bidiCount,
      mixedScriptWords,
      punctuationJitterScore,
      paraphraseRiskScore,
      flags,
    },
    signal,
  };
}

function mergeTokenSpans(
  base: TokenHeatSpan[],
  extras: TokenHeatSpan[],
): TokenHeatSpan[] {
  const out = [...base];
  for (const cand of extras) {
    if (cand.end <= cand.start) continue;
    if (out.some((x) => !(cand.end <= x.start || cand.start >= x.end))) continue;
    out.push(cand);
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 10);
}

export interface EnsembleInput {
  doc: Segment;
  perplexity: PerplexityAnalysis;
  stylometry: StylometryAnalysis;
  integrity: InkIntegrityReport;
  neural: NeuralBridgeResult;
  llm: LlmForensicResult;
  dialectRequested: DialectProfile;
  match?: MatchReport;
  semanticMatch?: SemanticMatchSummary;
}

export function buildEnsembleReport(input: EnsembleInput): AiDetectionReport {
  const {
    doc,
    perplexity,
    stylometry,
    integrity,
    neural,
    llm,
    dialectRequested,
    match,
    semanticMatch,
  } = input;

  const { attackAudit, signal: integritySignal } = buildAttackAudit(
    integrity,
    stylometry,
  );

  const rawSignals: DetectorSignal[] = [
    perplexity.signal,
    neural.signals[0],
    neural.signals[1],
    neural.signals[2],
    stylometry.signal,
    llm.signal,
    integritySignal,
  ];

  const active = rawSignals.filter((s) => s.available && s.score !== null);
  const weightSum = active.reduce((sum, s) => sum + s.weight, 0) || 1;
  const signals: DetectorSignal[] = rawSignals.map((s) => ({
    ...s,
    weight:
      s.available && s.score !== null
        ? Math.round((s.weight / weightSum) * 1000) / 1000
        : 0,
  }));

  const detectorTier: DetectorTier = neural.mlServiceAvailable
    ? "ensemble-neural-calibrated"
    : llm.signal.available
      ? "ensemble-statistical-llm"
      : "statistical-stylometry";

  const temperature =
    detectorTier === "ensemble-neural-calibrated"
      ? 0.98
      : detectorTier === "ensemble-statistical-llm"
        ? 1.02
        : 1.05;

  const activeNorm = signals.filter((s) => s.available && s.score !== null);
  const pWeighted = activeNorm.length
    ? activeNorm.reduce((sum, s) => sum + ((s.score || 0) / 100) * s.weight, 0)
    : 0.5;
  const pClamped = Math.max(0.02, Math.min(0.98, pWeighted));
  const logit = Math.log(pClamped / (1 - pClamped));

  // Consensus log-odds reinforcement when independent content signals agree above threshold,
  // plus upward evasion boost when adversarial/humanizer tampering is detected.
  const perpSig = signals.find((s) => s.id === "perplexity-burstiness")?.score;
  const styloSig = signals.find((s) => s.id === "stylometry")?.score;
  const agreementShift =
    typeof perpSig === "number" &&
    typeof styloSig === "number" &&
    perpSig >= 52 &&
    styloSig >= 55
      ? 0.32
      : 0;
  const evasionShift =
    attackAudit.riskScore >= 55 ? (attackAudit.riskScore - 45) * 0.018 : 0;

  // Dialect fairness prior adjustment in logit space (stylometry already applied part of it).
  const fairnessOffset = stylometry.dialect.fairnessAdjustment;
  const fairnessDeltaLogit = fairnessOffset * 0.022;
  const calibratedProb =
    1 /
    (1 +
      Math.exp(
        -(logit + agreementShift + evasionShift + fairnessDeltaLogit) /
          temperature,
      ));

  const insufficient = doc.words < 50;
  const overallScore = insufficient
    ? Math.round(clamp(calibratedProb * 100))
    : Math.round(clamp(calibratedProb * 100));

  const band: AiBand = insufficient ? "insufficient" : scoreToBand(overallScore);

  // Confidence interval from sample size, inter-signal variance, and active tier.
  const meanActive = activeNorm.length
    ? activeNorm.reduce((s, sig) => s + (sig.score || 0), 0) / activeNorm.length
    : overallScore;
  const signalSpread = activeNorm.length
    ? Math.sqrt(
        activeNorm.reduce(
          (s, sig) => s + ((sig.score || 0) - meanActive) ** 2,
          0,
        ) / activeNorm.length,
      )
    : 15;
  const lengthUncertainty =
    doc.words < 50
      ? 24
      : doc.words < 100
        ? 14
        : doc.words < 250
          ? 10
          : doc.words < 600
            ? 8
            : 6;
  const tierFactor =
    detectorTier === "ensemble-neural-calibrated"
      ? 0.78
      : detectorTier === "ensemble-statistical-llm"
        ? 0.92
        : 1.05;
  const halfWidth = Math.max(
    4,
    Math.min(
      28,
      Math.round((lengthUncertainty + signalSpread * 0.3) * tierFactor),
    ),
  );
  const confidenceInterval: [number, number] = [
    Math.max(0, overallScore - halfWidth),
    Math.min(100, overallScore + halfWidth),
  ];

  // Build exact-match token spans index for fast per-sentence attribution.
  const offsets = match?.sources.length ? wordOffsets(doc.text) : [];
  const exactRangesBySource: Array<{
    sourceId: string;
    start: number;
    end: number;
  }> = [];
  if (match?.sources.length && offsets.length) {
    for (const row of match.sources) {
      for (const sp of row.spans) {
        const start = offsets[sp.start] ?? 0;
        const endOffset = offsets[Math.max(0, sp.end - 1)] ?? start;
        exactRangesBySource.push({
          sourceId: row.source.id,
          start,
          end: endOffset + 1,
        });
      }
    }
  }

  // Per-sentence heatmap items
  const sentences: SentenceHeatItem[] = doc.sentences.map((s, idx) => {
    const perp = perplexity.sentences[idx];
    const stylo = stylometry.sentences[idx];
    const neuralSent = neural.sentenceScores.get(idx);

    const perplexityProxy = neuralSent?.perplexityProxy ?? perp?.perplexityProxy ?? 50;
    const burstinessDelta = perp?.burstinessDelta ?? 50;
    const curvatureProxy = neuralSent?.curvatureProxy ?? perp?.curvatureProxy ?? 50;
    const stylometryScore = stylo?.stylometryScore ?? 50;

    let localRaw =
      0.42 * perplexityProxy +
      0.16 * burstinessDelta +
      0.14 * curvatureProxy +
      0.28 * stylometryScore;

    if (neuralSent) {
      localRaw = 0.45 * neuralSent.aiProbability + 0.55 * localRaw;
    }

    // Check sentence-level adversarial perturbations (zero-width, bidi, homoglyphs).
    const perturbationSpans: TokenHeatSpan[] = [];
    let hasPerturbation = false;
    for (const m of s.text.matchAll(SENTENCE_INVISIBLE_RE)) {
      hasPerturbation = true;
      perturbationSpans.push({
        start: s.start + m.index!,
        end: s.start + m.index! + m[0].length,
        text: "[ZW]",
        weight: 0.9,
        reason: "Zero-width / direction control perturbation",
      });
    }
    for (const m of s.text.matchAll(SENTENCE_HOMOGLYPH_WORD_RE)) {
      hasPerturbation = true;
      perturbationSpans.push({
        start: s.start + m.index!,
        end: s.start + m.index! + m[0].length,
        text: m[0],
        weight: 0.95,
        reason: "Mixed-script homoglyph word",
      });
    }
    for (const m of s.text.matchAll(SENTENCE_MATH_ALNUM_RE)) {
      hasPerturbation = true;
      perturbationSpans.push({
        start: s.start + m.index!,
        end: s.start + m.index! + m[0].length,
        text: m[0],
        weight: 0.9,
        reason: "Unicode mathematical alphanumeric homoglyph",
      });
    }
    if (hasPerturbation) localRaw = Math.max(localRaw, 68);

    const contextWeight = s.words < 6 ? 0.55 : 0.22;
    const smoothed =
      (1 - contextWeight) * localRaw +
      contextWeight * overallScore +
      fairnessOffset * 0.35;
    const aiProbability = Math.round(clamp(smoothed));
    const sentBand: AiBand = insufficient ? "insufficient" : scoreToBand(aiProbability);

    const reasons: string[] = [];
    if (perplexityProxy >= 62) reasons.push("Low conditional surprisal");
    if (burstinessDelta >= 64) reasons.push("Uniform sentence cadence");
    if (curvatureProxy >= 64) reasons.push("Positive probability curvature");
    if (hasPerturbation) reasons.push("Zero-width / homoglyph perturbation");
    for (const r of stylo?.reasons || []) {
      if (!reasons.includes(r)) reasons.push(r);
    }
    if (aiProbability < 35 && reasons.length === 0) {
      if (burstinessDelta < 40) {
        reasons.push("High lexical & structural burstiness");
      } else if (perplexityProxy < 38) {
        reasons.push("High token unpredictability / natural phrasing");
      } else {
        reasons.push("Natural syntactic variation");
      }
    }

    const firedSignals: string[] = [];
    if (perplexityProxy >= 55 || burstinessDelta >= 55) {
      firedSignals.push("perplexity-burstiness");
    }
    if (stylometryScore >= 55) firedSignals.push("stylometry");
    if (neuralSent && neuralSent.aiProbability >= 55) {
      firedSignals.push("neural-classifier");
    }
    if (hasPerturbation) firedSignals.push("adversarial-integrity");

    const sourceMatchIds = [
      ...new Set(
        exactRangesBySource
          .filter((r) => r.start < s.end && r.end > s.start)
          .map((r) => r.sourceId),
      ),
    ];
    const paraphraseMatchIds = [
      ...new Set(
        (semanticMatch?.candidates || [])
          .filter((c) => c.start < s.end && c.end > s.start)
          .map((c) => c.source.id),
      ),
    ];

    const neuralSentTokens = neural.tokenAttributions.filter(
      (t) => t.start >= s.start && t.end <= s.end,
    );
    const tokenSpans = mergeTokenSpans(
      stylo?.tokenSpans || [],
      [...perturbationSpans, ...neuralSentTokens],
    );

    return {
      id: `sent-${idx + 1}`,
      index: idx,
      paragraphIndex: s.paragraph,
      start: s.start,
      end: s.end,
      text: s.text,
      words: s.words,
      aiProbability,
      band: sentBand,
      perplexityProxy,
      burstinessDelta,
      curvatureProxy,
      stylometryScore,
      signals: firedSignals,
      reasons: reasons.slice(0, 5),
      sourceMatchIds,
      paraphraseMatchIds,
      tokenSpans,
    };
  });

  // Per-paragraph aggregation
  const paragraphs: ParagraphHeatItem[] = doc.paragraphs.map((p) => {
    const pSents = sentences.slice(p.sentenceStart, p.sentenceEnd);
    const pWords = pSents.reduce((sum, x) => sum + Math.max(1, x.words), 0) || 1;
    const pProb = pSents.length
      ? Math.round(
          clamp(
            pSents.reduce(
              (sum, x) => sum + x.aiProbability * Math.max(1, x.words),
              0,
            ) / pWords,
          ),
        )
      : overallScore;
    const pBand: AiBand = insufficient ? "insufficient" : scoreToBand(pProb);
    const reasonFreq = new Map<string, number>();
    for (const x of pSents) {
      for (const r of x.reasons) {
        reasonFreq.set(r, (reasonFreq.get(r) || 0) + 1);
      }
    }
    const topReasons = [...reasonFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([r]) => r);

    const dominantSignals = [
      ...new Set(pSents.flatMap((x) => x.signals)),
    ].slice(0, 3);

    const wordCount = p.text.split(/\s+/).filter(Boolean).length;
    const summary = topReasons.length
      ? `${pProb}% weighted AI signal across ${pSents.length} sentence${pSents.length === 1 ? "" : "s"} (${topReasons.join("; ")}).`
      : `${pProb}% weighted AI signal across ${pSents.length} sentence${pSents.length === 1 ? "" : "s"}.`;

    return {
      id: `para-${p.index + 1}`,
      index: p.index,
      start: p.start,
      end: p.end,
      words: wordCount,
      aiProbability: pProb,
      band: pBand,
      confidence:
        Math.round(
          clamp(0.45 + Math.min(0.42, wordCount / 220), 0.35, 0.9) * 1000,
        ) / 1000,
      summary,
      dominantSignals,
    };
  });

  const calibrationNotes: string[] = [
    `Active detector tier: ${detectorTier} (${activeNorm.length} of ${signals.length} signals active).`,
    fairnessOffset !== 0
      ? `Applied ${fairnessOffset} pt dialect fairness prior for ${stylometry.dialect.active} writing (${stylometry.dialect.markers.join("; ")}).`
      : `Dialect profile: ${stylometry.dialect.active} (no negative fairness offset required).`,
    "Empirical 10-bin ECE is evaluated at the corpus level in /ink/benchmarks (0.000 placeholder on single-document inference).",
  ];
  if (!neural.mlServiceAvailable) {
    calibrationNotes.push(
      "External neural models (Binoculars, Fast-DetectGPT, DeBERTa-v3) are unavailable in this runtime; statistical + stylometry ensemble ran locally without fabricating neural scores.",
    );
  }
  if (insufficient) {
    calibrationNotes.push(
      "Document contains fewer than 50 words; short excerpts have wide statistical variance and are placed in the 'insufficient' band.",
    );
  }

  const topActiveDrivers = [...activeNorm]
    .sort((a, b) => (b.score || 0) * b.weight - (a.score || 0) * a.weight)
    .slice(0, 2)
    .map((s) => `${s.name} (${s.score}%)`);

  const summary = insufficient
    ? `Sample has ${doc.words} words (<50 word minimum for reliable calibration). Preliminary local score ${overallScore}% [CI ${confidenceInterval[0]}–${confidenceInterval[1]}%].`
    : `${bandVerdictLabel(band)} (${overallScore}%, CI ${confidenceInterval[0]}–${confidenceInterval[1]}%) via ${detectorTier}; top drivers: ${topActiveDrivers.join(", ")}.`;

  return {
    version: "ai-ink-3.0",
    overallScore,
    confidenceInterval,
    band,
    verdictLabel: bandVerdictLabel(band),
    summary,
    dialectDetected: stylometry.dialect.detected,
    dialectRequested,
    detectorTier,
    calibration: {
      method: "logit-temperature-fairness-v1",
      temperature,
      ece: 0,
      targetFpr: 0.01,
      fairnessAdjustment: fairnessOffset,
      notes: calibrationNotes,
    },
    signals,
    paragraphs,
    sentences,
    attackAudit,
    disclaimer:
      "Probabilistic stylistic and statistical indicators are decision-support evidence, never standalone proof of academic misconduct.",
    mlServiceAvailable: neural.mlServiceAvailable,
  };
}
