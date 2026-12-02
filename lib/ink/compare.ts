import type { InkReport } from "./store";
import { segment, tokens, wordOffsets } from "./text";
import type {
  CompareMetricDelta,
  CompareReportResult,
  CompareSentenceDiff,
  SentenceHeatItem,
} from "./types";

interface NormalizedSentence {
  text: string;
  norm: string;
  words: string[];
  aiScore: number | null;
  matched: boolean;
}

function makeDelta(
  label: string,
  before: number | null,
  after: number | null,
  unit: CompareMetricDelta["unit"],
): CompareMetricDelta {
  const delta =
    before !== null && after !== null
      ? Math.round((after - before) * 10) / 10
      : null;
  return { label, before, after, delta, unit };
}

function matchedWordSet(report: InkReport): Set<number> {
  const claimed = new Set<number>();
  for (const src of report.match.sources) {
    for (const span of src.spans) {
      for (let i = span.start; i < span.end; i++) claimed.add(i);
    }
  }
  return claimed;
}

function sentenceOverlapsMatch(
  startChar: number,
  endChar: number,
  offsets: number[],
  claimed: Set<number>,
): boolean {
  if (!claimed.size || !offsets.length) return false;
  let lo = 0;
  let hi = offsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < startChar) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < offsets.length && offsets[i] < endChar; i++) {
    if (claimed.has(i)) return true;
  }
  return false;
}

function extractSentences(report: InkReport): NormalizedSentence[] {
  const offsets = wordOffsets(report.text);
  const claimed = matchedWordSet(report);
  const aiSentences: SentenceHeatItem[] | undefined = report.ai?.sentences;

  if (aiSentences && aiSentences.length > 0) {
    return aiSentences.map((s) => ({
      text: s.text,
      norm: s.text.toLowerCase().replace(/\s+/g, " ").trim(),
      words: tokens(s.text),
      aiScore: s.aiProbability,
      matched:
        (s.sourceMatchIds && s.sourceMatchIds.length > 0) ||
        sentenceOverlapsMatch(s.start, s.end, offsets, claimed),
    }));
  }

  return segment(report.text).sentences.map((s) => ({
    text: s.text,
    norm: s.text.toLowerCase().replace(/\s+/g, " ").trim(),
    words: tokens(s.text),
    aiScore: null,
    matched: sentenceOverlapsMatch(s.start, s.end, offsets, claimed),
  }));
}

function tokenJaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  const union = setA.size + setB.size - shared;
  return union ? shared / union : 0;
}

function computeSentenceDiffs(
  before: NormalizedSentence[],
  after: NormalizedSentence[],
): CompareSentenceDiff[] {
  const maxLcs = 240;
  const a = before.slice(0, maxLcs);
  const b = after.slice(0, maxLcs);
  const n = a.length;
  const m = b.length;

  // Compute standard DP LCS table on normalized sentence text (240x240 max ~57k cells).
  const dp: Uint16Array[] = Array.from(
    { length: n + 1 },
    () => new Uint16Array(m + 1),
  );
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = m - 1; j >= 0; j--) {
      if (a[i].norm === b[j].norm) {
        row[j] = nextRow[j + 1] + 1;
      } else {
        row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
      }
    }
  }

  const rawOps: Array<{
    type: "same" | "remove" | "add";
    left?: NormalizedSentence;
    right?: NormalizedSentence;
  }> = [];

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i].norm === b[j].norm) {
      rawOps.push({ type: "same", left: a[i], right: b[j] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: "remove", left: a[i] });
      i++;
    } else {
      rawOps.push({ type: "add", right: b[j] });
      j++;
    }
  }
  while (i < n) rawOps.push({ type: "remove", left: a[i++] });
  while (j < m) rawOps.push({ type: "add", right: b[j++] });

  // Pair contiguous remove/add blocks with similar wording into "modified" entries.
  const diffs: CompareSentenceDiff[] = [];
  let idx = 0;
  while (idx < rawOps.length) {
    const op = rawOps[idx];
    if (op.type === "same") {
      diffs.push({
        status: "unchanged",
        beforeText: op.left!.text,
        afterText: op.right!.text,
        beforeAiScore: op.left!.aiScore,
        afterAiScore: op.right!.aiScore,
        beforeMatched: op.left!.matched,
        afterMatched: op.right!.matched,
      });
      idx++;
      continue;
    }

    const removed: NormalizedSentence[] = [];
    const added: NormalizedSentence[] = [];
    while (idx < rawOps.length && rawOps[idx].type !== "same") {
      if (rawOps[idx].type === "remove") removed.push(rawOps[idx].left!);
      else added.push(rawOps[idx].right!);
      idx++;
    }

    const usedAdded = new Set<number>();
    for (const rem of removed) {
      let bestIdx = -1;
      let bestSim = 0;
      for (let k = 0; k < added.length; k++) {
        if (usedAdded.has(k)) continue;
        const sim = tokenJaccard(rem.words, added[k].words);
        if (sim >= 0.42 && sim > bestSim) {
          bestSim = sim;
          bestIdx = k;
        }
      }
      if (bestIdx !== -1) {
        usedAdded.add(bestIdx);
        const target = added[bestIdx];
        diffs.push({
          status: "modified",
          beforeText: rem.text,
          afterText: target.text,
          beforeAiScore: rem.aiScore,
          afterAiScore: target.aiScore,
          beforeMatched: rem.matched,
          afterMatched: target.matched,
        });
      } else {
        diffs.push({
          status: "removed",
          beforeText: rem.text,
          beforeAiScore: rem.aiScore,
          beforeMatched: rem.matched,
        });
      }
    }

    for (let k = 0; k < added.length; k++) {
      if (usedAdded.has(k)) continue;
      diffs.push({
        status: "added",
        afterText: added[k].text,
        afterAiScore: added[k].aiScore,
        afterMatched: added[k].matched,
      });
    }
  }

  return diffs;
}

export function compareReports(
  left: InkReport,
  right: InkReport,
): CompareReportResult {
  const leftSim = Math.round(left.match.coverage * 1000) / 10;
  const rightSim = Math.round(right.match.coverage * 1000) / 10;
  const leftAi = left.ai ? left.ai.overallScore : null;
  const rightAi = right.ai ? right.ai.overallScore : null;
  const leftFlags = left.integrity?.flags?.length ?? 0;
  const rightFlags = right.integrity?.flags?.length ?? 0;

  const metrics: CompareReportResult["metrics"] = {
    words: makeDelta("Words", left.words, right.words, "words"),
    similarity: makeDelta("Similarity", leftSim, rightSim, "%"),
    aiScore: makeDelta("Writing-pattern signal", leftAi, rightAi, "points"),
    styleFootprint: makeDelta(
      "Style Footprint",
      left.style.footprint,
      right.style.footprint,
      "score",
    ),
    citations: makeDelta(
      "Citation Coverage",
      left.citations.score,
      right.citations.score,
      "%",
    ),
    integrityFlags: makeDelta(
      "Integrity Flags",
      leftFlags,
      rightFlags,
      "count",
    ),
  };

  const leftWords = tokens(left.text);
  const rightWords = tokens(right.text);
  const leftCounts = new Map<string, number>();
  for (const w of leftWords) leftCounts.set(w, (leftCounts.get(w) || 0) + 1);
  let sharedWords = 0;
  for (const w of rightWords) {
    const count = leftCounts.get(w) || 0;
    if (count > 0) {
      sharedWords++;
      leftCounts.set(w, count - 1);
    }
  }
  const jaccardSimilarity =
    Math.round(tokenJaccard(leftWords, rightWords) * 1000) / 1000;

  // Signal deltas across AI detector signals (or fallback to style signals).
  const signalDeltas: CompareReportResult["signalDeltas"] = [];
  if (left.ai?.signals?.length || right.ai?.signals?.length) {
    const leftMap = new Map((left.ai?.signals || []).map((s) => [s.id, s]));
    const rightMap = new Map((right.ai?.signals || []).map((s) => [s.id, s]));
    const ids = new Set([...leftMap.keys(), ...rightMap.keys()]);
    for (const id of ids) {
      const a = leftMap.get(id);
      const b = rightMap.get(id);
      const beforeScore = a?.score ?? null;
      const afterScore = b?.score ?? null;
      signalDeltas.push({
        id,
        name: b?.name || a?.name || id,
        before: beforeScore,
        after: afterScore,
        delta:
          beforeScore !== null && afterScore !== null
            ? Math.round((afterScore - beforeScore) * 10) / 10
            : null,
      });
    }
  } else {
    const leftStyle = new Map(left.style.signals.map((s) => [s.id, s]));
    const rightStyle = new Map(right.style.signals.map((s) => [s.id, s]));
    for (const id of new Set([...leftStyle.keys(), ...rightStyle.keys()])) {
      const a = leftStyle.get(id);
      const b = rightStyle.get(id);
      const beforeVal = a?.value ?? null;
      const afterVal = b?.value ?? null;
      signalDeltas.push({
        id,
        name: b?.label || a?.label || id,
        before: beforeVal,
        after: afterVal,
        delta:
          beforeVal !== null && afterVal !== null
            ? Math.round((afterVal - beforeVal) * 10) / 10
            : null,
      });
    }
  }

  const sentenceDiffs = computeSentenceDiffs(
    extractSentences(left),
    extractSentences(right),
  );

  const modifiedCount = sentenceDiffs.filter(
    (d) => d.status === "modified",
  ).length;
  const addedCount = sentenceDiffs.filter((d) => d.status === "added").length;
  const removedCount = sentenceDiffs.filter(
    (d) => d.status === "removed",
  ).length;

  const summaryParts: string[] = [];
  if (metrics.aiScore.delta !== null) {
    const sign = metrics.aiScore.delta > 0 ? "+" : "";
    summaryParts.push(
      `Writing-pattern signal shifted ${sign}${metrics.aiScore.delta} points (${leftAi}/100 -> ${rightAi}/100)`,
    );
  } else {
    const sign = (metrics.styleFootprint.delta || 0) > 0 ? "+" : "";
    summaryParts.push(
      `Style footprint shifted ${sign}${metrics.styleFootprint.delta} (${left.style.footprint} -> ${right.style.footprint})`,
    );
  }
  const simSign = (metrics.similarity.delta || 0) > 0 ? "+" : "";
  summaryParts.push(
    `Similarity ${simSign}${metrics.similarity.delta}% (${leftSim}% -> ${rightSim}%)`,
  );
  const citeSign = (metrics.citations.delta || 0) > 0 ? "+" : "";
  summaryParts.push(
    `Citations ${citeSign}${metrics.citations.delta}% (${left.citations.score}% -> ${right.citations.score}%)`,
  );
  summaryParts.push(
    `${modifiedCount} modified, ${addedCount} added, ${removedCount} removed sentences (${Math.round(jaccardSimilarity * 100)}% vocabulary overlap)`,
  );

  return {
    baseReportId: left.id,
    targetReportId: right.id,
    baseTitle: left.title,
    targetTitle: right.title,
    baseCreatedAt: left.createdAt,
    targetCreatedAt: right.createdAt,
    createdAt: new Date().toISOString(),
    metrics,
    textOverlap: {
      sharedWords,
      jaccardSimilarity,
    },
    signalDeltas,
    sentenceDiffs: sentenceDiffs.slice(0, 250),
    summary: summaryParts.join(" · "),
  };
}
