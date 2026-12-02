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
  // The Python service returns an ensemble payload (`signals`, `sentences`,
  // `tokens`), while older deployments returned three named objects. Accept
  // both shapes so a healthy service is not silently discarded.
  const serviceSignals = Array.isArray(data?.signals) ? data.signals : [];
  const signalById = new Map<string, any>(
    serviceSignals
      .filter((entry: any) => entry && typeof entry.id === "string")
      .map((entry: any) => [entry.id, entry]),
  );
  const serviceSignal = (id: string, ...legacyKeys: string[]) =>
    signalById.get(id) || legacyKeys.map((key) => data?.[key]).find(Boolean);
  const makeSignal = (
    raw: any,
    id: DetectorSignal["id"],
    name: string,
    category: DetectorSignal["category"],
    weight: number,
  ): DetectorSignal => {
    const score = normalizeProbTo100(
      raw?.score ?? raw?.probability ?? raw?.ai_probability,
    );
    if (raw?.available === false || raw?.status === "unavailable" || score === null) {
      return unavailableSignal(
        id,
        name,
        category,
        weight,
        typeof raw?.summary === "string" && raw.summary
          ? raw.summary.slice(0, 500)
          : reasonIfMissing,
      );
    }
    const metrics: Record<string, number> = Object.create(null);
    if (
      raw?.metrics &&
      typeof raw.metrics === "object" &&
      !Array.isArray(raw.metrics)
    ) {
      for (const [key, value] of Object.entries(
        raw.metrics as Record<string, unknown>,
      )) {
        if (
          key.length <= 80 &&
          key !== "__proto__" &&
          typeof value === "number" &&
          Number.isFinite(value)
        ) {
          metrics[key] = value;
        }
      }
    }
    return {
      id,
      name: typeof raw.name === "string" ? raw.name.slice(0, 100) : name,
      category,
      available: true,
      score,
      weight:
        typeof raw.weight === "number" && Number.isFinite(raw.weight) && raw.weight > 0
          ? Math.min(raw.weight, 1)
          : weight,
      status: "active",
      summary:
        typeof raw.summary === "string" && raw.summary
          ? raw.summary.slice(0, 500)
          : `${name} returned a ${score}/100 model score; it is not a calibrated probability.`,
      metrics,
      detail:
        typeof raw.version === "string"
          ? raw.version.slice(0, 120)
          : typeof raw.detail === "string"
            ? raw.detail.slice(0, 240)
            : undefined,
    };
  };

  const binoObj = serviceSignal("cross-perplexity-binoculars", "binoculars");
  const binoScore = normalizeProbTo100(
    binoObj?.score ?? binoObj?.probability,
  );
  const binoculars: DetectorSignal =
    binoScore !== null
      ? makeSignal(binoObj, "cross-perplexity-binoculars", "Binoculars Cross-Perplexity", "neural", 0.18)
      : unavailableSignal(
          "cross-perplexity-binoculars",
          "Binoculars Cross-Perplexity",
          "neural",
          0.18,
          reasonIfMissing,
        );

  const curvObj = serviceSignal("probability-curvature", "curvature", "fastDetectGpt");
  const curvScore = normalizeProbTo100(
    curvObj?.score ?? curvObj?.probability,
  );
  const curvature: DetectorSignal =
    curvScore !== null
      ? makeSignal(curvObj, "probability-curvature", "Fast-DetectGPT Curvature", "curvature", 0.14)
      : unavailableSignal(
          "probability-curvature",
          "Fast-DetectGPT Curvature",
          "curvature",
          0.14,
          reasonIfMissing,
        );

  const clsObj = serviceSignal("neural-classifier", "classifier", "deberta", "roberta");
  const clsScore = normalizeProbTo100(
    clsObj?.score ?? clsObj?.probability,
  );
  const classifier: DetectorSignal =
    clsScore !== null
      ? makeSignal(clsObj, "neural-classifier", "Neural Sequence Classifier", "neural", 0.12)
      : unavailableSignal(
          "neural-classifier",
          "Neural Sequence Classifier",
          "neural",
          0.12,
          reasonIfMissing,
        );

  const sentenceScores = new Map<number, NeuralSentenceScore>();
  const rawSentences = Array.isArray(data?.sentenceScores)
    ? data.sentenceScores
    : Array.isArray(data?.sentences)
      ? data.sentences
      : [];
  rawSentences.forEach((entry: any, i: number) => {
    if (typeof entry === "number") {
      const p = normalizeProbTo100(entry);
      if (p !== null) sentenceScores.set(i, { index: i, aiProbability: p });
    } else if (entry && typeof entry === "object") {
      const idx =
        typeof entry.index === "number" && Number.isInteger(entry.index)
          ? entry.index
          : i;
      const p = normalizeProbTo100(
        entry.aiProbability ?? entry.ai_probability ?? entry.score ?? entry.probability,
      );
      if (p !== null && idx >= 0 && idx < 2000) {
        sentenceScores.set(idx, {
          index: idx,
          aiProbability: p,
          perplexityProxy:
            typeof entry.perplexityProxy === "number"
              ? entry.perplexityProxy
              : undefined,
          curvatureProxy:
            typeof entry.curvatureProxy === "number"
              ? entry.curvatureProxy
              : undefined,
        });
      }
    }
  });

  const tokenAttributions: TokenHeatSpan[] = [];
  const rawTokens = Array.isArray(data?.tokenAttributions)
    ? data.tokenAttributions
    : Array.isArray(data?.tokens)
      ? data.tokens
      : [];
  for (const t of rawTokens.slice(0, 120)) {
    if (
      !t ||
      typeof t.start !== "number" ||
      typeof t.end !== "number" ||
      typeof t.text !== "string" ||
      typeof t.weight !== "number" ||
      !Number.isFinite(t.start) ||
      !Number.isFinite(t.end) ||
      !Number.isFinite(t.weight) ||
      t.start < 0 ||
      t.end <= t.start
    ) {
      continue;
    }
    tokenAttributions.push({
      start: Math.floor(t.start),
      end: Math.floor(t.end),
      text: t.text.slice(0, 80),
      weight: Math.max(-1, Math.min(1, t.weight)),
      reason:
        typeof t.reason === "string" && t.reason
          ? t.reason.slice(0, 120)
          : "Neural token attribution",
    });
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
  const rawModel = process.env.INK_HF_MODEL?.trim();
  const model = rawModel && SAFE_HF_MODEL_RE.test(rawModel) ? rawModel : "";
  const configuredAiLabel = process.env.INK_HF_AI_LABEL?.trim().toLowerCase();
  if (!token || !model) {
    return unavailableSignal(
      "neural-classifier",
      "Neural Sequence Classifier",
      "neural",
      0.12,
      "Hugging Face detection is not configured. Set HF_API_TOKEN and an explicitly reviewed INK_HF_MODEL; generic LLM models are not AI detectors.",
    );
  }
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
      if (configuredAiLabel && label === configuredAiLabel) {
        aiProb = clamp(item.score * 100);
        break;
      }
      if (/^(?:ai|fake|chatgpt|generated|machine|synthetic)(?:[-_].*)?$/.test(label)) {
        aiProb = clamp(item.score * 100);
        break;
      }
      if (/^(?:real|human|organic)(?:[-_].*)?$/.test(label)) {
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
      status: "active",
      summary: `Hugging Face checkpoint ${model} returned ${score}/100 model score. Check its model card and validation before interpreting it; this is not a calibrated probability.`,
      metrics: { normalizedModelScore: Math.round(aiProb * 10) / 10 },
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
  allowExternal = true,
): Promise<NeuralBridgeResult> {
  const serviceUrl = allowExternal
    ? resolveServiceUrl(process.env.INK_DETECTOR_URL)
    : null;
  const unavailableReason = allowExternal
    ? "External ML microservice (INK_DETECTOR_URL) is not configured."
    : "External detector services were not enabled for this scan.";

  let binoculars = unavailableSignal(
    "cross-perplexity-binoculars",
    "Binoculars Cross-Perplexity",
    "neural",
    0.18,
    unavailableReason,
  );
  let curvature = unavailableSignal(
    "probability-curvature",
    "Fast-DetectGPT Curvature",
    "curvature",
    0.14,
    unavailableReason,
  );
  let classifier = unavailableSignal(
    "neural-classifier",
    "Neural Sequence Classifier",
    "neural",
    0.12,
      allowExternal
      ? "External ML detector (INK_DETECTOR_URL) and explicitly configured Hugging Face model are not available."
      : unavailableReason,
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
  if (
    allowExternal &&
    !classifier.available &&
    process.env.HF_API_TOKEN?.trim() &&
    process.env.INK_HF_MODEL?.trim()
  ) {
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
