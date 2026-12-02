import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { analyse } from "../lib/ink/analyse";
import { getBenchmarksPayload } from "../lib/ink/benchmarks";
import {
  analysePerplexity,
  analyseStylometry,
  buildEnsembleReport,
  detectAi,
  detectDialectProfile,
  queryNeuralBridge,
  runLlmForensic,
} from "../lib/ink/detector";
import { scoreToBand } from "../lib/ink/detector/ensemble";
import { auditIntegrity } from "../lib/ink/integrity";
import { matchSources } from "../lib/ink/match";
import { findSemanticMatches } from "../lib/ink/semantic-match";
import { analyseStyle, findPhraseMatches, phraseBoundaryRegex } from "../lib/ink/style";
import { segment } from "../lib/ink/text";
import type { BenchmarkReportSnapshot } from "../lib/ink/types";

let checks = 0;
async function test(label: string, fn: () => void | Promise<void>) {
  await fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const HUMAN_NATIVE = `I spent Tuesday morning cleaning corrosion off the brass float switch inside the rainwater cistern behind our workshop. Two weeks of humid monsoon air had left green crust across the terminal screws, so the pump kept clicking on every forty minutes even when the sump stayed dry. After scraping the contacts with 400-grit emery cloth and dabbing dielectric grease onto the spade lug, the voltage drop settled back to 0.02V. My neighbor Ramesh stopped by with a thermos of ginger tea and pointed out that the overflow elbow had cracked along the PVC seam. We swapped it in twenty minutes with a spare coupling from the shed.`;

const AI_BOILERPLATE = `It is important to note that artificial intelligence plays a crucial role in modern educational ecosystems. In today's fast-paced digital age, institutions must navigate the complexities of adaptive learning platforms to deliver personalized instruction. Furthermore, these innovative frameworks facilitate a comprehensive understanding of multifaceted concepts across diverse classrooms. Moreover, automated assessment pipelines leverage cutting-edge analytics to enhance student engagement and optimize pedagogical outcomes. Additionally, educators can utilize robust data-driven strategies to foster equitable participation and unlock the potential of every learner. Consequently, integrating intelligent tutoring systems serves as a testament to the ever-evolving landscape of contemporary education.`;

const ESL_HUMAN = `Nowadays, groundwater depletion in Sinnar taluka has become a very important challenge for small onion farmers from my point of view. Last summer, we measured water depth in 14 open wells near Nandur Shingote every Saturday morning with a steel tape and recorded electrical conductivity at 1.42 mS/cm. Moreover, due to the fact that unlined percolation tanks lose nearly 35% of stored runoff to evaporation before January, several village committees repaired check-dam spillways using local basalt rubble. In addition, we can see that drip lines spaced at 60 cm reduced pumping hours from 6.5 to 3.2 per week. Last but not least, farmers still wait three months for electricity feeder repairs.`;

const HINGLISH_LATIN = `Yaar kal raat humne deployment logs check kiye aur pata chala ki Redis cache TTL bilkul galat set tha. Agar traffic 1200 req/sec cross karta hai toh purana worker pool hang ho jata hai, kyunki connection pool close nahi hota. Maine Rahul ko bola ki retry backoff 250ms se 800ms kar de aur metrics dashboard pe latency alert lagaye. Subah 6 baje tak sab stable ho gaya, lekin abhi bhi ek memory spike dikh raha hai jab batch PDF export chalta hai. Toh aaj shaam ko hum heap snapshot lenge aur dekhenge kaunsa buffer leak kar raha hai.`;

const HINGLISH_DEVANAGARI = `आज सुबह lab में हमने database migration script चलायी और तीन index rebuild किए। Server CPU load 82% से घटकर 24% पर आ गया, लेकिन query planner अभी भी sequential scan चुन रहा था। क्योंकि table में 4.2 million rows हैं, इसलिए composite index (owner_id, created_at) जोड़ना ज़रूरी था। Testing के बाद P95 response time 18ms पर स्थिर हो गया।`;

async function main() {
  console.log("Running AI Ink detector unit & integration suite...");

  // ------------------------------------------------------------------ 1. Perplexity
  await test("perplexity.ts scores short text as skipped and unavailable", () => {
    const res = analysePerplexity("Too short to evaluate.");
    assert.equal(res.signal.id, "perplexity-burstiness");
    assert.equal(res.signal.available, false);
    assert.equal(res.signal.status, "skipped");
    assert.equal(res.signal.score, null);
  });

  await test("perplexity.ts separates uniform AI text from concrete human prose", () => {
    const human = analysePerplexity(HUMAN_NATIVE);
    const ai = analysePerplexity(AI_BOILERPLATE);
    assert.equal(human.signal.available, true);
    assert.equal(ai.signal.available, true);
    assert.ok(human.signal.score !== null && ai.signal.score !== null);
    assert.ok(
      ai.signal.score! > human.signal.score!,
      `expected AI perplexity score (${ai.signal.score}) > human (${human.signal.score})`,
    );
    assert.ok(human.metrics.meanSurprisal > 0);
    assert.ok(human.metrics.condCompressBitsPerChar > 0);
    assert.equal(ai.sentences.length, segment(AI_BOILERPLATE).sentences.length);
    for (const s of ai.sentences) {
      assert.ok(s.perplexityProxy >= 0 && s.perplexityProxy <= 100);
      assert.ok(s.burstinessDelta >= 0 && s.burstinessDelta <= 100);
      assert.ok(s.curvatureProxy >= 0 && s.curvatureProxy <= 100);
    }
  });

  await test("perplexity.ts handles Devanagari multi-byte text without compression skew", () => {
    const dev = analysePerplexity(HINGLISH_DEVANAGARI);
    assert.equal(dev.signal.available, true);
    assert.ok(
      dev.metrics.condCompressBitsPerChar > 0 && dev.metrics.condCompressBitsPerChar <= 10.5,
      `unexpected condCompressBitsPerChar=${dev.metrics.condCompressBitsPerChar}`,
    );
    assert.ok((dev.signal.score ?? 0) < 60, `Devanagari human text scored ${dev.signal.score}`);
  });

  // ------------------------------------------------------------------ 2. Stylometry & boundary regex
  await test("style.ts boundary regex prevents substring false positives (robustness != robust)", () => {
    const sample =
      "System robustness and seamlessness do not equal robust or seamless when tested under unrobust conditions.";
    const hits = findPhraseMatches(sample, ["robust", "seamless"]);
    assert.deepEqual(
      hits.map((h) => sample.slice(h.start, h.end)),
      ["robust", "seamless"],
    );
    assert.equal(phraseBoundaryRegex("robust").test("robustness"), false);
    assert.equal(phraseBoundaryRegex("robust").test("robust"), true);
    const styleReport = analyseStyle(
      "System robustness and unrobust edge cases were measured across 12 runs. ".repeat(5),
    );
    assert.equal(
      styleReport.spans.some((sp) => sp.reason.includes('"robust"')),
      false,
    );
  });

  await test("stylometry.ts detects writing context without applying score priors", () => {
    const dHindi = detectDialectProfile(HINGLISH_LATIN);
    assert.equal(dHindi.detected, "hinglish");
    assert.ok(dHindi.hinglishMarkerCount >= 3);
    assert.equal(dHindi.fairnessAdjustment, 0);

    const dDev = detectDialectProfile(HINGLISH_DEVANAGARI);
    assert.equal(dDev.detected, "hinglish");
    assert.ok(dDev.devanagariRatio >= 0.02);
    assert.equal(dDev.fairnessAdjustment, 0);

    const dEsl = detectDialectProfile(ESL_HUMAN);
    assert.equal(dEsl.detected, "esl");
    assert.ok(dEsl.eslMarkerCount >= 2);
    assert.equal(dEsl.fairnessAdjustment, 0);

    const dTech = detectDialectProfile(
      "The async HTTP API endpoint validates JWT tokens via OAuth schema and updates the SQL database buffer with low latency.",
    );
    assert.equal(dTech.detected, "technical");

    const eslAuto = analyseStylometry(ESL_HUMAN, { dialect: "auto" });
    const eslForcedGeneral = analyseStylometry(ESL_HUMAN, { dialect: "general" });
    assert.equal(
      eslAuto.signal.score,
      eslForcedGeneral.signal.score,
      "writing-context selection must not alter the stylometry score",
    );
  });

  await test("stylometry.ts detects synonym-swap humanizer risk and produces valid tokenSpans", () => {
    const humanized =
      "Amongst contemporary institutions, educators utilize myriad ubiquitous instruments whilst endeavoring to ameliorate outcomes. " +
      "Aforementioned frameworks remain paramount and indispensable, thereby ostensibly commencing a pivotal cornerstone whilst avoiding contractions.";
    const st = analyseStylometry(humanized);
    assert.ok(
      st.paraphraseRiskScore >= 45,
      `expected elevated paraphraseRiskScore, got ${st.paraphraseRiskScore}`,
    );

    const aiSt = analyseStylometry(AI_BOILERPLATE);
    assert.ok((aiSt.signal.score ?? 0) >= 60);
    const doc = segment(AI_BOILERPLATE);
    const allSpans = aiSt.sentences.flatMap((s) => s.tokenSpans);
    assert.ok(allSpans.length > 0, "expected cliché token spans");
    for (const sp of allSpans) {
      assert.ok(sp.start >= 0 && sp.end <= doc.text.length && sp.end > sp.start);
      assert.equal(doc.text.slice(sp.start, sp.end), sp.text);
    }
  });

  // ------------------------------------------------------------------ 3. Adversarial integrity
  await test("integrity.ts detects Cyrillic, Greek, Math Alphanumerics, ZWSP, bidi, Latin ZWJ, jitter & whitespace steg while sparing Indic ZWJ", () => {
    const clean = auditIntegrity("Plain standard ASCII academic prose without tricks.");
    assert.equal(clean.method, "unicode-integrity-v2");
    assert.equal(clean.flags.length, 0);
    assert.equal(clean.homoglyphCount, 0);
    assert.equal(clean.zeroWidthCount, 0);

    // Cyrillic lookalikes ('а', 'о')
    const cyr = auditIntegrity("This m\u043edel uses \u0430pproximate calibration weights.");
    assert.ok(cyr.flags.some((f) => f.kind === "mixed-script-words"));
    assert.ok((cyr.mixedScriptWords ?? 0) >= 2);
    assert.ok((cyr.homoglyphCount ?? 0) >= 2);

    // Greek lookalikes ('α', 'ο')
    const grk = auditIntegrity("The \u03b1lgorithm runs \u03bfptimized inference.");
    assert.ok(grk.flags.some((f) => f.kind === "mixed-script-words"));
    assert.ok((grk.homoglyphCount ?? 0) >= 2);

    // Mathematical Alphanumeric homoglyphs
    const math = auditIntegrity("Using \u{1D41A}\u{1D429}\u{1D429}\u{1D42B}\u{1D428}\u{1D41A}\u{1D41C}\u{1D421} obfuscation.");
    assert.ok(math.flags.some((f) => f.kind === "unicode-homoglyph-substitution"));
    assert.ok((math.homoglyphCount ?? 0) >= 8);

    // Zero-width invisible chars + bidi overrides
    const zwBidi = auditIntegrity("Hidden\u200bzero\u2060width\ufeff and \u202ebidi\u202c controls.");
    assert.ok(zwBidi.flags.some((f) => f.kind === "invisible-characters"));
    assert.ok(zwBidi.flags.some((f) => f.kind === "direction-controls"));
    assert.equal(zwBidi.zeroWidthCount, 3);
    assert.equal(zwBidi.bidiCount, 2);

    // Latin ZWJ/ZWNJ perturbation vs legitimate Indic ZWJ
    const latinJoin = auditIntegrity("Tokenize mo\u200ddel and out\u200cput carefully.");
    assert.ok(latinJoin.flags.some((f) => f.kind === "latin-joiner-perturbation"));
    assert.equal(latinJoin.zeroWidthCount, 2);

    const indicValid = auditIntegrity("हिन्दी\u200d और संस्कृत\u200c लेखन सुरक्षित है।");
    assert.equal(indicValid.flags.length, 0, "valid Indic ZWJ/ZWNJ must not be flagged");
    assert.equal(indicValid.zeroWidthCount, 0);

    // Punctuation jitter
    const jitter = auditIntegrity(
      'One , two . three ; four\uff0c five,six,seven,eight "quoted" and “curly” plus ‘mixed’ \'quotes\' \u037e',
    );
    assert.ok(jitter.flags.some((f) => f.kind === "punctuation-jitter"));
    assert.ok((jitter.punctuationJitterScore ?? 0) >= 40);

    // Whitespace steganography (weird Unicode spaces & repeated mid-line double spaces)
    const ws = auditIntegrity(
      "First\u2002word\u2009second\u200athird  alpha  beta  gamma  delta  epsilon  zeta  eta.",
    );
    assert.ok(ws.flags.some((f) => f.kind === "whitespace-steganography"));
  });

  // ------------------------------------------------------------------ 4. Semantic paraphrase match
  await test("semantic-match.ts catches paraphrases when 8-word exact shingling returns 0", () => {
    const sourceText =
      "Machine learning models require substantial amounts of labelled training data to generalise well. " +
      "When the training set is small or biased the resulting model tends to reproduce those biases at inference time. " +
      "Researchers have therefore explored semi supervised approaches that combine a small labelled set with a much larger unlabelled corpus.";
    const paraphrasedSubmission =
      "Statistical algorithms need large quantities of annotated training examples to generalize effectively. " +
      "If the training collection is limited or skewed, the fitted network inherits that skew during prediction. " +
      "Scientists have thus investigated partially supervised techniques blending minimal tags with vast untagged datasets.";

    const sources = [
      {
        id: "src-ml",
        title: "ML Generalisation Notes",
        kind: "upload" as const,
        text: sourceText,
      },
    ];
    const exact = matchSources(paraphrasedSubmission, sources);
    assert.equal(exact.sourceCount, 0, "paraphrase must have 0 exact 8-word shingle matches");
    assert.equal(exact.matchedWords, 0);

    const semantic = findSemanticMatches(paraphrasedSubmission, sources, exact);
    assert.equal(semantic.available, true);
    assert.ok(
      semantic.candidates.length >= 1,
      `expected >=1 paraphrase candidate, got ${semantic.candidates.length}`,
    );
    const first = semantic.candidates[0];
    assert.equal(first.source.id, "src-ml");
    assert.ok((first.similarity ?? 0) >= 0.4);
    assert.ok((first.semanticSimilarity ?? 0) >= 0.36);
    assert.equal(paraphrasedSubmission.slice(first.start, first.end), first.text);

    const unrelated =
      "Coastal mangrove restoration projects measure tidal sediment accretion using feldspar marker horizons across dry and wet seasons.";
    const unrelatedExact = matchSources(unrelated, sources);
    const unrelatedSem = findSemanticMatches(unrelated, sources, unrelatedExact);
    assert.equal(unrelatedSem.candidates.length, 0, "unrelated topics must yield 0 paraphrase candidates");
  });

  // ------------------------------------------------------------------ 5. Neural bridge + circuit breaker
  await test("neural-bridge.ts returns clean unavailable state when unconfigured", async () => {
    const prevUrl = process.env.INK_DETECTOR_URL;
    const prevHf = process.env.HF_API_TOKEN;
    delete process.env.INK_DETECTOR_URL;
    delete process.env.HF_API_TOKEN;
    try {
      const doc = segment(AI_BOILERPLATE);
      const res = await queryNeuralBridge(doc.text, doc.sentences, "general");
      assert.equal(res.mlServiceAvailable, false);
      assert.equal(res.signals.length, 3);
      for (const sig of res.signals) {
        assert.equal(sig.available, false);
        assert.equal(sig.score, null);
        assert.equal(sig.status, "unavailable");
      }
    } finally {
      if (prevUrl !== undefined) process.env.INK_DETECTOR_URL = prevUrl;
      if (prevHf !== undefined) process.env.HF_API_TOKEN = prevHf;
    }
  });

  await test("neural-bridge.ts parses mock ML HTTP responses and trips circuit breaker after 3 failures", async () => {
    const prevUrl = process.env.INK_DETECTOR_URL;
    const prevHf = process.env.HF_API_TOKEN;
    delete process.env.HF_API_TOKEN;

    let failMode = false;
    let payloadMode: "legacy" | "python" | "statistical" = "legacy";
    let requestHits = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      requestHits += 1;
      if (req.url !== "/v1/detect" || req.method !== "POST") {
        res.statusCode = 404;
        res.end();
        return;
      }
      if (failMode) {
        res.statusCode = 500;
        res.end("simulated failure");
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (payloadMode === "python") {
        res.end(
          JSON.stringify({
            detector_tier: "ensemble-neural-calibrated",
            signals: [
              {
                id: "cross-perplexity-binoculars",
                name: "Binoculars Cross-Perplexity",
                available: true,
                status: "active",
                score: 84,
                probability: 0.84,
                confidence: 0.9,
                metrics: { ratio: 0.71 },
              },
              {
                id: "probability-curvature",
                name: "Fast-DetectGPT Probability Curvature",
                available: true,
                status: "active",
                score: 78,
                probability: 0.78,
                confidence: 0.86,
                metrics: { curvature_z: 2.31 },
              },
              {
                id: "neural-classifier",
                name: "RoBERTa / DeBERTa-v3 Classifier",
                available: true,
                status: "active",
                score: 91,
                probability: 0.91,
                confidence: 0.88,
                version: "deberta-v3-mock",
              },
              {
                id: "stylometry-statistical",
                name: "Statistical fallback",
                available: true,
                status: "active",
                score: 97,
                probability: 0.97,
              },
            ],
            sentences: [
              { index: 0, ai_probability: 88, probability: 0.88 },
            ],
            tokens: [
              { start: 0, end: 2, text: "It", weight: 0.42, reason: "Template opener" },
            ],
          }),
        );
        return;
      }
      if (payloadMode === "statistical") {
        res.end(
          JSON.stringify({
            signals: [
              {
                id: "stylometry-statistical",
                available: true,
                status: "active",
                score: 97,
                probability: 0.97,
              },
            ],
            sentences: [],
            tokens: [],
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          binoculars: { score: 0.84, ratio: 0.71, confidence: 0.9 },
          curvature: { score: 78, zScore: 2.31, confidence: 0.86 },
          classifier: { score: 0.91, model: "deberta-v3-mock", confidence: 0.88 },
          sentenceScores: [{ index: 0, aiProbability: 0.88, perplexityProxy: 80 }],
          tokenAttributions: [
            { start: 0, end: 2, text: "It", weight: 0.42, reason: "Template opener" },
          ],
        }),
      );
    });

    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    process.env.INK_DETECTOR_URL = `http://127.0.0.1:${addr.port}`;

    try {
      const doc = segment(AI_BOILERPLATE);
      const skipped = await queryNeuralBridge(
        doc.text,
        doc.sentences,
        "academic",
        false,
      );
      assert.equal(skipped.mlServiceAvailable, false);
      assert.equal(requestHits, 0, "opt-out must not transmit draft text");

      const okRes = await queryNeuralBridge(doc.text, doc.sentences, "academic");
      assert.equal(okRes.mlServiceAvailable, true);
      assert.equal(okRes.signals[0].available, true);
      assert.equal(okRes.signals[0].score, 84);
      assert.equal(okRes.signals[1].score, 78);
      assert.equal(okRes.signals[2].score, 91);
      assert.equal(okRes.sentenceScores.get(0)?.aiProbability, 88);
      assert.equal(okRes.tokenAttributions.length, 1);

      payloadMode = "python";
      const pythonRes = await queryNeuralBridge(
        doc.text,
        doc.sentences,
        "academic",
      );
      assert.equal(pythonRes.mlServiceAvailable, true);
      assert.deepEqual(
        pythonRes.signals.map((signal) => signal.score),
        [84, 78, 91],
        "Python signals[] payload must feed the active neural detector slots",
      );
      assert.equal(pythonRes.sentenceScores.get(0)?.aiProbability, 88);
      assert.equal(pythonRes.tokenAttributions.length, 1);

      payloadMode = "statistical";
      const statisticalOnly = await queryNeuralBridge(
        doc.text,
        doc.sentences,
        "academic",
      );
      assert.equal(
        statisticalOnly.mlServiceAvailable,
        false,
        "statistical fallback alone must not be reported as a neural model",
      );
      assert(statisticalOnly.signals.every((signal) => !signal.available));

      // Trip circuit breaker: 3 consecutive failures -> 4th call blocked locally without hitting server.
      failMode = true;
      payloadMode = "legacy";
      const hitsBeforeFailures = requestHits;
      for (let i = 0; i < 3; i += 1) {
        const failRes = await queryNeuralBridge(doc.text, doc.sentences, "academic");
        assert.equal(failRes.mlServiceAvailable, false);
        assert.equal(failRes.signals[0].status, "unavailable");
      }
      assert.equal(requestHits, hitsBeforeFailures + 3);

      const breakerOpenRes = await queryNeuralBridge(doc.text, doc.sentences, "academic");
      assert.equal(breakerOpenRes.mlServiceAvailable, false);
      assert.equal(
        requestHits,
        hitsBeforeFailures + 3,
        "4th call must short-circuit via open breaker without issuing HTTP request",
      );
      assert.match(breakerOpenRes.signals[0].summary, /circuit breaker open/i);
    } finally {
      server.close();
      if (prevUrl === undefined) delete process.env.INK_DETECTOR_URL;
      else process.env.INK_DETECTOR_URL = prevUrl;
      if (prevHf === undefined) delete process.env.HF_API_TOKEN;
      else process.env.HF_API_TOKEN = prevHf;
    }
  });

  await test("neural-bridge.ts supports HuggingFace fallback and llm-forensic skips cleanly offline", async () => {
    const prevUrl = process.env.INK_DETECTOR_URL;
    const prevHf = process.env.HF_API_TOKEN;
    const prevHfModel = process.env.INK_HF_MODEL;
    const prevHfLabel = process.env.INK_HF_AI_LABEL;
    const prevFetch = globalThis.fetch;
    delete process.env.INK_DETECTOR_URL;
    process.env.HF_API_TOKEN = "hf_test_fixture_token";
    process.env.INK_HF_MODEL = "fixture/ai-text-detector";
    delete process.env.INK_HF_AI_LABEL;

    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return Response.json([[{ label: "Fake", score: 0.79 }, { label: "Real", score: 0.21 }]]);
    };

    try {
      const doc = segment(AI_BOILERPLATE);
      delete process.env.INK_HF_MODEL;
      const unconfigured = await queryNeuralBridge(doc.text, doc.sentences, "general");
      assert.equal(unconfigured.mlServiceAvailable, false);
      assert.equal(fetchCount, 0, "a token alone must not invoke an unspecified classifier");

      process.env.INK_HF_MODEL = "fixture/ai-text-detector";
      const res = await queryNeuralBridge(doc.text, doc.sentences, "general");
      assert.equal(res.mlServiceAvailable, true);
      const cls = res.signals.find((s) => s.id === "neural-classifier");
      assert.equal(cls?.available, true);
      assert.equal(cls?.score, 79);

      const llmDisabled = await runLlmForensic(doc.text, { useLlmForensic: false });
      assert.equal(llmDisabled.signal.available, false);
      assert.equal(llmDisabled.signal.status, "skipped");
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.INK_DETECTOR_URL;
      else process.env.INK_DETECTOR_URL = prevUrl;
      if (prevHf === undefined) delete process.env.HF_API_TOKEN;
      else process.env.HF_API_TOKEN = prevHf;
      if (prevHfModel === undefined) delete process.env.INK_HF_MODEL;
      else process.env.INK_HF_MODEL = prevHfModel;
      if (prevHfLabel === undefined) delete process.env.INK_HF_AI_LABEL;
      else process.env.INK_HF_AI_LABEL = prevHfLabel;
    }
  });

  // ------------------------------------------------------------------ 6. Ensemble & detectAi
  await test("ensemble.ts handles band thresholds, insufficient length, weight renormalization, and dialect safety", async () => {
    assert.equal(scoreToBand(0), "human-likely");
    assert.equal(scoreToBand(34), "human-likely");
    assert.equal(scoreToBand(35), "uncertain");
    assert.equal(scoreToBand(64), "uncertain");
    assert.equal(scoreToBand(65), "ai-likely");
    assert.equal(scoreToBand(100), "ai-likely");

    const shortReport = await detectAi("Short paragraph only twelve words long for testing insufficient band threshold.", {
      useLlmForensic: false,
    });
    assert.equal(shortReport.band, "insufficient");
    assert.equal(shortReport.confidenceInterval, undefined);

    const humanRep = await detectAi(HUMAN_NATIVE, { useLlmForensic: false });
    const eslRep = await detectAi(ESL_HUMAN, { useLlmForensic: false });
    const hingRep = await detectAi(HINGLISH_LATIN, { useLlmForensic: false });
    const aiRep = await detectAi(AI_BOILERPLATE, { useLlmForensic: false });

    assert.equal(humanRep.band, "human-likely", `native human got ${humanRep.overallScore}`);
    assert.ok(eslRep.overallScore < 65, `ESL human false positive: ${eslRep.overallScore}`);
    assert.equal(hingRep.band, "human-likely", `Hinglish human got ${hingRep.overallScore}`);
    assert.equal(aiRep.band, "ai-likely", `AI boilerplate got ${aiRep.overallScore}`);
    assert.equal(aiRep.detectorTier, "statistical-stylometry");
    assert.equal(aiRep.calibration.empiricallyValidated, false);
    assert.equal(aiRep.confidenceInterval, undefined);
    assert.ok(aiRep.paragraphs.every((paragraph) => paragraph.confidence === undefined));
    assert.ok(aiRep.signals.every((signal) => signal.confidence === undefined));

    const activeWeightSum = aiRep.signals
      .filter((s) => s.available)
      .reduce((sum, s) => sum + s.weight, 0);
    assert.ok(Math.abs(activeWeightSum - 1) <= 0.01, `weight sum=${activeWeightSum}`);
    for (const s of aiRep.signals.filter((x) => !x.available)) {
      assert.equal(s.weight, 0);
      assert.equal(s.score, null);
    }

    // Direct buildEnsembleReport test with synthetic active neural signals.
    const doc = segment(AI_BOILERPLATE);
    const syntheticEnsemble = buildEnsembleReport({
      doc,
      perplexity: analysePerplexity(AI_BOILERPLATE, doc),
      stylometry: analyseStylometry(AI_BOILERPLATE, { segment: doc }),
      integrity: {
        ...auditIntegrity(AI_BOILERPLATE),
        flags: [
          {
            kind: "mixed-script-words",
            count: 40,
            severity: "high",
            message: "Synthetic integrity-only regression signal.",
          },
        ],
        homoglyphCount: 40,
        mixedScriptWords: 40,
        zeroWidthCount: 5,
        bidiCount: 2,
      },
      neural: {
        mlServiceAvailable: true,
        signals: [
          {
            id: "cross-perplexity-binoculars",
            name: "Binoculars Cross-Perplexity",
            category: "neural",
            available: true,
            score: 88,
            weight: 0.18,
            confidence: 0.9,
            status: "active",
            summary: "synthetic",
            metrics: {},
          },
          {
            id: "probability-curvature",
            name: "Fast-DetectGPT Curvature",
            category: "curvature",
            available: true,
            score: 82,
            weight: 0.14,
            confidence: 0.85,
            status: "active",
            summary: "synthetic",
            metrics: {},
          },
          {
            id: "neural-classifier",
            name: "Neural Sequence Classifier",
            category: "neural",
            available: true,
            score: 90,
            weight: 0.12,
            confidence: 0.86,
            status: "active",
            summary: "synthetic",
            metrics: {},
          },
        ],
        sentenceScores: new Map(),
        tokenAttributions: [],
      },
      llm: await runLlmForensic(AI_BOILERPLATE, { useLlmForensic: false }),
      dialectRequested: "auto",
    });
    assert.equal(syntheticEnsemble.detectorTier, "ensemble-neural-heuristic");
    assert.equal(syntheticEnsemble.mlServiceAvailable, true);
    assert.ok(syntheticEnsemble.overallScore >= 70);
    assert.ok(syntheticEnsemble.attackAudit.riskScore >= 90);
    const integritySignal = syntheticEnsemble.signals.find(
      (signal) => signal.category === "integrity",
    );
    assert.equal(integritySignal?.weight, 0);
    const scoreFromWritingSignals = syntheticEnsemble.signals
      .filter((signal) => signal.category !== "integrity" && signal.available && signal.score !== null)
      .reduce((sum, signal) => sum + signal.score! * signal.weight, 0);
    assert.equal(syntheticEnsemble.overallScore, Math.round(scoreFromWritingSignals));
  });

  // ------------------------------------------------------------------ 7. Full analyse.ts integration
  await test("analyse.ts integrates AI ensemble, paraphrase matching, integrity, and wipes raw source text", async () => {
    const sourceDocText =
      "Machine learning models require substantial amounts of labelled training data to generalise well. " +
      "When the training set is small or biased the resulting model tends to reproduce those biases at inference time. " +
      "Researchers have therefore explored semi supervised approaches that combine a small labelled set with a much larger unlabelled corpus.";
    const submission = `${AI_BOILERPLATE}\n\nStatistical algorithms need large quantities of annotated training examples to generalize effectively.`;
    const report = await analyse({
      text: submission,
      sources: [
        {
          id: "src-1",
          title: "Reference Paper",
          kind: "upload",
          text: sourceDocText,
        },
      ],
      allowWeb: false,
      allowResearch: false,
      verifyScholarly: false,
      useLlmForensic: false,
    });

    assert.equal(report.methodVersion, "ink-evidence-3");
    assert.equal(report.checks.ai, true);
    assert.ok(report.ai && report.ai.overallScore >= 65);
    assert.ok(report.phrasing && report.phrasing.candidates.length >= 1);
    assert.ok(
      report.coverage?.some((c) => c.provider === "AI text detection" && c.status === "compared"),
    );
    for (const row of report.match.sources) {
      assert.equal(row.source.text, "", "raw source text must be wiped after matching");
    }

    await assert.rejects(() => analyse({ text: "too short", allowWeb: false }), /200/);
    await assert.rejects(() => analyse({ text: "x".repeat(120001), allowWeb: false }), /1,?20,?000/);
  });

  // ------------------------------------------------------------------ 8. Benchmark snapshot verification
  await test("benchmark-snapshot.json exists, conforms to BenchmarkReportSnapshot, and passes fairness thresholds", async () => {
    const raw = await readFile(
      resolve(process.cwd(), "lib/ink/benchmark-snapshot.json"),
      "utf8",
    );
    const snap = JSON.parse(raw) as BenchmarkReportSnapshot;
    assert.equal(snap.sampleCount, 120);
    assert.equal(snap.humanCount, 60);
    assert.equal(snap.aiCount, 60);
    assert.equal(snap.reliabilityBins.length, 10);
    assert.equal(
      snap.reliabilityBins.reduce((s, b) => s + b.count, 0),
      120,
    );
    assert.ok(snap.overall.auroc >= 0.85, `AUROC too low: ${snap.overall.auroc}`);
    assert.ok(snap.overall.fpr <= 0.05, `Overall FPR too high: ${snap.overall.fpr}`);
    assert.ok(snap.overall.scoreLabelGap >= 0 && snap.overall.scoreLabelGap <= 1);
    assert.deepEqual(
      snap.byDialect.map((d) => d.slice),
      ["native", "esl", "hinglish"],
    );
    assert.deepEqual(
      snap.byDomain.map((d) => d.slice),
      ["academic", "technical", "general", "creative"],
    );
    assert.deepEqual(
      snap.byAttack.map((a) => a.slice),
      ["none", "paraphrased", "humanizer", "homoglyph"],
    );
    assert.ok((snap.byModelFamily?.length ?? 0) >= 5);
    assert.ok(snap.fairnessSummary);
    assert.ok((snap.fairnessSummary!.nativeFalsePositiveRate ?? 1) <= 0.05);
    assert.ok((snap.fairnessSummary!.hinglishFalsePositiveRate ?? 1) <= 0.05);
    assert.ok((snap.fairnessSummary!.eslFalsePositiveRate ?? 1) <= 0.1);

    const payload = await getBenchmarksPayload();
    assert.equal(payload.measured, true);
    assert.equal(payload.snapshotPresent, true);
    assert.equal(payload.snapshotSource, "lib/ink/benchmark-snapshot.json");
    assert.equal(payload.corpusSampleCount, 120);
  });

  console.log(`\nPASS AI Ink detector suite: ${checks} checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
