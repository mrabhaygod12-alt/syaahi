import type { MatchReport, SourceDocument } from "./match";
import { reviewPhrasing } from "./phrasing";
import { normalise, sentences, tokens, wordOffsets } from "./text";
import type { ParaphraseMatchItem, SemanticMatchSummary } from "./types";

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "then", "else", "when", "while",
  "where", "of", "in", "on", "at", "by", "for", "with", "from", "to", "into",
  "onto", "upon", "about", "as", "is", "are", "was", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "can", "could", "will",
  "would", "shall", "should", "may", "might", "must", "that", "this", "these",
  "those", "it", "its", "they", "them", "their", "we", "our", "you", "your",
  "he", "she", "his", "her", "i", "me", "my", "not", "no", "so", "than", "too",
  "very", "just", "only", "also", "more", "most", "some", "any", "all", "each",
  "such", "both", "there", "here",
]);

const SYNONYM_MAP = new Map<string, string>([
  // ML / academic core concepts for paraphrase matching
  ["requir", "~need"], ["require", "~need"], ["need", "~need"], ["necessitat", "~need"],
  ["substanti", "~large"], ["larg", "~large"], ["massiv", "~large"], ["larger", "~large"],
  ["much", "~large"], ["many", "~large"], ["lot", "~large"], ["lots", "~large"],
  ["consider", "~large"], ["signific", "~large"], ["vast", "~large"],
  ["amount", "~amount"], ["quantit", "~amount"], ["volum", "~amount"], ["lot", "~large"],
  ["collect", "~corpus"], ["corpus", "~corpus"], ["dataset", "~corpus"],
  ["label", "~label"], ["annotat", "~label"], ["tag", "~label"],
  ["unlabel", "~unlabel"], ["unannotat", "~unlabel"], ["untag", "~unlabel"],
  ["data", "~data"], ["exampl", "~data"], ["sampl", "~data"], ["instanc", "~data"],
  ["general", "~general"], ["generalis", "~general"], ["generaliz", "~general"],
  ["well", "~effective"], ["effect", "~effective"], ["accur", "~effective"],
  ["reliabl", "~effective"], ["proper", "~effective"],
  ["bias", "~bias"], ["skew", "~bias"], ["distort", "~bias"], ["slant", "~bias"],
  ["reproduc", "~reproduce"], ["inherit", "~reproduce"], ["replicat", "~reproduce"],
  ["mirror", "~reproduce"], ["propagat", "~reproduce"],
  ["small", "~small"], ["limit", "~small"], ["few", "~small"], ["minimal", "~small"],
  ["explor", "~explore"], ["investigat", "~explore"], ["examin", "~explore"],
  ["tri", "~explore"], ["test", "~explore"], ["studi", "~research"],
  ["approach", "~method"], ["method", "~method"], ["strateg", "~method"],
  ["techniqu", "~method"], ["framework", "~method"],
  ["combin", "~combine"], ["combine", "~combine"], ["mix", "~combine"], ["merg", "~combine"],
  ["integrat", "~combine"], ["blend", "~combine"],
  ["evaluat", "~evaluate"], ["assess", "~evaluate"], ["measur", "~evaluate"],
  ["validat", "~evaluate"], ["review", "~evaluate"],
  ["repres", "~represent"], ["balanc", "~represent"], ["typic", "~represent"],
  ["improv", "~improve"], ["enhanc", "~improve"], ["boost", "~improve"],
  ["increas", "~improve"], ["gain", "~improve"],
  ["reduc", "~reduce"], ["decreas", "~reduce"], ["lower", "~reduce"],
  ["minimiz", "~reduce"], ["cut", "~reduce"],
  ["demonstrat", "~show"], ["show", "~show"], ["indicat", "~show"],
  ["reveal", "~show"], ["suggest", "~show"], ["find", "~show"],
  ["result", "~result"], ["outcom", "~result"], ["conclus", "~result"],
  ["practic", "~practical"], ["usabl", "~practical"], ["applic", "~practical"],
  ["research", "~research"], ["analys", "~research"], ["experim", "~research"],
  ["model", "~model"], ["system", "~model"], ["algorithm", "~model"],
  ["network", "~model"],
  ["train", "~train"], ["learn", "~train"], ["fit", "~train"],
  ["infer", "~infer"], ["predict", "~infer"], ["deploy", "~infer"],
  ["peopl", "~researcher"], ["researcher", "~researcher"], ["author", "~researcher"],
  ["scientist", "~researcher"], ["text", "~corpus"], ["semi", "~partial"],
  ["supervis", "~supervise"],
  ["support", "~support"], ["back", "~support"], ["substantiat", "~support"],
  ["care", "~careful"], ["thorough", "~careful"], ["rigor", "~careful"],
]);

/** Lightweight deterministic English normalizer + stemmer for paraphrase comparison. */
function stemWord(raw: string): string {
  let w = raw
    .toLowerCase()
    .replace(/ise$/i, "ize")
    .replace(/ising$/i, "izing")
    .replace(/ised$/i, "ized")
    .replace(/our$/i, "or")
    .replace(/ll(?=(?:ed|ing)$)/i, "l");

  if (w.length > 5) {
    w = w
      .replace(/(?:ational|tional|ation|ment|ness|ities|ity|ance|ence|able|ible|ful|less|ous|ive|ing|ies|ied|ed|ly|es|s)$/i, "");
  } else if (w.length > 3) {
    w = w.replace(/(?:ing|ed|es|s)$/i, "");
  }
  if (w.length > 4 && w.endsWith("e")) {
    w = w.slice(0, -1);
  }
  return w;
}

function toConcept(raw: string): string {
  const s = stemWord(raw);
  if (SYNONYM_MAP.has(s)) return SYNONYM_MAP.get(s)!;
  if (SYNONYM_MAP.has(raw)) return SYNONYM_MAP.get(raw)!;
  // Prefix probe for stems >= 5 chars (e.g. "labelled" -> "label", "generalise" -> "general").
  for (const [prefix, group] of SYNONYM_MAP) {
    if (prefix.length >= 5 && s.startsWith(prefix)) return group;
  }
  return s;
}

function buildNgrams(words: string[], size: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i += 1) {
    out.add(words.slice(i, i + size).join(" "));
  }
  return out;
}

function buildSkipBigrams(words: string[], maxGap = 4): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < words.length; i += 1) {
    const limit = Math.min(words.length, i + 1 + maxGap);
    for (let j = i + 1; j < limit; j += 1) {
      out.add(`${words[i]}->${words[j]}`);
    }
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) shared += 1;
  }
  const union = a.size + b.size - shared;
  return union ? shared / union : 0;
}

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) shared += 1;
  }
  return (2 * shared) / (a.size + b.size);
}

interface PreparedSentence {
  start: number;
  end: number;
  text: string;
  wordsCount: number;
  surface: string[];
  stems: string[];
  concepts: string[];
  contentConcepts: string[];
  grams3: Set<string>;
  grams4: Set<string>;
  conceptGrams3: Set<string>;
  skipBigrams: Set<string>;
}

function prepareSentence(
  start: number,
  end: number,
  text: string,
  wordsCount: number,
): PreparedSentence {
  const surface = tokens(text);
  const stems = surface.map(stemWord);
  const concepts = surface.map(toConcept);
  const contentConcepts = concepts.filter(
    (c, idx) => !STOPWORDS.has(surface[idx]) && c.length >= 2,
  );
  return {
    start,
    end,
    text,
    wordsCount,
    surface,
    stems,
    concepts,
    contentConcepts,
    grams3: buildNgrams(stems, 3),
    grams4: buildNgrams(stems, 4),
    conceptGrams3: buildNgrams(contentConcepts, 3),
    skipBigrams: buildSkipBigrams(contentConcepts, 4),
  };
}

export function findSemanticMatches(
  text: string,
  sources: SourceDocument[],
  exactMatch: MatchReport,
  opts: { maxCandidates?: number } = {},
): SemanticMatchSummary {
  const maxCandidates = Math.max(1, Math.min(40, opts.maxCandidates ?? 24));

  if (!sources.length) {
    return {
      candidates: [],
      comparisons: 0,
      limited: false,
      method: "skip-bigram-idf-paraphrase-v1",
      coverage: 0,
      matchedSentences: 0,
      sourceCount: 0,
      available: false,
      message: "No comparison sources provided for paraphrase analysis.",
    };
  }

  const offsets = wordOffsets(text);
  const coveredWords = new Set<number>();
  for (const row of exactMatch.sources) {
    for (const span of row.spans) {
      for (let i = span.start; i < span.end; i += 1) coveredWords.add(i);
    }
  }

  const eligibleSub = sentences(text).filter(
    (s) => s.words >= 8 && s.words <= 90,
  );
  let limited = eligibleSub.length > 240 || sources.length > 34;

  const subSentences: PreparedSentence[] = eligibleSub
    .slice(0, 240)
    .filter((s) => {
      let lo = 0;
      let hi = offsets.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (offsets[mid] < s.start) lo = mid + 1;
        else hi = mid;
      }
      let total = 0;
      let hit = 0;
      for (let i = lo; i < offsets.length && offsets[i] < s.end; i += 1) {
        total += 1;
        if (coveredWords.has(i)) hit += 1;
      }
      return !total || hit / total <= 0.8;
    })
    .map((s) => prepareSentence(s.start, s.end, s.text, s.words));

  // Prepare source sentences and collect document-frequency statistics for IDF.
  const preparedSources: Array<{
    source: SourceDocument;
    rows: PreparedSentence[];
    conceptIndex: Map<string, number[]>;
  }> = [];

  const df = new Map<string, number>();
  let totalDocSentences = subSentences.length;
  for (const sub of subSentences) {
    for (const c of new Set(sub.contentConcepts)) {
      df.set(c, (df.get(c) || 0) + 1);
    }
  }

  for (const source of sources.slice(0, 34)) {
    if (!source.text || source.text.trim().length < 200) continue;
    const normSrc = normalise(source.text.slice(0, 60000));
    const available = sentences(normSrc).filter(
      (s) => s.words >= 8 && s.words <= 90,
    );
    if (source.text.length > 60000 || available.length > 250) limited = true;

    const rows = available
      .slice(0, 250)
      .map((s) => prepareSentence(s.start, s.end, s.text, s.words));

    const conceptIndex = new Map<string, number[]>();
    rows.forEach((row, idx) => {
      const uniq = new Set(row.contentConcepts);
      totalDocSentences += 1;
      for (const c of uniq) {
        df.set(c, (df.get(c) || 0) + 1);
        const list = conceptIndex.get(c) || [];
        if (list.length < 20) {
          list.push(idx);
          conceptIndex.set(c, list);
        } else {
          limited = true;
        }
      }
    });

    preparedSources.push({ source, rows, conceptIndex });
  }

  const idfWeight = (concept: string) =>
    Math.log(1 + (totalDocSentences + 1) / ((df.get(concept) || 1) + 0.5));

  function weightedIdfCosine(a: string[], b: string[]): {
    cosine: number;
    sharedConcepts: number;
  } {
    if (!a.length || !b.length) return { cosine: 0, sharedConcepts: 0 };
    const vecA = new Map<string, number>();
    const vecB = new Map<string, number>();
    for (const c of a) vecA.set(c, (vecA.get(c) || 0) + idfWeight(c));
    for (const c of b) vecB.set(c, (vecB.get(c) || 0) + idfWeight(c));

    let dot = 0;
    let normA = 0;
    let normB = 0;
    let sharedConcepts = 0;
    for (const [k, w] of vecA) {
      normA += w * w;
      const wb = vecB.get(k);
      if (wb) {
        dot += w * wb;
        sharedConcepts += 1;
      }
    }
    for (const w of vecB.values()) normB += w * w;
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return {
      cosine: denom ? dot / denom : 0,
      sharedConcepts,
    };
  }

  const candidates: ParaphraseMatchItem[] = [];
  const seenStarts = new Set<number>();
  let comparisons = 0;
  let stopped = false;

  for (const sub of subSentences) {
    if (stopped) break;
    let bestForSentence: ParaphraseMatchItem | null = null;
    let bestScore = 0;

    for (const { source, rows, conceptIndex } of preparedSources) {
      if (stopped) break;
      // Rank source sentence indices by shared concept hits to bound comparisons.
      const hitCounts = new Map<number, number>();
      for (const c of new Set(sub.contentConcepts)) {
        const postings = conceptIndex.get(c);
        if (!postings) continue;
        for (const rowIdx of postings) {
          hitCounts.set(rowIdx, (hitCounts.get(rowIdx) || 0) + 1);
        }
      }

      const candidateIndices = [...hitCounts.entries()]
        .filter(([, count]) => count >= 3)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 24)
        .map(([idx]) => idx);

      for (const idx of candidateIndices) {
        if (comparisons >= 4000) {
          limited = true;
          stopped = true;
          break;
        }
        comparisons += 1;
        const row = rows[idx];

        // Length ratio guard to avoid matching unrelated short/long fragments.
        const lenRatio = row.surface.length / Math.max(1, sub.surface.length);
        if (lenRatio < 0.45 || lenRatio > 2.2) continue;

        // Skip verbatim copies (handled by exact shingling).
        if (sub.surface.join(" ") === row.surface.join(" ")) continue;

        const j3 = jaccard(sub.grams3, row.grams3);
        const j4 = jaccard(sub.grams4, row.grams4);
        const cj3 = jaccard(sub.conceptGrams3, row.conceptGrams3);
        const lexicalOverlap = Math.max(j3, j4);
        const skipScore = dice(sub.skipBigrams, row.skipBigrams);
        const { cosine: idfSim, sharedConcepts } = weightedIdfCosine(
          sub.contentConcepts,
          row.contentConcepts,
        );

        if (sharedConcepts < 4 && !(sharedConcepts >= 3 && skipScore >= 0.28)) {
          continue;
        }

        const lexicalBlend =
          0.3 * lexicalOverlap + 0.34 * skipScore + 0.36 * idfSim;
        const semanticBlend =
          0.4 * skipScore + 0.52 * idfSim + 0.08 * cj3;
        const combined = Math.min(1, Math.max(lexicalBlend, semanticBlend));

        // Require clear semantic+structural alignment so unrelated shared-topic sentences stay 0.
        if (combined < 0.4 || idfSim < 0.36) continue;
        if (lexicalOverlap < 0.15 && skipScore < 0.16 && idfSim < 0.48) continue;

        if (combined > bestScore) {
          bestScore = combined;
          const kind: ParaphraseMatchItem["kind"] =
            lexicalOverlap >= 0.4
              ? "patchwriting"
              : skipScore >= 0.34
                ? "mosaic"
                : idfSim >= 0.62
                  ? "semantic"
                  : "paraphrase";

          const reason =
            kind === "patchwriting"
              ? `Close phrasing match with localized edits (${Math.round(combined * 100)}% combined similarity, ${sharedConcepts} shared concepts).`
              : kind === "mosaic"
                ? `Reordered clause / mosaic overlap preserving skip-bigram structure (${Math.round(skipScore * 100)}% skip-bigram, ${Math.round(idfSim * 100)}% IDF concept match).`
                : `Paraphrased concept alignment (${sharedConcepts} weighted concepts, ${Math.round(idfSim * 100)}% IDF similarity) with altered surface wording.`;

          bestForSentence = {
            id: `para-${candidates.length + 1}`,
            start: sub.start,
            end: sub.end,
            text: sub.text,
            source: {
              id: source.id,
              title: source.title,
              url: source.url,
              text: row.text.slice(0, 800),
              provider: source.provider,
              scope: source.scope,
            },
            similarity: Math.round(combined * 1000) / 1000,
            lexicalOverlap: Math.round(lexicalOverlap * 1000) / 1000,
            semanticSimilarity: Math.round(idfSim * 1000) / 1000,
            kind,
            confidence: Math.round(Math.min(0.98, combined * 1.1) * 1000) / 1000,
            reason,
            sourceStart: row.start,
            sourceEnd: row.end,
          };
        }
      }
    }

    if (bestForSentence && !seenStarts.has(bestForSentence.start)) {
      seenStarts.add(bestForSentence.start);
      candidates.push(bestForSentence);
      if (candidates.length >= maxCandidates) {
        limited = true;
        break;
      }
    }
  }

  // Merge any legacy 3-gram phrasing candidate not already captured.
  const legacy = reviewPhrasing(text, sources, exactMatch);
  comparisons += legacy.comparisons;
  if (legacy.limited) limited = true;
  for (const item of legacy.candidates) {
    if (candidates.length >= maxCandidates) {
      limited = true;
      break;
    }
    if (seenStarts.has(item.start)) continue;
    seenStarts.add(item.start);
    candidates.push({
      id: `para-${candidates.length + 1}`,
      start: item.start,
      end: item.end,
      text: item.text,
      source: {
        id: item.source.id,
        title: item.source.title,
        url: item.source.url,
        text: item.source.text.slice(0, 800),
      },
      similarity: 0.65,
      lexicalOverlap: 0.55,
      semanticSimilarity: 0.6,
      kind: "patchwriting",
      confidence: 0.72,
      reason: item.reason,
    });
  }

  candidates.sort((a, b) => a.start - b.start);
  candidates.forEach((c, i) => {
    c.id = `para-${i + 1}`;
  });

  const totalWords = Math.max(1, offsets.length);
  const paraWords = candidates.reduce(
    (sum, c) => sum + tokens(c.text).length,
    0,
  );
  const uniqueSources = new Set(candidates.map((c) => c.source.id));

  return {
    candidates,
    comparisons,
    limited,
    method: "skip-bigram-idf-paraphrase-v1",
    coverage: Math.min(1, Math.round((paraWords / totalWords) * 1000) / 1000),
    matchedSentences: candidates.length,
    sourceCount: uniqueSources.size,
    available: sources.length > 0,
    message: candidates.length
      ? `Found ${candidates.length} paraphrased or shared-phrasing passage${candidates.length === 1 ? "" : "s"} across ${uniqueSources.size} source${uniqueSources.size === 1 ? "" : "s"}.`
      : `Compared against ${sources.length} source${sources.length === 1 ? "" : "s"}; no significant paraphrased passages detected.`,
  };
}
