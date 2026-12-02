import type {
  DetectorSignal,
  DialectProfile,
  TokenHeatSpan,
} from "../types";
import type { Sentence } from "../text";

export interface NeuralSentenceScore {
  index: number;
  aiProbability: number;
  perplexityProxy?: number;
  curvatureProxy?: number;
}

export interface NeuralBridgeResult {
  mlServiceAvailable: boolean;
  signals: DetectorSignal[];
  sentenceScores: Map<number, NeuralSentenceScore>;
  tokenAttributions: TokenHeatSpan[];
}

interface BreakerState {
  fails: number;
  openUntil: number;
}

const breakers = new Map<string, BreakerState>();
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const BREAKER_FAIL_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 60_000;

const DEFAULT_HF_MODEL = "Hello-SimpleAI/chatgpt-detector-roberta";
const SAFE_HF_MODEL_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

function isBreakerOpen(key: string): boolean {
  const b = breakers.get(key);
  if (!b) return false;
  if (Date.now() >= b.openUntil) {
    if (b.openUntil > 0) breakers.delete(key);
    return false;
  }
  return b.fails >= BREAKER_FAIL_THRESHOLD;
}

function recordSuccess(key: string) {
  breakers.delete(key);
}

function recordFailure(key: string) {
  const prev = breakers.get(key);
  const fails = (prev?.fails || 0) + 1;
  breakers.set(key, {
    fails,
    openUntil:
      fails >= BREAKER_FAIL_THRESHOLD ? Date.now() + BREAKER_COOLDOWN_MS : 0,
  });
}

function resolveServiceUrl(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.username || u.password || u.search || u.hash) return null;
    const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback)) {
      return null;
    }
    return u.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const reader = response.body?.getReader();
  if (!reader) return response.json();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        throw new Error("Neural response size limit exceeded");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function normalizeProbTo100(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  // Support 0..1 probabilities as well as 0..100 percentages.
  if (value >= 0 && value <= 1) return Math.round(clamp(value * 100));
  return Math.round(clamp(value));
}

function unavailableSignal(
  id: DetectorSignal["id"],
  name: string,
  category: DetectorSignal["category"],
  weight: number,
  reason: string,
): DetectorSignal {
  return {
    id,
    name,
    category,
    available: false,
    score: null,
    weight,
    confidence: 0,
    status: "unavailable",
    summary: reason,
    metrics: {},
  };
}

function parseMicroservicePayload(
  data: any,
  reasonIfMissing: string,
): {
  binoculars: DetectorSignal;
  curvature: DetectorSignal;
  classifier: DetectorSignal;
  sentenceScores: Map<number, NeuralSentenceScore>;
  tokenAttributions: TokenHeatSpan[];
} {
  const binoObj = data?.binoculars;
  const binoScore = normalizeProbTo100(
    binoObj?.score ?? binoObj?.probability,
  );
  const binoculars: DetectorSignal =
    binoScore !== null
      ? {
          id: "cross-perplexity-binoculars",
          name: "Binoculars Cross-Perplexity",
          category: "neural",
          available: true,
          score: binoScore,
          weight: 0.18,
          confidence:
            typeof binoObj?.confidence === "number"
              ? clamp(binoObj.confidence, 0, 1)
              : 0.86,
          status: "active",
          summary:
            typeof binoObj?.summary === "string" && binoObj.summary
              ? binoObj.summary
              : `Cross-perplexity Binoculars score ${binoScore}% (${typeof binoObj?.ratio === "number" ? `ratio ${binoObj.ratio.toFixed(3)}` : "observer/performer contrast"}).`,
          metrics: {
            ...(typeof binoObj?.ratio === "number"
              ? { ratio: binoObj.ratio }
              : {}),
            ...(typeof binoObj?.crossPerplexity === "number"
              ? { crossPerplexity: binoObj.crossPerplexity }
              : {}),
          },
        }
      : unavailableSignal(
          "cross-perplexity-binoculars",
          "Binoculars Cross-Perplexity",
          "neural",
          0.18,
          reasonIfMissing,
        );

  const curvObj = data?.curvature || data?.fastDetectGpt;
  const curvScore = normalizeProbTo100(
    curvObj?.score ?? curvObj?.probability,
  );
  const curvature: DetectorSignal =
    curvScore !== null
      ? {
          id: "probability-curvature",
          name: "Fast-DetectGPT Curvature",
          category: "curvature",
          available: true,
          score: curvScore,
          weight: 0.14,
          confidence:
            typeof curvObj?.confidence === "number"
              ? clamp(curvObj.confidence, 0, 1)
              : 0.84,
          status: "active",
          summary:
            typeof curvObj?.summary === "string" && curvObj.summary
              ? curvObj.summary
              : `Conditional probability curvature score ${curvScore}%${typeof curvObj?.zScore === "number" ? ` (z=${curvObj.zScore.toFixed(2)})` : ""}.`,
          metrics: {
            ...(typeof curvObj?.curvature === "number"
              ? { curvature: curvObj.curvature }
              : {}),
            ...(typeof curvObj?.zScore === "number"
              ? { zScore: curvObj.zScore }
              : {}),
          },
        }
      : unavailableSignal(
          "probability-curvature",
          "Fast-DetectGPT Curvature",
          "curvature",
          0.14,
          reasonIfMissing,
        );

  const clsObj = data?.classifier || data?.deberta || data?.roberta;
  const clsScore = normalizeProbTo100(clsObj?.score ?? clsObj?.probability);
  const classifier: DetectorSignal =
    clsScore !== null
      ? {
          id: "neural-classifier",
          name: "Neural Sequence Classifier",
          category: "neural",
          available: true,
          score: clsScore,
          weight: 0.12,
          confidence:
            typeof clsObj?.confidence === "number"
              ? clamp(clsObj.confidence, 0, 1)
              : 0.85,
          status: "active",
          summary:
            typeof clsObj?.summary === "string" && clsObj.summary
              ? clsObj.summary
              : `${String(clsObj?.model || "DeBERTa/RoBERTa")} classifier rated ${clsScore}% AI-likely.`,
          metrics: {
            ...(typeof clsObj?.rawLogit === "number"
              ? { rawLogit: clsObj.rawLogit }
              : {}),
          },
          detail: typeof clsObj?.model === "string" ? clsObj.model : undefined,
        }
      : unavailableSignal(
          "neural-classifier",
          "Neural Sequence Classifier",
          "neural",
          0.12,
          reasonIfMissing,
        );

  const sentenceScores = new Map<number, NeuralSentenceScore>();
  if (Array.isArray(data?.sentenceScores)) {
    data.sentenceScores.forEach((entry: any, i: number) => {
      if (typeof entry === "number") {
        const p = normalizeProbTo100(entry);
        if (p !== null) sentenceScores.set(i, { index: i, aiProbability: p });
      } else if (entry && typeof entry === "object") {
        const idx =
          typeof entry.index === "number" && Number.isInteger(entry.index)
            ? entry.index
            : i;
        const p = normalizeProbTo100(
          entry.aiProbability ?? entry.score ?? entry.probability,
        );
        if (p !== null) {
          sentenceScores.set(idx, {
            index: idx,
            aiProbability: p,
            perplexityProxy:
              normalizeProbTo100(entry.perplexityProxy) ?? undefined,
            curvatureProxy:
              normalizeProbTo100(entry.curvatureProxy) ?? undefined,
          });
        }
      }
    });
  }

  const tokenAttributions: TokenHeatSpan[] = [];
  if (Array.isArray(data?.tokenAttributions)) {
    for (const t of data.tokenAttributions.slice(0, 120)) {
      if (
        !t ||
        typeof t.start !== "number" ||
        typeof t.end !== "number" ||
        typeof t.text !== "string" ||
        typeof t.weight !== "number"
      ) {
        continue;
      }
      tokenAttributions.push({
        start: t.start,
        end: t.end,
        text: t.text.slice(0, 80),
        weight: Math.max(-1, Math.min(1, t.weight)),
        reason:
          typeof t.reason === "string" && t.reason
            ? t.reason.slice(0, 120)
            : "Neural token attribution",
      });
    }
  }

  return {
    binoculars,
    curvature,
    classifier,
    sentenceScores,
    tokenAttributions,
  };
}

async function queryHuggingFaceClassifier(
  text: string,
): Promise<DetectorSignal> {
  const token = process.env.HF_API_TOKEN?.trim();
  if (!token) {
    return unavailableSignal(
      "neural-classifier",
      "Neural Sequence Classifier",
      "neural",
      0.12,
      "External ML detector (INK_DETECTOR_URL) and HuggingFace Inference API (HF_API_TOKEN) are not configured.",
    );
  }
  const rawModel = process.env.INK_HF_MODEL?.trim() || DEFAULT_HF_MODEL;
  const model = SAFE_HF_MODEL_RE.test(rawModel) ? rawModel : DEFAULT_HF_MODEL;
  const breakerKey = `hf:${model}`;

  if (isBreakerOpen(breakerKey)) {
    return unavailableSignal(
      "neural-classifier",
      "Neural Sequence Classifier",
      "neural",
      0.12,
      `HuggingFace classifier (${model}) circuit breaker is cooling down after recent failures.`,
    );
  }

  try {
    const response = await fetch(
      `https://api-inference.huggingface.co/models/${model}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inputs: text.slice(0, 2000),
          options: { wait_for_model: false },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: "error",
      },
    );
    const payload = await readBoundedJson(response);
    const outerRows = Array.isArray(payload) ? payload : [];
    const rows = Array.isArray(outerRows[0]) ? outerRows[0] : outerRows;

    let aiProb: number | null = null;
    for (const item of rows) {
      if (
        !item ||
        typeof item.label !== "string" ||
        typeof item.score !== "number"
      ) {
        continue;
      }
      const label = item.label.toLowerCase();
      if (
        /(?:fake|ai|chatgpt|generated|machine|synthetic|label_1)/.test(label)
      ) {
        aiProb = clamp(item.score * 100);
        break;
      }
      if (/(?:real|human|organic|label_0)/.test(label)) {
        aiProb = clamp((1 - item.score) * 100);
      }
    }

    if (aiProb === null) {
      throw new Error("Unrecognized HuggingFace classification payload");
    }

    recordSuccess(breakerKey);
    const score = Math.round(aiProb);
    return {
      id: "neural-classifier",
      name: "Neural Sequence Classifier",
      category: "neural",
      available: true,
      score,
      weight: 0.12,
      confidence: 0.82,
      status: "active",
      summary: `HuggingFace ${model} rated ${score}% AI-likely.`,
      metrics: { aiProbability: Math.round(aiProb * 10) / 10 },
      detail: model,
    };
  } catch (err) {
    recordFailure(breakerKey);
    const msg = err instanceof Error ? err.message : "request failed";
    return unavailableSignal(
      "neural-classifier",
      "Neural Sequence Classifier",
      "neural",
      0.12,
      `HuggingFace inference (${model}) unavailable (${msg}).`,
    );
  }
}

export async function queryNeuralBridge(
  text: string,
  sentences: Sentence[],
  dialect: DialectProfile = "auto",
): Promise<NeuralBridgeResult> {
  const serviceUrl = resolveServiceUrl(process.env.INK_DETECTOR_URL);

  let binoculars = unavailableSignal(
    "cross-perplexity-binoculars",
    "Binoculars Cross-Perplexity",
    "neural",
    0.18,
    "External ML microservice (INK_DETECTOR_URL) is not configured.",
  );
  let curvature = unavailableSignal(
    "probability-curvature",
    "Fast-DetectGPT Curvature",
    "curvature",
    0.14,
    "External ML microservice (INK_DETECTOR_URL) is not configured.",
  );
  let classifier = unavailableSignal(
    "neural-classifier",
    "Neural Sequence Classifier",
    "neural",
    0.12,
    "External ML detector (INK_DETECTOR_URL) and HF_API_TOKEN are not configured.",
  );
  let sentenceScores = new Map<number, NeuralSentenceScore>();
  let tokenAttributions: TokenHeatSpan[] = [];

  if (serviceUrl) {
    const breakerKey = `ml:${serviceUrl}`;
    if (isBreakerOpen(breakerKey)) {
      const cooldownMsg =
        "External ML microservice circuit breaker open; falling back to local signals.";
      binoculars.summary = cooldownMsg;
      curvature.summary = cooldownMsg;
      classifier.summary = cooldownMsg;
    } else {
      try {
        const response = await fetch(`${serviceUrl}/v1/detect`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            dialect,
            sentences: sentences.slice(0, 200).map((s, idx) => ({
              index: idx,
              start: s.start,
              end: s.end,
              text: s.text,
            })),
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          redirect: "error",
        });
        const payload = await readBoundedJson(response);
        recordSuccess(breakerKey);
        const parsed = parseMicroservicePayload(
          payload,
          "External ML service did not return this sub-signal.",
        );
        binoculars = parsed.binoculars;
        curvature = parsed.curvature;
        classifier = parsed.classifier;
        sentenceScores = parsed.sentenceScores;
        tokenAttributions = parsed.tokenAttributions;
      } catch (err) {
        recordFailure(breakerKey);
        const reason = err instanceof Error ? err.message : "network error";
        const downMsg = `External ML microservice unavailable (${reason}).`;
        binoculars.summary = downMsg;
        curvature.summary = downMsg;
        classifier.summary = downMsg;
      }
    }
  }

  // Fallback to HuggingFace Inference API for the classifier signal when configured.
  if (!classifier.available && process.env.HF_API_TOKEN?.trim()) {
    classifier = await queryHuggingFaceClassifier(text);
  }

  const signals = [binoculars, curvature, classifier];
  const mlServiceAvailable = signals.some((s) => s.available);

  return {
    mlServiceAvailable,
    signals,
    sentenceScores,
    tokenAttributions,
  };
}
