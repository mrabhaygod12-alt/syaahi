import {
  FLAT_AFFECT_PHRASES,
  FORMULAIC_PHRASES,
  findPhraseMatches,
  phraseBoundaryRegex,
} from "../style";
import { segment, tokens, type Segment } from "../text";
import type {
  DetectorSignal,
  DialectProfile,
  TokenHeatSpan,
} from "../types";

export type DetectedDialect = Exclude<DialectProfile, "auto">;

export interface DialectDetectionResult {
  detected: DetectedDialect;
  active: DetectedDialect;
  confidence: number;
  devanagariRatio: number;
  latinRatio: number;
  hinglishMarkerCount: number;
  eslMarkerCount: number;
  academicMarkerCount: number;
  technicalMarkerCount: number;
  /** Signed prior adjustment in percentage points (negative lowers false-positive AI risk). */
  fairnessAdjustment: number;
  markers: string[];
}

export interface StylometryFeatures {
  wordCount: number;
  sentenceCount: number;
  paragraphCount: number;
  sentenceLengthMean: number;
  sentenceLengthStd: number;
  sentenceLengthCV: number;
  sentenceLengthSkewness: number;
  shortSentenceRatio: number;
  longSentenceRatio: number;
  adjacentLengthDiffMean: number;
  paragraphLengthCV: number;
  ttr: number;
  mtld: number;
  yulesK: number;
  hapaxRatio: number;
  avgWordLength: number;
  longWordRatio: number;
  functionWordRatio: number;
  prepositionRatio: number;
  auxiliaryRatio: number;
  determinerRatio: number;
  pronounRatio: number;
  firstPersonPronounRatio: number;
  conjunctionRatio: number;
  contractionRatio: number;
  nominalizationRatio: number;
  adverbLyRatio: number;
  adjectiveMorphRatio: number;
  passiveVoiceDensity: number;
  formulaicDensity: number;
  flatAffectDensity: number;
  repeatedOpeningRatio: number;
  punctuationEntropy: number;
  emDashPer100Words: number;
  semicolonColonPer100Words: number;
  parentheticalPer100Words: number;
  commaPerSentence: number;
  digitSpecificityRatio: number;
  hedgingModalDensity: number;
  triadicParallelismRate: number;
  humanizerSynonymSwapScore: number;
}

export interface SentenceStylometryResult {
  index: number;
  start: number;
  end: number;
  stylometryScore: number;
  reasons: string[];
  tokenSpans: TokenHeatSpan[];
  hasFormulaic: boolean;
  hasFlatAffect: boolean;
  hasParallelism: boolean;
  hasHumanizerSwap: boolean;
  hasConcreteHumanCue: boolean;
}

export interface StylometryAnalysis {
  signal: DetectorSignal;
  dialect: DialectDetectionResult;
  features: StylometryFeatures;
  sentences: SentenceStylometryResult[];
  paraphraseRiskScore: number;
}

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const scale = (value: number, lo: number, hi: number) =>
  clamp(((value - lo) / (hi - lo)) * 100);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

// 170+ closed-class English function words grouped by syntactic class.
const PREPOSITIONS = new Set([
  "in", "on", "at", "by", "for", "with", "from", "to", "of", "into", "onto",
  "upon", "about", "above", "across", "after", "against", "along", "among",
  "around", "before", "behind", "below", "beneath", "beside", "besides",
  "between", "beyond", "despite", "down", "during", "except", "inside",
  "near", "off", "outside", "over", "past", "per", "since", "through",
  "throughout", "toward", "towards", "under", "underneath", "until", "unto",
  "via", "within", "without",
]);

const AUXILIARIES = new Set([
  "be", "am", "is", "are", "was", "were", "being", "been", "have", "has",
  "had", "having", "do", "does", "did", "doing", "will", "would", "shall",
  "should", "can", "could", "may", "might", "must", "ought", "need", "dare",
]);

const DETERMINERS = new Set([
  "the", "a", "an", "this", "that", "these", "those", "my", "your", "his",
  "her", "its", "our", "their", "some", "any", "no", "every", "each",
  "either", "neither", "much", "many", "more", "most", "few", "fewer",
  "little", "less", "several", "all", "both", "half", "such", "what",
  "which", "whose",
]);

const PRONOUNS = new Set([
  "i", "me", "mine", "myself", "we", "us", "ours", "ourselves", "you",
  "yours", "yourself", "yourselves", "he", "him", "himself", "she", "hers",
  "herself", "it", "itself", "they", "them", "theirs", "themselves", "who",
  "whom", "whoever", "whomever", "one", "ones", "oneself", "something",
  "anything", "nothing", "everything", "someone", "anyone", "everyone",
  "nobody", "somebody", "anybody", "everybody",
]);

const FIRST_PERSON_PRONOUNS = new Set([
  "i", "me", "my", "mine", "myself", "we", "us", "our", "ours", "ourselves",
]);

const CONJUNCTIONS = new Set([
  "and", "or", "but", "nor", "yet", "so", "although", "though", "because",
  "since", "unless", "until", "while", "whereas", "wherever", "whenever",
  "whether", "if", "once", "as", "than", "provided", "lest", "whereas",
  "however", "therefore", "moreover", "furthermore", "consequently",
  "nevertheless",
]);

const EXTRA_FUNCTION_WORDS = new Set([
  "not", "never", "always", "often", "usually", "typically", "generally",
  "perhaps", "maybe", "almost", "quite", "rather", "very", "too", "also",
  "only", "just", "still", "already", "here", "there", "then", "now",
  "where", "when", "why", "how",
]);

const FUNCTION_WORDS = new Set([
  ...PREPOSITIONS,
  ...AUXILIARIES,
  ...DETERMINERS,
  ...PRONOUNS,
  ...CONJUNCTIONS,
  ...EXTRA_FUNCTION_WORDS,
]);

const EXTRA_LLM_PHRASES = [
  "sheds light on",
  "nuanced understanding",
  "double-edged sword",
  "myriad of",
  "plethora of",
  "indispensable tool",
  "pivotal shift",
  "foster a sense of",
  "pave the way",
  "bridge the gap",
  "beacon of",
  "delves deep",
  "in today's digital age",
  "stands as a testament",
] as const;

const ALL_CLICHE_PHRASES = [...FORMULAIC_PHRASES, ...EXTRA_LLM_PHRASES] as const;

const HIGH_SIGNAL_LLM_CLICHES = new Set([
  "delve into",
  "tapestry of",
  "navigate the complexities",
  "serves as a testament",
  "a testament to",
  "stands as a testament",
  "unlock the potential",
  "harness the power",
  "ever-evolving",
  "ever-changing",
  "cutting-edge",
  "game-changer",
  "revolutionize",
  "paradigm shift",
  "in today's fast-paced",
  "in today's digital age",
  "in the realm of",
  "double-edged sword",
  "pave the way",
]);

/** Synonyms commonly injected by automated paraphrasing / "humanizer" tools. */
const HUMANIZER_SWAP_WORDS = [
  "utilize", "utilized", "utilizes", "utilizing",
  "employ", "employed", "employs",
  "paramount", "preeminent", "plethora", "myriad",
  "commence", "commenced", "ascertain", "ameliorate", "exacerbate",
  "ubiquitous", "cognizant", "endeavor", "endeavors",
  "subsequently", "heretofore", "thereby", "whilst", "amongst",
  "aforementioned", "indispensable", "inexorably", "ostensibly",
  "pivotal", "cornerstone", "linchpin", "unequivocally",
] as const;

const NON_ADVERB_LY = new Set([
  "only", "early", "family", "reply", "apply", "supply", "july", "holy",
  "ugly", "daily", "weekly", "monthly", "yearly", "friendly", "likely",
  "unlikely", "lonely", "lovely", "silly", "belly", "ally", "rally",
]);

const HINGLISH_PARTICLES = [
  "hai", "hain", "kya", "nahi", "nahin", "mein", "aur", "kyunki", "kyoki",
  "toh", "bhi", "lekin", "matlab", "yaar", "samajh", "bhai", "wala", "wali",
  "wale", "karna", "kiya", "karo", "raha", "rahi", "rahe", "hota", "hoti",
  "hote", "achha", "accha", "bahut", "thoda", "kaafi", "bilkul", "aise",
  "waise", "jab", "tab", "agar", "phir", "abhi", "yahan", "wahan", "aap",
  "woh", "yeh", "iska", "uska", "apna", "chahiye", "pata", "sahi", "galat",
  "dekh", "bol",
] as const;

const ESL_MARKERS = [
  "nowadays", "in society", "from my point of view", "according to me",
  "last but not least", "as we know", "due to the fact that",
  "more and more", "researches", "informations", "evidences", "equipments",
  "firstly", "secondly", "thirdly", "on the other hand", "very much",
  "we can see that", "in my opinion", "to be honest", "in a nutshell",
  "at the present time", "every people", "many peoples",
] as const;

const ACADEMIC_MARKERS = [
  "methodology", "empirical", "hypothesis", "hypotheses", "correlation",
  "regression", "participants", "literature", "findings", "et al",
  "abstract", "appendix", "references", "bibliography", "significant",
  "variance", "dataset", "baseline", "evaluation", "theoretical",
  "longitudinal", "qualitative", "quantitative", "statistically",
] as const;

const TECHNICAL_MARKERS = [
  "api", "http", "https", "json", "sql", "async", "await", "schema",
  "endpoint", "latency", "throughput", "compiler", "runtime", "database",
  "algorithm", "complexity", "vector", "tensor", "gradient", "kernel",
  "mutex", "buffer", "regex", "utf-8", "sha-256", "typescript", "python",
  "docker", "kubernetes", "git", "cli", "sdk", "oauth", "jwt",
] as const;

const HINGLISH_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${HINGLISH_PARTICLES.join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);
const PASSIVE_RE =
  /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}(?:ed|en)|shown|found|seen|given|taken|made|built|known|kept|held|set|led|felt|done)\b/gi;
const TRIADIC_RE =
  /,\s+[^,.!?;]{2,45},\s+(?:and|or)\s+[^,.!?;]{2,45}|\bnot\s+only\b[^.!?]{2,80}\bbut\s+also\b/gi;
const CONTRACTION_RE =
  /\b[a-z]+(?:'t|'re|'ve|'ll|'d|'m|'s)\b/gi;
const HEDGING_MODAL_RE =
  /\b(?:may|might|could|would|should|often|typically|generally|tend to|tends to|can)\b/gi;

/** Length-invariant lexical diversity (McCarthy & Jarvis 2010 bidirectional MTLD). */
function computeMtld(words: string[], threshold = 0.72): number {
  if (words.length < 15) {
    const unique = new Set(words).size;
    return words.length ? round3((unique / words.length) * 50) : 0;
  }

  const pass = (seq: string[]) => {
    let factors = 0;
    let count = 0;
    const seen = new Set<string>();
    for (const w of seq) {
      count += 1;
      seen.add(w);
      const ttr = seen.size / count;
      if (ttr <= threshold) {
        factors += 1;
        count = 0;
        seen.clear();
      }
    }
    if (count > 0) {
      const remTtr = seen.size / count;
      factors += (1 - remTtr) / Math.max(0.001, 1 - threshold);
    }
    return factors > 0 ? seq.length / factors : seq.length;
  };

  const forward = pass(words);
  const backward = pass([...words].reverse());
  return round3((forward + backward) / 2);
}

/** Yule's K lexical repetitiveness constant (length-invariant). */
function computeYulesK(words: string[]): number {
  const n = words.length;
  if (n < 5) return 0;
  const freq = new Map<string, number>();
  for (const w of words) freq.set(w, (freq.get(w) || 0) + 1);
  const freqOfFreq = new Map<number, number>();
  for (const f of freq.values()) {
    freqOfFreq.set(f, (freqOfFreq.get(f) || 0) + 1);
  }
  let sumI2Vi = 0;
  for (const [i, vi] of freqOfFreq) {
    sumI2Vi += i * i * vi;
  }
  return round3((10000 * (sumI2Vi - n)) / (n * n));
}

function shannonPunctuationEntropy(text: string): number {
  const marks = text.match(/[,.;:!?\-—()"']/g) || [];
  if (!marks.length) return 0;
  const counts = new Map<string, number>();
  for (const m of marks) counts.set(m, (counts.get(m) || 0) + 1);
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / marks.length;
    entropy -= p * Math.log2(p);
  }
  return round3(entropy);
}

/**
 * Detect script/register dialect profile and compute fairness calibration
 * offset so ESL, Hinglish, and academic writers are not penalized for
 * non-LLM formal transitions or code-switching.
 */
export function detectDialectProfile(
  rawText: string,
  requested: DialectProfile = "auto",
): DialectDetectionResult {
  const doc = segment(rawText);
  const text = doc.text;
  const words = tokens(text);
  const wordCount = Math.max(1, words.length);

  const letters = (text.match(/\p{L}/gu) || []).length || 1;
  const devanagariChars = (text.match(/[\u0900-\u097f]/g) || []).length;
  const latinChars = (text.match(/[a-z]/gi) || []).length;
  const devanagariRatio = round3(devanagariChars / letters);
  const latinRatio = round3(latinChars / letters);

  const hinglishMatches = [...text.matchAll(HINGLISH_RE)].map((m) =>
    m[0].toLowerCase(),
  );
  const uniqueHinglish = new Set(hinglishMatches);
  const hinglishDensity = (hinglishMatches.length / wordCount) * 100;

  const eslMatches = findPhraseMatches(text, ESL_MARKERS);
  const eslMarkerCount = eslMatches.length;

  const academicMatches = findPhraseMatches(text, ACADEMIC_MARKERS);
  const hasCitations =
    /\[\d{1,4}(?:\s*[,;–-]\s*\d{1,4})*\]|\([A-Z][a-zA-Z'’-]+(?:\s+et\s+al\.?)?,?\s*(?:19|20)\d{2}\)|\bdoi:\s*10\.\d{4,9}/u.test(
      text,
    );
  const academicMarkerCount = academicMatches.length + (hasCitations ? 3 : 0);

  const codeIdentifiers = (
    text.match(/\b[a-z]+[A-Z][a-zA-Z0-9]*\b|\b[a-z]+_[a-z0-9_]+\b|`[^`]{1,40}`/g) ||
    []
  ).length;
  const technicalMatches = findPhraseMatches(text, TECHNICAL_MARKERS);
  const technicalMarkerCount = technicalMatches.length + codeIdentifiers;

  const hardCliches = findPhraseMatches(text, [...HIGH_SIGNAL_LLM_CLICHES]).length;

  let detected: DetectedDialect = "general";
  let confidence = 0.65;
  const markers: string[] = [];

  if (
    devanagariRatio >= 0.02 ||
    (hinglishMatches.length >= 3 &&
      uniqueHinglish.size >= 2 &&
      hinglishDensity >= 0.8)
  ) {
    detected = "hinglish";
    confidence = clamp(
      0.7 + devanagariRatio * 1.5 + Math.min(0.25, hinglishMatches.length * 0.03),
      0.6,
      0.98,
    );
    if (devanagariRatio >= 0.02) {
      markers.push(`Devanagari script (${Math.round(devanagariRatio * 100)}%)`);
    }
    if (uniqueHinglish.size) {
      markers.push(
        `Hindi particles: ${[...uniqueHinglish].slice(0, 4).join(", ")}`,
      );
    }
  } else if (
    technicalMarkerCount >= 3 &&
    (technicalMarkerCount / wordCount) * 100 >= 1.5
  ) {
    detected = "technical";
    confidence = clamp(0.68 + technicalMarkerCount * 0.03, 0.6, 0.94);
    markers.push(`${technicalMarkerCount} technical/code markers`);
  } else if (
    eslMarkerCount >= 2 &&
    hardCliches === 0 &&
    (eslMarkerCount / wordCount) * 100 >= 0.7
  ) {
    detected = "esl";
    confidence = clamp(0.62 + eslMarkerCount * 0.05, 0.55, 0.9);
    markers.push(
      `L2 phrasing cues: ${[...new Set(eslMatches.map((m) => m.phrase))].slice(0, 3).join(", ")}`,
    );
  } else if (
    academicMarkerCount >= 3 ||
    (hasCitations && academicMarkerCount >= 1)
  ) {
    detected = "academic";
    confidence = clamp(0.65 + academicMarkerCount * 0.04, 0.6, 0.93);
    markers.push(`${academicMarkerCount} academic/citation markers`);
  } else {
    detected = "general";
    confidence = 0.7;
    markers.push("Standard general prose");
  }

  const active: DetectedDialect =
    requested && requested !== "auto" ? requested : detected;

  // Fairness calibration adjustment in percentage points:
  // Protects non-native ESL, Hinglish code-switched, and citation-backed academic
  // prose from transition/nominalization false positives when hard LLM clichés are absent.
  let fairnessAdjustment = 0;
  if (active === "hinglish") {
    fairnessAdjustment = hardCliches === 0 ? -13 : -7;
  } else if (active === "esl") {
    fairnessAdjustment = hardCliches === 0 ? -11 : -4;
  } else if (active === "academic") {
    fairnessAdjustment = hardCliches === 0 ? -4 : 0;
  } else if (active === "technical") {
    fairnessAdjustment = hardCliches === 0 ? -5 : 0;
  }

  return {
    detected,
    active,
    confidence: round3(confidence),
    devanagariRatio,
    latinRatio,
    hinglishMarkerCount: hinglishMatches.length,
    eslMarkerCount,
    academicMarkerCount,
    technicalMarkerCount,
    fairnessAdjustment,
    markers,
  };
}

function addTokenSpan(
  spans: TokenHeatSpan[],
  start: number,
  end: number,
  text: string,
  weight: number,
  reason: string,
) {
  if (end <= start) return;
  if (spans.some((s) => !(end <= s.start || start >= s.end))) return;
  spans.push({
    start,
    end,
    text,
    weight: Math.round(Math.max(-1, Math.min(1, weight)) * 100) / 100,
    reason,
  });
}

export function analyseStylometry(
  input: string,
  opts: { dialect?: DialectProfile; segment?: Segment } = {},
): StylometryAnalysis {
  const doc = opts.segment || segment(input);
  const text = doc.text;
  const words = tokens(text);
  const nWords = words.length;
  const per100 = (n: number) => (nWords ? (n / nWords) * 100 : 0);

  const dialect = detectDialectProfile(text, opts.dialect || "auto");

  // --- Lexical & POS-proxy counts ------------------------------------------
  const wordFreq = new Map<string, number>();
  let totalChars = 0;
  let longWords = 0;
  let funcCount = 0;
  let prepCount = 0;
  let auxCount = 0;
  let detCount = 0;
  let pronCount = 0;
  let firstPersonCount = 0;
  let conjCount = 0;
  let nominalCount = 0;
  let adverbLyCount = 0;
  let adjMorphCount = 0;

  for (const w of words) {
    wordFreq.set(w, (wordFreq.get(w) || 0) + 1);
    totalChars += w.length;
    if (w.length >= 8) longWords += 1;
    if (FUNCTION_WORDS.has(w)) funcCount += 1;
    if (PREPOSITIONS.has(w)) prepCount += 1;
    if (AUXILIARIES.has(w)) auxCount += 1;
    if (DETERMINERS.has(w)) detCount += 1;
    if (PRONOUNS.has(w)) pronCount += 1;
    if (FIRST_PERSON_PRONOUNS.has(w)) firstPersonCount += 1;
    if (CONJUNCTIONS.has(w)) conjCount += 1;

    if (
      w.length >= 6 &&
      /(?:tion|sion|ment|ness|ity|ance|ence)$/i.test(w)
    ) {
      nominalCount += 1;
    }
    if (w.length >= 4 && w.endsWith("ly") && !NON_ADVERB_LY.has(w)) {
      adverbLyCount += 1;
    }
    if (
      w.length >= 5 &&
      /(?:ive|ous|ful|less|able|ible)$/i.test(w)
    ) {
      adjMorphCount += 1;
    }
  }

  let hapaxCount = 0;
  for (const c of wordFreq.values()) {
    if (c === 1) hapaxCount += 1;
  }

  const ttr = nWords ? round3(wordFreq.size / nWords) : 0;
  const mtld = computeMtld(words);
  const yulesK = computeYulesK(words);
  const hapaxRatio = nWords ? round3(hapaxCount / nWords) : 0;
  const avgWordLength = nWords ? round3(totalChars / nWords) : 0;
  const longWordRatio = nWords ? round3(longWords / nWords) : 0;

  const contractions = (text.match(CONTRACTION_RE) || []).length;
  const passiveHits = (text.match(PASSIVE_RE) || []).length;
  const triadicHits = (text.match(TRIADIC_RE) || []).length;
  const hedgingHits = (text.match(HEDGING_MODAL_RE) || []).length;

  const clicheMatches = findPhraseMatches(text, ALL_CLICHE_PHRASES);
  const flatMatches = findPhraseMatches(text, FLAT_AFFECT_PHRASES);
  const humanizerMatches = findPhraseMatches(text, HUMANIZER_SWAP_WORDS);

  // --- Sentence-level length distribution & skewness -----------------------
  const sentLengths = doc.sentences.map((s) => s.words).filter((n) => n > 0);
  const nSents = sentLengths.length;
  const sMean = nSents
    ? sentLengths.reduce((a, b) => a + b, 0) / nSents
    : 0;
  const sVar = nSents
    ? sentLengths.reduce((sum, x) => sum + (x - sMean) ** 2, 0) / nSents
    : 0;
  const sStd = Math.sqrt(sVar);
  const sCv = sMean ? sStd / sMean : 0;
  const sSkew =
    nSents >= 3 && sStd > 0.01
      ? sentLengths.reduce((sum, x) => sum + ((x - sMean) / sStd) ** 3, 0) /
        nSents
      : 0;

  let adjDiffSum = 0;
  for (let i = 1; i < sentLengths.length; i += 1) {
    adjDiffSum += Math.abs(sentLengths[i] - sentLengths[i - 1]);
  }
  const adjLengthDiffMean =
    sentLengths.length > 1 ? adjDiffSum / (sentLengths.length - 1) : 0;

  // Paragraph length CV
  const paraWords = doc.paragraphs
    .map((p) => p.text.split(/\s+/).filter(Boolean).length)
    .filter((n) => n > 0);
  let paraCv = 0;
  if (paraWords.length >= 3) {
    const pMean = paraWords.reduce((a, b) => a + b, 0) / paraWords.length;
    const pStd = Math.sqrt(
      paraWords.reduce((s, x) => s + (x - pMean) ** 2, 0) / paraWords.length,
    );
    paraCv = pMean ? pStd / pMean : 0;
  }

  // Repeated sentence openings
  const openingCounts = new Map<string, number>();
  for (const s of doc.sentences) {
    const head = tokens(s.text).slice(0, 2).join(" ");
    if (head) openingCounts.set(head, (openingCounts.get(head) || 0) + 1);
  }
  let repeatedSentCount = 0;
  for (const s of doc.sentences) {
    const head = tokens(s.text).slice(0, 2).join(" ");
    if (head && (openingCounts.get(head) || 0) >= 3) repeatedSentCount += 1;
  }
  const repeatedOpeningRatio = doc.sentences.length
    ? round3(repeatedSentCount / doc.sentences.length)
    : 0;

  // Punctuation profile
  const punctuationEntropy = shannonPunctuationEntropy(text);
  const emDashCount = (text.match(/—|--/g) || []).length;
  const semiColonCount = (text.match(/[;:]/g) || []).length;
  const parenCount = (text.match(/\([^)]{2,120}\)/g) || []).length;
  const commaCount = (text.match(/,/g) || []).length;
  const digitTokenCount = words.filter((w) => /\d/.test(w)).length;

  // Humanizer / synonym-swap risk score:
  // Elevated rare thesaurus words + elevated Yule/MTLD strain + low contractions/first-person.
  const humanizerDensity = per100(humanizerMatches.length);
  const uniqueHumanizerCount = new Set(
    humanizerMatches.map((m) => m.phrase.toLowerCase()),
  ).size;
  const lexicalStrain =
    nWords >= 80
      ? scale(mtld, 85, 165) * 0.5 + scale(yulesK, 130, 50) * 0.5
      : 0;
  const paraphraseRiskScore = Math.round(
    clamp(
      (uniqueHumanizerCount >= 2 ? scale(humanizerDensity, 0.35, 2.5) : scale(humanizerDensity, 1.0, 3.0)) *
        0.65 +
        lexicalStrain * 0.25 +
        scale(per100(clicheMatches.length), 0.4, 3.0) * 0.1,
    ),
  );

  const features: StylometryFeatures = {
    wordCount: nWords,
    sentenceCount: doc.sentences.length,
    paragraphCount: doc.paragraphs.length,
    sentenceLengthMean: round3(sMean),
    sentenceLengthStd: round3(sStd),
    sentenceLengthCV: round3(sCv),
    sentenceLengthSkewness: round3(sSkew),
    shortSentenceRatio: nSents
      ? round3(sentLengths.filter((n) => n < 8).length / nSents)
      : 0,
    longSentenceRatio: nSents
      ? round3(sentLengths.filter((n) => n > 32).length / nSents)
      : 0,
    adjacentLengthDiffMean: round3(adjLengthDiffMean),
    paragraphLengthCV: round3(paraCv),
    ttr,
    mtld,
    yulesK,
    hapaxRatio,
    avgWordLength,
    longWordRatio,
    functionWordRatio: nWords ? round3(funcCount / nWords) : 0,
    prepositionRatio: nWords ? round3(prepCount / nWords) : 0,
    auxiliaryRatio: nWords ? round3(auxCount / nWords) : 0,
    determinerRatio: nWords ? round3(detCount / nWords) : 0,
    pronounRatio: nWords ? round3(pronCount / nWords) : 0,
    firstPersonPronounRatio: nWords ? round3(firstPersonCount / nWords) : 0,
    conjunctionRatio: nWords ? round3(conjCount / nWords) : 0,
    contractionRatio: nWords ? round3(contractions / nWords) : 0,
    nominalizationRatio: nWords ? round3(nominalCount / nWords) : 0,
    adverbLyRatio: nWords ? round3(adverbLyCount / nWords) : 0,
    adjectiveMorphRatio: nWords ? round3(adjMorphCount / nWords) : 0,
    passiveVoiceDensity: doc.sentences.length
      ? round3(passiveHits / doc.sentences.length)
      : 0,
    formulaicDensity: round3(per100(clicheMatches.length)),
    flatAffectDensity: round3(per100(flatMatches.length)),
    repeatedOpeningRatio,
    punctuationEntropy,
    emDashPer100Words: round3(per100(emDashCount)),
    semicolonColonPer100Words: round3(per100(semiColonCount)),
    parentheticalPer100Words: round3(per100(parenCount)),
    commaPerSentence: doc.sentences.length
      ? round3(commaCount / doc.sentences.length)
      : 0,
    digitSpecificityRatio: round3(per100(digitTokenCount)),
    hedgingModalDensity: round3(per100(hedgingHits)),
    triadicParallelismRate: doc.sentences.length
      ? round3(triadicHits / doc.sentences.length)
      : 0,
    humanizerSynonymSwapScore: paraphraseRiskScore,
  };

  // --- Dialect-aware thresholds for long-word / nominalization / clichés ---
  const longWordLo =
    dialect.active === "academic" || dialect.active === "technical" ? 0.28 : 0.2;
  const longWordHi =
    dialect.active === "academic" || dialect.active === "technical" ? 0.48 : 0.4;
  const clicheLo = dialect.active === "esl" ? 0.65 : 0.2;
  const clicheHi = dialect.active === "esl" ? 4.2 : 2.6;

  const rhythmScore = scale(sCv, 0.55, 0.16);
  const adjRhythmScore = scale(adjLengthDiffMean, 9.5, 2.2);
  const paraScore = paraWords.length >= 3 ? scale(paraCv, 0.52, 0.14) : 45;
  const clicheScore = scale(features.formulaicDensity, clicheLo, clicheHi);
  const affectScore = scale(features.flatAffectDensity, 0, 1.1);
  const parallelismScore = scale(features.triadicParallelismRate, 0.05, 0.4);
  const punctFlatScore =
    nWords >= 60 ? scale(punctuationEntropy, 2.3, 0.9) : 35;
  const nominalScore = scale(
    features.nominalizationRatio,
    dialect.active === "academic" ? 0.09 : 0.05,
    dialect.active === "academic" ? 0.2 : 0.15,
  );
  const longWordScore = scale(longWordRatio, longWordLo, longWordHi);

  // Human countermeasures: authentic concrete details, first-person narrative, contractions
  // (attenuated if synonym-swap humanizer signals are elevated).
  const humanizerDamper = paraphraseRiskScore >= 35 ? 0.45 : 1;
  const concreteHumanDiscount =
    humanizerDamper *
    (scale(features.digitSpecificityRatio, 0.5, 4.5) * 0.12 +
      scale(features.firstPersonPronounRatio, 0.015, 0.07) * 0.15 +
      scale(features.contractionRatio, 0.005, 0.03) * 0.1);

  const rawDocScore =
    0.21 * rhythmScore +
    0.11 * adjRhythmScore +
    0.05 * paraScore +
    0.28 * clicheScore +
    0.09 * affectScore +
    0.08 * parallelismScore +
    0.08 * punctFlatScore +
    0.05 * nominalScore +
    0.05 * longWordScore -
    concreteHumanDiscount;

  // Non-linear convergence: heavy cliché clusters or extreme cadence uniformity
  // without concrete human markers (across general, academic, and technical prose,
  // while keeping ESL and Hinglish protected).
  const structuralFlatness =
    0.45 * rhythmScore + 0.3 * punctFlatScore + 0.25 * adjRhythmScore;
  const zeroHumanCues =
    features.digitSpecificityRatio === 0 &&
    features.firstPersonPronounRatio === 0 &&
    features.contractionRatio === 0;
  const nonMinorityDialect =
    dialect.active !== "esl" && dialect.active !== "hinglish";
  const convergencePeak = Math.max(
    clicheScore >= 75 ? 0.85 * clicheScore + 0.15 * structuralFlatness : 0,
    structuralFlatness >= 68 && zeroHumanCues && nonMinorityDialect
      ? 0.72 * structuralFlatness +
          0.28 * Math.max(clicheScore, parallelismScore, affectScore, nominalScore)
      : 0,
  );
  const convWeight = convergencePeak >= 80 ? 0.55 : 0.42;
  const blendedDocScore = Math.max(
    rawDocScore,
    (1 - convWeight) * rawDocScore + convWeight * convergencePeak,
  );

  const docScore = Math.round(
    clamp(blendedDocScore + dialect.fairnessAdjustment * 0.65),
  );

  // --- Per-sentence stylometry + token spans ------------------------------
  const sentenceResults: SentenceStylometryResult[] = doc.sentences.map(
    (s, idx) => {
      const sWords = tokens(s.text);
      const sWordLen = Math.max(1, sWords.length);
      const sCliches = findPhraseMatches(s.text, ALL_CLICHE_PHRASES);
      const sFlats = findPhraseMatches(s.text, FLAT_AFFECT_PHRASES);
      const sHumanizers = findPhraseMatches(s.text, HUMANIZER_SWAP_WORDS);
      const sTriad = [...s.text.matchAll(TRIADIC_RE)];
      const sNominal = sWords.filter(
        (w) =>
          w.length >= 6 && /(?:tion|sion|ment|ness|ity|ance|ence)$/i.test(w),
      ).length;
      const sLong = sWords.filter((w) => w.length >= 8).length;
      const hasDigits = /\d/.test(s.text);
      const hasQuotes = /["“”]/.test(s.text);
      const hasFirstPerson = sWords.some((w) => FIRST_PERSON_PRONOUNS.has(w));
      const hasContraction = CONTRACTION_RE.test(s.text);
      const headKey = sWords.slice(0, 2).join(" ");
      const isRepeatedOpen =
        Boolean(headKey) && (openingCounts.get(headKey) || 0) >= 3;

      const sClicheRisk = Math.min(100, sCliches.length * 42);
      const sFlatRisk = Math.min(100, sFlats.length * 45);
      const sHumanizerRisk = Math.min(100, sHumanizers.length * 36);
      const sParallelRisk = sTriad.length ? 72 : 0;
      const sUniformLenRisk =
        sMean > 0 ? scale(Math.abs(s.words - sMean) / sMean, 0.55, 0.08) : 50;
      const sNominalRisk = scale(sNominal / sWordLen, 0.05, 0.24);
      const sLongRisk = scale(sLong / sWordLen, longWordLo, longWordHi);

      let sentRaw =
        0.3 * sClicheRisk +
        0.14 * sFlatRisk +
        0.16 * sUniformLenRisk +
        0.12 * sParallelRisk +
        0.1 * sHumanizerRisk +
        0.1 * sNominalRisk +
        0.08 * sLongRisk;

      if (isRepeatedOpen) sentRaw += 10;
      if (hasDigits) sentRaw -= 14;
      if (hasQuotes) sentRaw -= 10;
      if (hasFirstPerson && sCliches.length === 0) sentRaw -= 14;
      if (hasContraction && sCliches.length === 0) sentRaw -= 8;

      const stylometryScore = Math.round(
        clamp(sentRaw + dialect.fairnessAdjustment * 0.55),
      );

      const reasons: string[] = [];
      if (sCliches.length) reasons.push("Formulaic transition cluster");
      if (sFlats.length) reasons.push("Generic intensifier or flat affect");
      if (sTriad.length) reasons.push("Triadic or template parallelism");
      if (sHumanizers.length && sNominal / sWordLen > 0.1) {
        reasons.push("Synonym-swap humanizer pattern");
      }
      if (isRepeatedOpen) reasons.push("Repeated sentence opening scaffold");

      const hasConcreteHumanCue =
        hasDigits || hasQuotes || (hasFirstPerson && sCliches.length === 0);
      if (hasConcreteHumanCue && stylometryScore < 40) {
        reasons.push("Concrete detail or authentic first-person voice");
      }

      // Build document-relative TokenHeatSpan[] inside [s.start, s.end).
      const tokenSpans: TokenHeatSpan[] = [];
      for (const m of sCliches) {
        addTokenSpan(
          tokenSpans,
          s.start + m.start,
          s.start + m.end,
          s.text.slice(m.start, m.end),
          HIGH_SIGNAL_LLM_CLICHES.has(m.phrase) ? 0.92 : 0.72,
          `Formulaic phrase ("${m.phrase}")`,
        );
      }
      for (const m of sFlats) {
        addTokenSpan(
          tokenSpans,
          s.start + m.start,
          s.start + m.end,
          s.text.slice(m.start, m.end),
          0.65,
          `Generic intensifier ("${m.phrase}")`,
        );
      }
      for (const m of sHumanizers) {
        addTokenSpan(
          tokenSpans,
          s.start + m.start,
          s.start + m.end,
          s.text.slice(m.start, m.end),
          0.55,
          `Elevated synonym swap ("${m.phrase}")`,
        );
      }

      // Highlight concrete human cues with negative weight (< 0).
      const numRe = /\b\d+(?:[.,]\d+)?%?\b/g;
      let nm: RegExpExecArray | null;
      while ((nm = numRe.exec(s.text))) {
        addTokenSpan(
          tokenSpans,
          s.start + nm.index,
          s.start + nm.index + nm[0].length,
          nm[0],
          -0.65,
          "Concrete numeric specificity",
        );
      }
      for (const fp of ["i", "i'm", "i've", "my", "me", "we", "our"]) {
        const fpRe = phraseBoundaryRegex(fp);
        let fm: RegExpExecArray | null;
        while ((fm = fpRe.exec(s.text))) {
          addTokenSpan(
            tokenSpans,
            s.start + fm.index,
            s.start + fm.index + fm[0].length,
            s.text.slice(fm.index, fm.index + fm[0].length),
            -0.5,
            "Personal first-person agency",
          );
          break;
        }
      }

      return {
        index: idx,
        start: s.start,
        end: s.end,
        stylometryScore,
        reasons,
        tokenSpans: tokenSpans.sort((a, b) => a.start - b.start).slice(0, 8),
        hasFormulaic: sCliches.length > 0,
        hasFlatAffect: sFlats.length > 0,
        hasParallelism: sTriad.length > 0,
        hasHumanizerSwap: sHumanizers.length > 0,
        hasConcreteHumanCue,
      };
    },
  );

  const confidence = round3(
    clamp(0.45 + Math.min(0.42, nWords / 750), 0.35, 0.88),
  );

  const signal: DetectorSignal = {
    id: "stylometry",
    name: "Computational Stylometry",
    category: "stylometry",
    available: nWords >= 20,
    score: nWords >= 20 ? docScore : null,
    weight: 0.24,
    confidence,
    status: nWords >= 20 ? "active" : "skipped",
    summary:
      nWords >= 20
        ? `MTLD ${mtld.toFixed(1)}, Yule's K ${yulesK.toFixed(1)}, sentence CV ${sCv.toFixed(2)}, ${clicheMatches.length} formulaic hits (${features.formulaicDensity.toFixed(1)}/100w), dialect ${dialect.active}.`
        : "Text too short for multi-feature stylometry.",
    metrics: {
      sentenceLengthCV: features.sentenceLengthCV,
      sentenceLengthSkewness: features.sentenceLengthSkewness,
      paragraphLengthCV: features.paragraphLengthCV,
      mtld: features.mtld,
      yulesK: features.yulesK,
      ttr: features.ttr,
      functionWordRatio: features.functionWordRatio,
      nominalizationRatio: features.nominalizationRatio,
      adverbLyRatio: features.adverbLyRatio,
      passiveVoiceDensity: features.passiveVoiceDensity,
      formulaicDensity: features.formulaicDensity,
      flatAffectDensity: features.flatAffectDensity,
      punctuationEntropy: features.punctuationEntropy,
      triadicParallelismRate: features.triadicParallelismRate,
      humanizerSynonymSwapScore: features.humanizerSynonymSwapScore,
      dialectFairnessAdjustment: dialect.fairnessAdjustment,
    },
    detail: `39+ feature profile (170+ function words, strict word-boundary discourse patterns, morphological suffixes, MTLD/Yule's K, punctuation entropy, and ${dialect.active} fairness calibration).`,
  };

  return {
    signal,
    dialect,
    features,
    sentences: sentenceResults,
    paraphraseRiskScore,
  };
}
