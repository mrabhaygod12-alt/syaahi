import { deflateRawSync } from "node:zlib";
import { segment, tokens, type Segment, type Sentence } from "../text";
import type { DetectorSignal } from "../types";

export interface SentencePerplexityResult {
  index: number;
  start: number;
  end: number;
  /** Mean character n-gram surprisal in bits/char (lower = more predictable). */
  surprisal: number;
  /** Marginal zlib compressed bytes per character given preceding context. */
  condCompressRatio: number;
  /** 0–100 word predictability score against frequency & LLM priors. */
  tokenPredictability: number;
  /** 0–100 AI-likeness proxy from low perplexity / high predictability. */
  perplexityProxy: number;
  /** 0–100 local cadence flatness (higher = matches flat AI uniformity, lower = bursty jump). */
  burstinessDelta: number;
  /** 0–100 perturbation curvature proxy (positive curvature around likelihood mode). */
  curvatureProxy: number;
}

export interface PerplexityAnalysis {
  signal: DetectorSignal;
  sentences: SentencePerplexityResult[];
  metrics: {
    meanSurprisal: number;
    stdSurprisal: number;
    burstinessIndex: number;
    compressionRatio: number;
    uniformWindowShare: number;
    tokenPredictability: number;
    condCompressBitsPerChar: number;
    meanCurvature: number;
  };
}

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const scale = (value: number, lo: number, hi: number) =>
  clamp(((value - lo) / (hi - lo)) * 100);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Neutral multi-domain standard English reference background (~6 KB) used to
 * build the baseline character n-gram distribution and stabilize short-context
 * conditional zlib compression headers.
 */
const REFERENCE_CORPUS = `
Libraries and public archives preserve written records across centuries of institutional change. When historians examine correspondence from nineteenth-century port cities, they compare shipping manifests, customs ledgers, and personal diaries to reconstruct how merchants managed credit during seasonal storms. A single diary entry rarely establishes a broad economic pattern on its own, yet several independent notebooks can corroborate delivery delays, commodity prices, and harbor closures.
In classical mechanics, the motion of a rigid body under external torque depends on both its mass distribution and the axis of rotation. Engineers measure angular momentum in laboratory experiments by timing pendulums, flywheels, and low-friction bearings under steady illumination. Small calibration errors in sensor placement can distort acceleration curves if researchers neglect air resistance or thermal drift in metal housings.
Freshwater ecosystems respond sensitively to shifts in nutrient runoff, sediment load, and seasonal rainfall. Biologists sampling streams above and below agricultural terraces record dissolved oxygen, benthic macroinvertebrates, and riparian shade throughout spring and autumn. Because heavy storms mobilize fine silt within hours, continuous turbidity loggers reveal pulses that monthly grab samples routinely miss.
Linguists documenting regional speech patterns observe how vocabulary borrows freely across trade routes, workplaces, and neighborhood schools. Speakers switch effortlessly between formal registers in written petitions and informal idioms around family kitchens. Recording natural conversation requires patience, clear consent, and careful transcription of pauses, overlaps, and tonal shifts.
In software architecture, separating storage logic from business rules allows teams to verify core behavior without spinning up external databases. Pure deterministic modules accept structured inputs, enforce explicit bounds, and return transparent diagnostics when optional network services remain offline. Automated test suites then check boundary conditions, encoding edge cases, and latency budgets before deployment.
Modern expository writing frequently explains complex processes by outlining causes, constraints, and practical trade-offs in sequential paragraphs. Readers expect each section to connect logically to the preceding claim through clear transitions, consistent terminology, and balanced evidence. When prose relies heavily on broad generalizations instead of concrete examples, arguments often feel abstract even when the grammar remains polished and fluent.
Furthermore, systematic review processes require careful attention to methodological consistency, clear presentation of findings, and transparent documentation of limitations. Moreover, effective communication bridges technical detail and accessible explanation so diverse audiences can evaluate conclusions independently. Consequently, combining quantitative measurement with qualitative context provides a comprehensive foundation for sound decision-making across academic and professional settings.
`.trim();

/** High-frequency English closed-class & common expository words. */
const COMMON_CORE_WORDS = new Set([
  "the", "be", "to", "of", "and", "a", "in", "that", "have", "i", "it", "for",
  "not", "on", "with", "he", "as", "you", "do", "at", "this", "but", "his",
  "by", "from", "they", "we", "say", "her", "she", "or", "an", "will", "my",
  "one", "all", "would", "there", "their", "what", "so", "up", "out", "if",
  "about", "who", "get", "which", "go", "me", "when", "make", "can", "like",
  "time", "no", "just", "him", "know", "take", "people", "into", "year", "your",
  "good", "some", "could", "them", "see", "other", "than", "then", "now", "look",
  "only", "come", "its", "over", "think", "also", "back", "after", "use", "two",
  "how", "our", "work", "first", "well", "way", "even", "new", "want", "because",
  "any", "these", "give", "day", "most", "us", "is", "are", "was", "were", "been",
  "has", "had", "does", "did", "may", "might", "must", "should", "such", "each",
  "more", "many", "much", "very", "where", "while", "through", "between", "both",
  "under", "before", "during", "without", "within", "across", "against", "among",
  "however", "therefore", "although", "though", "since", "unless", "until",
]);

/** Safe, high-probability LLM academic boilerplate tokens. */
const SAFE_LLM_WORDS = new Set([
  "crucial", "vital", "pivotal", "significant", "essential", "important",
  "comprehensive", "complex", "complexities", "diverse", "various", "numerous",
  "multifaceted", "dynamic", "evolving", "innovative", "robust", "seamless",
  "effective", "efficient", "sustainable", "transformative", "profound",
  "impact", "role", "landscape", "realm", "framework", "approach", "strategy",
  "methodology", "mechanism", "perspective", "context", "dimension", "aspect",
  "factor", "element", "potential", "capability", "opportunity", "challenge",
  "solution", "system", "process", "environment", "understanding", "insight",
  "facilitate", "leverage", "utilize", "enhance", "optimize", "foster",
  "promote", "ensure", "address", "navigate", "harness", "unlock", "underscore",
  "highlight", "demonstrate", "emphasize", "illustrate", "revolutionize",
  "furthermore", "moreover", "additionally", "consequently", "nevertheless",
  "ultimately", "notably", "significantly", "increasingly", "particularly",
  "predominantly", "holistic", "paradigm", "testament", "tapestry",
]);

interface CharModel {
  c1: Map<string, number>;
  c2: Map<string, number>;
  c3: Map<string, number>;
  c4: Map<string, number>;
  c5: Map<string, number>;
  total: number;
}

function addTextToCharModel(model: CharModel, raw: string, delta: number) {
  const padded = `\u0002\u0002\u0002\u0002${raw.toLowerCase().replace(/\s+/g, " ")}\u0003`;
  for (let i = 4; i < padded.length; i += 1) {
    const ch = padded[i];
    const g2 = padded.slice(i - 1, i + 1);
    const g3 = padded.slice(i - 2, i + 1);
    const g4 = padded.slice(i - 3, i + 1);
    const g5 = padded.slice(i - 4, i + 1);

    model.total += delta;
    model.c1.set(ch, Math.max(0, (model.c1.get(ch) || 0) + delta));
    model.c2.set(g2, Math.max(0, (model.c2.get(g2) || 0) + delta));
    model.c3.set(g3, Math.max(0, (model.c3.get(g3) || 0) + delta));
    model.c4.set(g4, Math.max(0, (model.c4.get(g4) || 0) + delta));
    model.c5.set(g5, Math.max(0, (model.c5.get(g5) || 0) + delta));
  }
}

function createCharModel(seedText = ""): CharModel {
  const model: CharModel = {
    c1: new Map(),
    c2: new Map(),
    c3: new Map(),
    c4: new Map(),
    c5: new Map(),
    total: 0,
  };
  if (seedText) addTextToCharModel(model, seedText, 1);
  return model;
}

let cachedRefModel: CharModel | null = null;
function getRefCharModel(): CharModel {
  if (!cachedRefModel) {
    cachedRefModel = createCharModel(REFERENCE_CORPUS);
  }
  return cachedRefModel;
}

/**
 * Interpolated character 1..5-gram cross-entropy (bits per character).
 * Combines 5-gram and 4-gram backoff distributions with Laplace smoothing.
 */
function charSurprisalBits(model: CharModel, raw: string): number {
  const clean = raw.toLowerCase().replace(/\s+/g, " ").trim();
  if (!clean.length) return 4.5;
  const padded = `\u0002\u0002\u0002\u0002${clean}\u0003`;
  const vocab = Math.max(32, model.c1.size || 32);
  const total = Math.max(1, model.total);
  let bits = 0;
  let count = 0;

  for (let i = 4; i < padded.length; i += 1) {
    const ch = padded[i];
    const p1 = ((model.c1.get(ch) || 0) + 0.5) / (total + 0.5 * vocab);

    const ctx1 = padded[i - 1];
    const c1Ctx = model.c1.get(ctx1) || 0;
    const p2 = ((model.c2.get(ctx1 + ch) || 0) + 0.35 * p1) / (c1Ctx + 0.35);

    const ctx2 = padded.slice(i - 2, i);
    const c2Ctx = model.c2.get(ctx2) || 0;
    const p3 = ((model.c3.get(ctx2 + ch) || 0) + 0.45 * p2) / (c2Ctx + 0.45);

    const ctx3 = padded.slice(i - 3, i);
    const c3Ctx = model.c3.get(ctx3) || 0;
    const p4 = ((model.c4.get(ctx3 + ch) || 0) + 0.6 * p3) / (c3Ctx + 0.6);

    const ctx4 = padded.slice(i - 4, i);
    const c4Ctx = model.c4.get(ctx4) || 0;
    const p5 = ((model.c5.get(ctx4 + ch) || 0) + 0.75 * p4) / (c4Ctx + 0.75);

    const prob = Math.max(1e-6, 0.34 * p5 + 0.4 * p4 + 0.18 * p3 + 0.08 * p2);
    bits += -Math.log2(prob);
    count += 1;
  }

  return count ? bits / count : 4.5;
}

function deflateLen(text: string): number {
  return deflateRawSync(Buffer.from(text, "utf8"), { level: 6 }).length;
}

/**
 * Conditional zlib compression cross-entropy ratio for a single sentence given
 * preceding document context (prefixed with REFERENCE_CORPUS to stabilize headers).
 */
function conditionalCompressionRatio(context: string, sentence: string): number {
  const charCount = Math.max(1, [...sentence].length);
  const fullContext = `${REFERENCE_CORPUS}\n${context}`.slice(-2400);
  const baseCompressed = deflateLen(fullContext);
  const jointCompressed = deflateLen(`${fullContext}\n${sentence}`);
  const marginalBytes = Math.max(1, jointCompressed - baseCompressed);
  // Normalize by character length so multi-byte scripts (Devanagari) aren't skewed.
  return Math.max(0.08, Math.min(1.3, marginalBytes / charCount));
}

function sentenceTokenPredictability(
  sentText: string,
  docWordFreq: Map<string, number>,
  docTotalWords: number,
): number {
  const words = tokens(sentText);
  if (!words.length) return 50;

  let commonHits = 0;
  let safeLlmHits = 0;
  let concreteHits = 0;
  let docRepeatedHits = 0;

  for (const w of words) {
    if (COMMON_CORE_WORDS.has(w)) commonHits += 1;
    if (SAFE_LLM_WORDS.has(w)) safeLlmHits += 1;
    if (/\d/.test(w)) {
      concreteHits += 1.8;
    } else if (
      w.length >= 4 &&
      !COMMON_CORE_WORDS.has(w) &&
      !SAFE_LLM_WORDS.has(w) &&
      !/(?:tion|sion|ment|ness|ity|ance|ence|izing|ising|ized|ised)$/i.test(w) &&
      (docWordFreq.get(w) || 0) <= 1 &&
      w.length <= 8
    ) {
      concreteHits += 0.35;
    }
    if ((docWordFreq.get(w) || 0) >= 2 && !COMMON_CORE_WORDS.has(w)) {
      docRepeatedHits += 1;
    }
  }

  // Quoted dialogue, specific numbers, contractions, or personal pronouns lower AI predictability.
  const hasQuote = /["“”]/.test(sentText);
  const hasDigit = /\d/.test(sentText);
  const hasContraction = /\b[a-z]+(?:'t|'re|'ve|'ll|'d|'m)\b/i.test(sentText);
  const hasFirstPerson = /\b(?:i|i'm|i've|i'd|my|me|we|our|us)\b/i.test(sentText);

  const commonShare = commonHits / words.length;
  const safeLlmShare = safeLlmHits / words.length;
  const docRepeatShare = docTotalWords > 30 ? docRepeatedHits / words.length : 0;
  const concreteShare = concreteHits / words.length;

  let raw =
    26 +
    scale(commonShare, 0.24, 0.62) * 0.28 +
    scale(safeLlmShare, 0, 0.12) * 0.48 +
    scale(docRepeatShare, 0.03, 0.28) * 0.18 -
    scale(concreteShare, 0.12, 0.48) * 0.22;

  if (hasDigit) raw -= 16;
  if (hasQuote) raw -= 10;
  if (hasContraction && safeLlmHits === 0) raw -= 10;
  if (hasFirstPerson && safeLlmHits === 0) raw -= 12;
  if (!hasDigit && !hasQuote && !hasContraction && !hasFirstPerson && words.length >= 12) {
    raw += 12;
  }

  return Math.round(clamp(raw));
}

/**
 * Deterministic local perturbation curvature proxy (Fast-DetectGPT-inspired):
 * measures whether small non-function word perturbations consistently raise
 * surprisal relative to the unperturbed sentence (higher = sharper likelihood peak).
 */
function localCurvatureProxy(
  sentText: string,
  refModel: CharModel,
  docModel: CharModel,
  baseSurprisal: number,
  perplexityProxy: number,
): number {
  const words = sentText.split(/\s+/).filter(Boolean);
  if (words.length < 5) return Math.round(perplexityProxy * 0.6);

  const candidateIndices: number[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const clean = words[i].toLowerCase().replace(/[^a-z]/g, "");
    if (clean.length >= 5 && !COMMON_CORE_WORDS.has(clean)) {
      candidateIndices.push(i);
    }
  }
  if (!candidateIndices.length) return Math.round(perplexityProxy * 0.65);

  const altStems = ["quixotic", "tangential", "peculiar", "awkward", "granular"];
  let deltaSum = 0;
  const trials = Math.min(3, candidateIndices.length);
  for (let t = 0; t < trials; t += 1) {
    const idx = candidateIndices[Math.floor((t * candidateIndices.length) / trials)];
    const perturbed = [...words];
    perturbed[idx] = altStems[(idx + t) % altStems.length];
    const joined = perturbed.join(" ");
    const pertSurprisal =
      0.6 * charSurprisalBits(refModel, joined) +
      0.4 * charSurprisalBits(docModel, joined);
    deltaSum += pertSurprisal - baseSurprisal;
  }

  const meanDelta = deltaSum / trials;
  // Positive delta paired with low initial surprisal yields high probability curvature.
  const deltaComponent = scale(meanDelta, -0.05, 0.22);
  return Math.round(clamp(0.45 * deltaComponent + 0.55 * perplexityProxy));
}

function sampleIndices(total: number, maxSamples: number): Set<number> {
  const out = new Set<number>();
  if (total <= maxSamples) {
    for (let i = 0; i < total; i += 1) out.add(i);
    return out;
  }
  for (let k = 0; k < maxSamples; k += 1) {
    out.add(Math.floor((k * total) / maxSamples));
  }
  return out;
}

function buildWindows(sents: Sentence[], fallbackText: string): string[] {
  if (sents.length >= 3) {
    const step = sents.length > 60 ? Math.ceil(sents.length / 60) : 1;
    const windows: string[] = [];
    for (let i = 0; i + 2 < sents.length; i += step) {
      windows.push(
        `${sents[i].text} ${sents[i + 1].text} ${sents[i + 2].text}`,
      );
      if (windows.length >= 60) break;
    }
    return windows;
  }
  const chunkSize = Math.max(120, Math.floor(fallbackText.length / 3));
  const chunks: string[] = [];
  for (let i = 0; i < fallbackText.length; i += Math.max(60, Math.floor(chunkSize / 2))) {
    const slice = fallbackText.slice(i, i + chunkSize).trim();
    if (slice.length >= 60) chunks.push(slice);
    if (chunks.length >= 12) break;
  }
  return chunks.length ? chunks : [fallbackText];
}

export function analysePerplexity(
  input: string,
  existingSegment?: Segment,
): PerplexityAnalysis {
  const doc = existingSegment || segment(input);
  const sents = doc.sentences;
  const refModel = getRefCharModel();
  const docModel = createCharModel(doc.text);

  const allWords = tokens(doc.text);
  const docWordFreq = new Map<string, number>();
  for (const w of allWords) {
    docWordFreq.set(w, (docWordFreq.get(w) || 0) + 1);
  }

  // Document-wide compression ratio (normalized per character as well).
  const rawBytes = Math.max(1, Buffer.byteLength(doc.text, "utf8"));
  const compressedBytes = deflateLen(doc.text);
  const compressionRatio = round3(compressedBytes / rawBytes);

  // Sliding-window compression variance across document windows.
  const windows = buildWindows(sents, doc.text);
  const windowRatios = windows.map((w) => {
    const chars = Math.max(1, [...w].length);
    return deflateLen(w) / chars;
  });
  const sortedWin = [...windowRatios].sort((a, b) => a - b);
  const medianWin = sortedWin.length
    ? sortedWin[Math.floor(sortedWin.length / 2)]
    : 0.55;
  const uniformWindows = windowRatios.filter(
    (r) => Math.abs(r - medianWin) <= 0.045,
  ).length;
  const uniformWindowShare = round3(
    windowRatios.length ? uniformWindows / windowRatios.length : 0.5,
  );

  // Cap per-sentence conditional zlib invocations for 120k-char scalability.
  const sampledZlib = sampleIndices(sents.length, 110);
  const rawResults: Array<{
    index: number;
    start: number;
    end: number;
    words: number;
    surprisal: number;
    condCompressRatio: number;
    tokenPredictability: number;
    perplexityProxy: number;
    curvatureProxy: number;
  }> = [];

  let rollingContext = "";
  let lastValidCondRatio = 0.45;

  for (let i = 0; i < sents.length; i += 1) {
    const s = sents[i];
    // Leave-one-out removal from adaptive document model so sentence doesn't predict itself.
    if (sents.length > 1) addTextToCharModel(docModel, s.text, -1);

    const refBits = charSurprisalBits(refModel, s.text);
    const docBits =
      sents.length > 2 ? charSurprisalBits(docModel, s.text) : refBits;
    const docWeight = sents.length >= 6 ? 0.35 : sents.length >= 3 ? 0.2 : 0;
    const surprisal = (1 - docWeight) * refBits + docWeight * docBits;

    let condCompressRatio = lastValidCondRatio;
    if (sampledZlib.has(i)) {
      condCompressRatio = conditionalCompressionRatio(rollingContext, s.text);
      lastValidCondRatio = condCompressRatio;
    }

    if (sents.length > 1) addTextToCharModel(docModel, s.text, 1);

    rollingContext = `${rollingContext}\n${s.text}`.slice(-1800);

    const tokenPredictability = sentenceTokenPredictability(
      s.text,
      docWordFreq,
      allWords.length,
    );

    // Lower surprisal + lower conditional compression + higher token predictability -> higher AI proxy.
    const surprisalRisk = scale(surprisal, 4.95, 3.6);
    const compressRisk = scale(condCompressRatio, 0.55, 0.36);
    const perplexityProxy = Math.round(
      clamp(
        0.44 * surprisalRisk +
          0.24 * compressRisk +
          0.32 * tokenPredictability,
      ),
    );

    const curvatureProxy = localCurvatureProxy(
      s.text,
      refModel,
      docModel,
      surprisal,
      perplexityProxy,
    );

    rawResults.push({
      index: i,
      start: s.start,
      end: s.end,
      words: s.words,
      surprisal: round3(surprisal),
      condCompressRatio: round3(condCompressRatio),
      tokenPredictability,
      perplexityProxy,
      curvatureProxy,
    });
  }

  const surprisals = rawResults.map((r) => r.surprisal);
  const meanSurprisal = surprisals.length
    ? surprisals.reduce((a, b) => a + b, 0) / surprisals.length
    : 2.6;
  const varianceSurprisal = surprisals.length
    ? surprisals.reduce((sum, x) => sum + (x - meanSurprisal) ** 2, 0) /
      surprisals.length
    : 0;
  const stdSurprisal = Math.sqrt(varianceSurprisal);

  const condRatios = rawResults.map((r) => r.condCompressRatio);
  const meanCondRatio = condRatios.length
    ? condRatios.reduce((a, b) => a + b, 0) / condRatios.length
    : 0.45;
  const stdCondRatio = condRatios.length
    ? Math.sqrt(
        condRatios.reduce((sum, x) => sum + (x - meanCondRatio) ** 2, 0) /
          condRatios.length,
      )
    : 0;

  // Adjacent sentence entropy jump captures sequential burstiness.
  let adjDiffSum = 0;
  for (let i = 1; i < rawResults.length; i += 1) {
    adjDiffSum += Math.abs(rawResults[i].surprisal - rawResults[i - 1].surprisal);
  }
  const meanAdjSurprisalDiff =
    rawResults.length > 1 ? adjDiffSum / (rawResults.length - 1) : 0;

  // Classic normalized burstiness index in [-1, 1] shifted to interpretable metric.
  const surprisalCv = meanSurprisal ? stdSurprisal / meanSurprisal : 0;
  const condCv = meanCondRatio ? stdCondRatio / meanCondRatio : 0;
  const rawBurstiness =
    0.5 * surprisalCv + 0.3 * condCv + 0.2 * meanAdjSurprisalDiff;
  const burstinessIndex = round3(
    (stdSurprisal - meanSurprisal) / Math.max(0.001, stdSurprisal + meanSurprisal),
  );

  // Per-sentence burstinessDelta (0..100 where higher = flatter / closer to uniform AI cadence).
  const docSentenceMeanWords = sents.length
    ? sents.reduce((s, x) => s + x.words, 0) / sents.length
    : 15;

  const sentenceResults: SentencePerplexityResult[] = rawResults.map((r, i) => {
    const prev = i > 0 ? rawResults[i - 1] : r;
    const next = i + 1 < rawResults.length ? rawResults[i + 1] : r;
    const localSurprisalSwing =
      (Math.abs(r.surprisal - prev.surprisal) +
        Math.abs(r.surprisal - next.surprisal)) /
      2;
    const localLenRatio = docSentenceMeanWords
      ? Math.abs(r.words - docSentenceMeanWords) / docSentenceMeanWords
      : 0;
    const localCompressSwing = Math.abs(r.condCompressRatio - meanCondRatio);

    // Higher local swing => lower burstinessDelta (more human bursty).
    const flatnessFromSurprisal = scale(localSurprisalSwing, 0.35, 0.04);
    const flatnessFromLength = scale(localLenRatio, 0.55, 0.08);
    const flatnessFromCompress = scale(localCompressSwing, 0.09, 0.015);
    const burstinessDelta = Math.round(
      clamp(
        0.45 * flatnessFromSurprisal +
          0.35 * flatnessFromLength +
          0.2 * flatnessFromCompress,
      ),
    );

    return {
      index: r.index,
      start: r.start,
      end: r.end,
      surprisal: r.surprisal,
      condCompressRatio: r.condCompressRatio,
      tokenPredictability: r.tokenPredictability,
      perplexityProxy: r.perplexityProxy,
      burstinessDelta,
      curvatureProxy: r.curvatureProxy,
    };
  });

  const meanPerplexityProxy = sentenceResults.length
    ? sentenceResults.reduce((s, r) => s + r.perplexityProxy, 0) /
      sentenceResults.length
    : 50;
  const meanTokenPredictability = sentenceResults.length
    ? sentenceResults.reduce((s, r) => s + r.tokenPredictability, 0) /
      sentenceResults.length
    : 50;
  const meanCurvature = sentenceResults.length
    ? sentenceResults.reduce((s, r) => s + r.curvatureProxy, 0) /
      sentenceResults.length
    : 50;

  const burstinessFlatnessRisk = scale(rawBurstiness, 0.22, 0.06);
  const windowFlatnessRisk = scale(uniformWindowShare, 0.4, 0.92);
  const docCompressRisk = scale(meanCondRatio, 0.54, 0.36);

  const score = Math.round(
    clamp(
      0.42 * meanPerplexityProxy +
        0.24 * burstinessFlatnessRisk +
        0.12 * windowFlatnessRisk +
        0.12 * docCompressRisk +
        0.1 * meanCurvature,
    ),
  );

  const confidence = round3(
    clamp(0.45 + Math.min(0.45, doc.words / 700), 0.35, 0.9),
  );

  const metrics = {
    meanSurprisal: round3(meanSurprisal),
    stdSurprisal: round3(stdSurprisal),
    burstinessIndex,
    compressionRatio,
    uniformWindowShare,
    tokenPredictability: Math.round(meanTokenPredictability),
    condCompressBitsPerChar: round3(meanCondRatio * 8),
    meanCurvature: Math.round(meanCurvature),
  };

  const signal: DetectorSignal = {
    id: "perplexity-burstiness",
    name: "Perplexity & Burstiness",
    category: "statistical",
    available: doc.words >= 20,
    score: doc.words >= 20 ? score : null,
    weight: 0.28,
    confidence,
    status: doc.words >= 20 ? "active" : "skipped",
    summary:
      doc.words >= 20
        ? `Mean character surprisal ${metrics.meanSurprisal.toFixed(2)} bpc (σ=${metrics.stdSurprisal.toFixed(2)}), conditional compressibility ${metrics.condCompressBitsPerChar.toFixed(2)} bpc, uniform window share ${Math.round(uniformWindowShare * 100)}%.`
        : "Text too short for statistical perplexity and burstiness estimation.",
    metrics,
    detail:
      "Deterministic 4/5-gram Markov surprisal, conditional zlib compression cross-entropy, token predictability, and sentence-to-sentence entropy variance.",
  };

  return {
    signal,
    sentences: sentenceResults,
    metrics,
  };
}
