"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileSearch,
  Layers,
  Link2,
  Printer,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  AiBand,
  AiDetectionReport,
  DetectorSignal,
  DetectorSignalId,
  DetectorTier,
  DialectProfile,
  InkReport,
  ParagraphHeatItem,
  ParaphraseMatchItem,
  SemanticMatchSummary,
  SentenceHeatItem,
  ShareVerificationRecord,
  TokenHeatSpan,
} from "../../types";
import { InkDialog } from "../../InkUI";
import {
  createInkShare,
  deleteInkReport,
  exportInkPdf,
  revokeInkShare,
} from "../../client";
import {
  filterMatches,
  DEFAULT_MATCH_FILTERS,
  type MatchFilters,
} from "@/lib/ink/filters";
import {
  reportFindings,
  matchGroups,
  GROUP_LABELS,
  SOURCE_COLORS,
} from "@/lib/ink/report-model";
import { segment } from "@/lib/ink/text";

type Tab = "proof" | "signals" | "sources" | "citations" | "coverage";
type LayerMode = "all" | "ai" | "sources" | "citations" | "integrity";

const TABS: Array<[Tab, string]> = [
  ["proof", "Document & Heatmap"],
  ["signals", "Writing-pattern signals"],
  ["sources", "Sources & Paraphrases"],
  ["citations", "References & DOIs"],
  ["coverage", "Integrity & Dossier"],
];

const LAYERS: Array<[LayerMode, string]> = [
  ["all", "All Layers"],
  ["ai", "Pattern Heatmap"],
  ["sources", "Sources & Paraphrase"],
  ["citations", "Citations & Claims"],
  ["integrity", "Integrity Flags"],
];

const CANONICAL_SIGNALS: Array<{
  id: DetectorSignalId;
  name: string;
  category: DetectorSignal["category"];
}> = [
  {
    id: "perplexity-burstiness",
    name: "Compression, Surprisal & Sentence Variation",
    category: "statistical",
  },
  {
    id: "cross-perplexity-binoculars",
    name: "External Cross-Model Detector",
    category: "neural",
  },
  {
    id: "probability-curvature",
    name: "External Curvature Detector",
    category: "curvature",
  },
  {
    id: "neural-classifier",
    name: "Fine-tuned Neural Classifier",
    category: "neural",
  },
  {
    id: "stylometry",
    name: "Computational Stylometry",
    category: "stylometry",
  },
  {
    id: "llm-forensic",
    name: "Optional AI writing-pattern critique",
    category: "forensic",
  },
  {
    id: "adversarial-integrity",
    name: "Adversarial Integrity",
    category: "integrity",
  },
];

const DIALECT_LABELS: Record<DialectProfile, string> = {
  auto: "Auto-detected",
  academic: "Academic",
  general: "General Prose",
  esl: "Non-native / ESL",
  hinglish: "Hindi / Hinglish",
  technical: "Technical",
};

const TIER_LABELS: Record<DetectorTier, string> = {
  "ensemble-neural-heuristic": "External neural + local heuristic signals",
  "ensemble-neural-calibrated": "Legacy neural + local signals",
  "ensemble-statistical-llm": "Statistical + AI Critique",
  "statistical-stylometry": "Local Statistical & Stylometry",
};

const BAND_LABELS: Record<AiBand, string> = {
  "human-likely": "Lower pattern signal (0–35)",
  uncertain: "Mixed / inconclusive (35–65)",
  "ai-likely": "Higher pattern signal (65–100)",
  insufficient: "Insufficient sample",
};

const BAND_COLORS: Record<AiBand, string> = {
  "human-likely": "#245447",
  uncertain: "#9a6418",
  "ai-likely": "#b6493d",
  insufficient: "#5d665f",
};

const href = (url?: string) =>
  url && /^https?:\/\//i.test(url) ? url : undefined;

const stamp = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

function formatMetricName(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/^./, (c) => c.toUpperCase());
}

function formatMetricValue(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (Math.abs(v) >= 100 || Number.isInteger(v)) return v.toLocaleString();
  return v.toFixed(3).replace(/\.?0+$/, "");
}

function AiGaugeRing({
  score,
  band,
}: {
  score: number | null;
  band: AiBand | "legacy";
}) {
  const r = 60;
  const circ = 2 * Math.PI * r;
  const pct =
    score === null ? 0 : Math.max(0, Math.min(100, Math.round(score)));
  const fillOffset = circ * (1 - pct / 100);

  const bandAttr: AiBand = band === "legacy" ? "insufficient" : band;

  return (
    <div
      className="ink-gauge-ring"
      data-band={bandAttr}
      role="img"
      aria-label={
        score === null
          ? "No current writing-pattern score is available"
          : `AI writing-pattern score ${pct} out of 100; this is not a probability or a percentage of AI-written text. ${BAND_LABELS[bandAttr]}`
      }
    >
      <svg viewBox="0 0 156 156" aria-hidden="true">
        <circle className="ink-gauge-ring-track" cx="78" cy="78" r={r} />
        {score !== null && (
          <circle
            className="ink-gauge-ring-fill"
            cx="78"
            cy="78"
            r={r}
            strokeDasharray={circ.toFixed(2)}
            strokeDashoffset={fillOffset.toFixed(2)}
          />
        )}
      </svg>
      <div className="ink-gauge-center">
        <strong>{score === null ? "—" : `${pct}/100`}</strong>
        <span>PATTERN SIGNAL</span>
      </div>
    </div>
  );
}

interface NormalizedTokenSpan extends TokenHeatSpan {
  docStart: number;
  docEnd: number;
}

function resolveSentenceTokens(
  sentence: SentenceHeatItem,
  docText: string,
): NormalizedTokenSpan[] {
  const out: NormalizedTokenSpan[] = [];
  for (const tok of sentence.tokenSpans || []) {
    if (tok.end <= tok.start) continue;
    let docStart = tok.start;
    let docEnd = tok.end;
    const isDocRange =
      tok.start >= sentence.start &&
      tok.end <= sentence.end &&
      (!tok.text ||
        docText.slice(tok.start, tok.end).toLowerCase() ===
          tok.text.toLowerCase());
    if (!isDocRange && tok.start >= 0 && tok.end <= sentence.text.length) {
      docStart = sentence.start + tok.start;
      docEnd = sentence.start + tok.end;
    }
    docStart = Math.max(sentence.start, docStart);
    docEnd = Math.min(sentence.end, docEnd);
    if (docEnd > docStart) {
      out.push({ ...tok, docStart, docEnd });
    }
  }
  return out.sort((a, b) => a.docStart - b.docStart);
}

function findIntegritySpans(
  text: string,
  baseOffset: number,
): Array<{ start: number; end: number; label: string }> {
  const out: Array<{ start: number; end: number; label: string }> = [];
  const invisibleRe = /[\u200b\u2060\ufeff\u00ad\u202a-\u202e\u2066-\u2069]+/g;
  let m: RegExpExecArray | null;
  while ((m = invisibleRe.exec(text))) {
    out.push({
      start: baseOffset + m.index,
      end: baseOffset + m.index + m[0].length,
      label: "Hidden Unicode control or zero-width character",
    });
  }
  const mixedRe =
    /\b(?=\S*[A-Za-z])(?=\S*[\u0370-\u052f\u{1D400}-\u{1D7FF}])\S+\b/gu;
  while ((m = mixedRe.exec(text))) {
    out.push({
      start: baseOffset + m.index,
      end: baseOffset + m.index + m[0].length,
      label: "Mixed-script homoglyph word",
    });
  }
  return out;
}

interface CompareModalData {
  title: string;
  leftHeading: string;
  leftText: string;
  rightHeading: string;
  rightText: string;
  metaLine?: string;
  url?: string;
}

export default function InkReportView({ report }: { report: InkReport }) {
  const router = useRouter();
  const [filters, setFilters] = useState<MatchFilters>(DEFAULT_MATCH_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("proof");
  const [layer, setLayer] = useState<LayerMode>("all");
  const [aiThreshold, setAiThreshold] = useState<number>(0);

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    null,
  );
  const [selectedSentenceId, setSelectedSentenceId] = useState<string | null>(
    null,
  );
  const [hoveredSentenceId, setHoveredSentenceId] = useState<string | null>(
    null,
  );

  const [compareData, setCompareData] = useState<CompareModalData | null>(null);
  const [syncScroll, setSyncScroll] = useState(true);
  const leftCompareRef = useRef<HTMLDivElement>(null);
  const rightCompareRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);

  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Share & Verify modal state
  const [shareOpen, setShareOpen] = useState(false);
  const [shareToken, setShareToken] = useState(report.shareToken || "");
  const [shareRecord, setShareRecord] =
    useState<ShareVerificationRecord | null>(null);
  const [includeExcerpt, setIncludeExcerpt] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [copiedShare, setCopiedShare] = useState(false);

  const semanticSummary: SemanticMatchSummary | undefined = useMemo(() => {
    const legacyField = (
      report as InkReport & { semanticMatch?: SemanticMatchSummary }
    ).semanticMatch;
    return report.phrasing ?? legacyField;
  }, [report]);

  const filtered = useMemo(
    () => filterMatches(report.text, report.match, filters),
    [report.text, report.match, filters],
  );
  const findings = useMemo(
    () => reportFindings(report.text, filtered.match),
    [report.text, filtered.match],
  );
  const groups = useMemo(
    () => matchGroups(report.text, filtered.match),
    [report.text, filtered.match],
  );

  const paraphrases = useMemo(() => {
    const list = semanticSummary?.candidates || [];
    return list
      .filter((c) => !filters.excludedSources.includes(c.source.id))
      .map((c, idx) => ({
        ...c,
        id: c.id || `para-${idx + 1}`,
        paraphraseNumber: idx + 1,
      }));
  }, [semanticSummary, filters.excludedSources]);

  const ai: AiDetectionReport | undefined = report.ai;

  const { sentences, paragraphs } = useMemo(() => {
    if (ai?.sentences?.length && ai?.paragraphs?.length) {
      return { sentences: ai.sentences, paragraphs: ai.paragraphs };
    }
    const seg = segment(report.text);
    const fallbackSentences: SentenceHeatItem[] = seg.sentences.map(
      (s, idx) => ({
        id: `legacy-s-${idx + 1}`,
        index: idx,
        paragraphIndex: s.paragraph,
        start: s.start,
        end: s.end,
        text: s.text,
        words: s.words,
        aiProbability: 0,
        band: "insufficient",
        perplexityProxy: 0,
        burstinessDelta: 0,
        curvatureProxy: 0,
        stylometryScore: 0,
        signals: [],
        reasons: ["Legacy snapshot — AI signals were not recorded."],
        sourceMatchIds: [],
        paraphraseMatchIds: [],
        tokenSpans: [],
      }),
    );
    const fallbackParagraphs: ParagraphHeatItem[] = seg.paragraphs.map((p) => ({
      id: `legacy-p-${p.index + 1}`,
      index: p.index,
      start: p.start,
      end: p.end,
      words: p.text.split(/\s+/).filter(Boolean).length,
      aiProbability: 0,
      band: "insufficient",
      confidence: 0,
      summary: "Legacy snapshot",
      dominantSignals: [],
    }));
    return {
      sentences: fallbackSentences,
      paragraphs: fallbackParagraphs,
    };
  }, [ai, report.text]);

  const activeSentence = useMemo(() => {
    if (selectedSentenceId) {
      const hit = sentences.find((s) => s.id === selectedSentenceId);
      if (hit) return hit;
    }
    if (ai && sentences.length) {
      const highest = [...sentences].sort(
        (a, b) => b.aiProbability - a.aiProbability,
      )[0];
      if (highest && highest.aiProbability >= 35) return highest;
    }
    if (findings.length) {
      const f0 = findings[0];
      const hit = sentences.find((s) => s.end > f0.start && s.start < f0.end);
      if (hit) return hit;
    }
    return sentences[0] || null;
  }, [selectedSentenceId, sentences, ai, findings]);

  const activeFinding =
    findings.find((f) => f.id === selectedFindingId) ||
    (activeSentence
      ? findings.find(
          (f) =>
            f.end > activeSentence.start && f.start < activeSentence.end,
        )
      : undefined) ||
    findings[0];

  const sentenceFindings = useMemo(() => {
    if (!activeSentence) return [];
    return findings.filter(
      (f) =>
        (f.end > activeSentence.start && f.start < activeSentence.end) ||
        activeSentence.sourceMatchIds.includes(f.sourceId) ||
        activeSentence.sourceMatchIds.includes(f.id),
    );
  }, [activeSentence, findings]);

  const sentenceParaphrases = useMemo(() => {
    if (!activeSentence) return [];
    return paraphrases.filter(
      (p) =>
        (p.end > activeSentence.start && p.start < activeSentence.end) ||
        activeSentence.paraphraseMatchIds.includes(p.id) ||
        activeSentence.paraphraseMatchIds.includes(p.source.id),
    );
  }, [activeSentence, paraphrases]);

  const sentenceUncited = useMemo(() => {
    if (!activeSentence) return [];
    return report.citations.uncited.filter(
      (u) => u.end > activeSentence.start && u.start < activeSentence.end,
    );
  }, [activeSentence, report.citations.uncited]);

  const sentenceIntegrity = useMemo(() => {
    if (!activeSentence) return [];
    return findIntegritySpans(activeSentence.text, activeSentence.start);
  }, [activeSentence]);

  const sentenceResolvedTokens = useMemo(() => {
    if (!activeSentence) return [];
    return resolveSentenceTokens(activeSentence, report.text);
  }, [activeSentence, report.text]);

  const scrollToSentence = useCallback((sentenceId: string) => {
    setSelectedSentenceId(sentenceId);
    setTab("proof");
    requestAnimationFrame(() => {
      document.getElementById(`sent-${sentenceId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, []);

  const jumpToOffset = useCallback(
    (offsetStart: number, offsetEnd?: number) => {
      const hit =
        sentences.find(
          (s) =>
            s.end > offsetStart &&
            s.start < (offsetEnd ?? offsetStart + 1),
        ) || sentences[0];
      if (hit) scrollToSentence(hit.id);
    },
    [sentences, scrollToSentence],
  );

  const handleSyncScroll = useCallback(
    (source: "left" | "right") => {
      if (!syncScroll || syncingRef.current) return;
      const from =
        source === "left" ? leftCompareRef.current : rightCompareRef.current;
      const to =
        source === "left" ? rightCompareRef.current : leftCompareRef.current;
      if (!from || !to) return;
      const maxFrom = Math.max(1, from.scrollHeight - from.clientHeight);
      const ratio = from.scrollTop / maxFrom;
      const maxTo = Math.max(0, to.scrollHeight - to.clientHeight);
      syncingRef.current = true;
      to.scrollTop = ratio * maxTo;
      requestAnimationFrame(() => {
        syncingRef.current = false;
      });
    },
    [syncScroll],
  );

  const openCompareFinding = useCallback(
    (
      findingItem: (typeof findings)[number],
      sourceTitle?: string,
      sourceUrl?: string,
    ) => {
      setCompareData({
        title: `Exact Match [S${findingItem.sourceNumber}]`,
        leftHeading: "Your passage",
        leftText: findingItem.text,
        rightHeading: `Source ${findingItem.sourceNumber}: ${sourceTitle || "Matched source"}`,
        rightText: findingItem.sourceText,
        metaLine: `${findingItem.words} matching words · ${GROUP_LABELS[findingItem.group]}`,
        url: href(sourceUrl),
      });
    },
    [],
  );

  const openCompareParaphrase = useCallback(
    (item: ParaphraseMatchItem & { paraphraseNumber: number }) => {
      const simPct =
        item.similarity !== undefined
          ? `${Math.round(item.similarity * 100)}% combined similarity`
          : undefined;
      setCompareData({
        title: `Paraphrase Review [P${item.paraphraseNumber}]`,
        leftHeading: "Your passage",
        leftText: item.text,
        rightHeading: `Source: ${item.source.title}`,
        rightText: item.source.text,
        metaLine: [
          item.kind ? item.kind.toUpperCase() : "PARAPHRASE",
          simPct,
          item.reason,
        ]
          .filter(Boolean)
          .join(" · "),
        url: href(item.source.url),
      });
    },
    [],
  );

  const renderSentenceInline = useCallback(
    (s: SentenceHeatItem): ReactNode => {
      const showSources = layer === "all" || layer === "sources";
      const showCitations = layer === "all" || layer === "citations";
      const showIntegrity = layer === "all" || layer === "integrity";
      const showTokens =
        (layer === "all" || layer === "ai") &&
        (hoveredSentenceId === s.id || activeSentence?.id === s.id);

      const sFindings = showSources
        ? findings.filter((f) => f.end > s.start && f.start < s.end)
        : [];
      const sParas = showSources
        ? paraphrases.filter((p) => p.end > s.start && p.start < s.end)
        : [];
      const sUncited = showCitations
        ? report.citations.uncited.filter(
            (u) => u.end > s.start && u.start < s.end,
          )
        : [];
      const sIntegrity = showIntegrity
        ? findIntegritySpans(s.text, s.start)
        : [];
      const sTokens = showTokens ? resolveSentenceTokens(s, report.text) : [];

      if (
        !sFindings.length &&
        !sParas.length &&
        !sUncited.length &&
        !sIntegrity.length &&
        !sTokens.length
      ) {
        return report.text.slice(s.start, s.end);
      }

      const breaks = new Set<number>([s.start, s.end]);
      const addBreak = (a: number, b: number) => {
        const ca = Math.max(s.start, a);
        const cb = Math.min(s.end, b);
        if (cb > ca) {
          breaks.add(ca);
          breaks.add(cb);
        }
      };
      sFindings.forEach((f) => addBreak(f.start, f.end));
      sParas.forEach((p) => addBreak(p.start, p.end));
      sUncited.forEach((u) => addBreak(u.start, u.end));
      sIntegrity.forEach((ig) => addBreak(ig.start, ig.end));
      sTokens.forEach((t) => addBreak(t.docStart, t.docEnd));

      const pts = [...breaks].sort((a, b) => a - b);
      const out: ReactNode[] = [];
      const shownFindingBadges = new Set<string>();
      const shownParaBadges = new Set<string>();

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mid = (a + b) / 2;
        const slice = report.text.slice(a, b);

        const findingHit = sFindings.find((f) => f.start <= mid && f.end >= mid);
        const paraHit = sParas.find((p) => p.start <= mid && p.end >= mid);
        const integrityHit = sIntegrity.find(
          (ig) => ig.start <= mid && ig.end >= mid,
        );
        const uncitedHit = sUncited.find((u) => u.start <= mid && u.end >= mid);
        const tokenHit = sTokens.find(
          (t) => t.docStart <= mid && t.docEnd >= mid,
        );

        let content: ReactNode = slice;
        if (tokenHit) {
          content = (
            <span
              className="ink-tok"
              data-dir={tokenHit.weight >= 0 ? "ai" : "human"}
              title={`${tokenHit.reason} (${tokenHit.weight >= 0 ? "+" : ""}${tokenHit.weight.toFixed(2)})`}
            >
              {slice}
            </span>
          );
        }

        if (findingHit) {
          const showBadge = !shownFindingBadges.has(findingHit.id);
          shownFindingBadges.add(findingHit.id);
          out.push(
            <mark
              key={`f-${a}-${b}`}
              id={showBadge ? `finding-${findingHit.id}` : undefined}
              data-kind="plag"
              data-active={activeFinding?.id === findingHit.id}
              style={{ borderBottomColor: findingHit.color }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedSentenceId(s.id);
                setSelectedFindingId(findingHit.id);
              }}
              title={`Exact source match [S${findingHit.sourceNumber}]: ${findingHit.words} words`}
            >
              {showBadge && (
                <sup style={{ background: findingHit.color }}>
                  S{findingHit.sourceNumber}
                </sup>
              )}
              {content}
            </mark>,
          );
        } else if (paraHit) {
          const showBadge = !shownParaBadges.has(paraHit.id);
          shownParaBadges.add(paraHit.id);
          out.push(
            <mark
              key={`p-${a}-${b}`}
              data-kind="paraphrase"
              style={{
                background: "rgba(181, 118, 20, 0.18)",
                borderBottomColor: "#9a6418",
              }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedSentenceId(s.id);
              }}
              title={`Paraphrase candidate [P${paraHit.paraphraseNumber}]: ${paraHit.reason}`}
            >
              {showBadge && (
                <sup style={{ background: "#9a6418" }}>
                  P{paraHit.paraphraseNumber}
                </sup>
              )}
              {content}
            </mark>,
          );
        } else if (integrityHit) {
          out.push(
            <mark
              key={`ig-${a}-${b}`}
              data-kind="integrity"
              style={{
                background: "rgba(178, 59, 49, 0.18)",
                borderBottomColor: "#b23b31",
              }}
              title={integrityHit.label}
            >
              {content || "⌷"}
            </mark>,
          );
        } else if (uncitedHit) {
          out.push(
            <mark
              key={`c-${a}-${b}`}
              data-kind="claim"
              style={{
                background: "rgba(41, 89, 110, 0.14)",
                borderBottomColor: "#29596e",
              }}
              title={`Uncited claim: ${uncitedHit.reason}`}
            >
              {content}
            </mark>,
          );
        } else {
          out.push(<span key={`t-${a}-${b}`}>{content}</span>);
        }
      }

      return out;
    },
    [
      layer,
      hoveredSentenceId,
      activeSentence?.id,
      findings,
      paraphrases,
      report.citations.uncited,
      report.text,
      activeFinding?.id,
    ],
  );

  const renderedParagraphs = useMemo(() => {
    const showAiHeat = layer === "all" || layer === "ai";
    return paragraphs.map((p) => {
      const pSentences = sentences.filter(
        (s) =>
          s.paragraphIndex === p.index ||
          (s.start >= p.start && s.end <= p.end),
      );
      let cursor = p.start;
      const nodes: ReactNode[] = [];
      for (const s of pSentences) {
        if (s.start > cursor) {
          nodes.push(report.text.slice(cursor, s.start));
        }
        const dimmed =
          showAiHeat && ai && aiThreshold > 0 && s.aiProbability < aiThreshold;
        const bandAttr = showAiHeat && ai ? s.band : "insufficient";
        nodes.push(
          <span
            key={s.id}
            id={`sent-${s.id}`}
            role="button"
            tabIndex={0}
            className="ink-sent"
            data-band={bandAttr}
            data-selected={activeSentence?.id === s.id ? "true" : "false"}
            style={dimmed ? { opacity: 0.42 } : undefined}
            aria-label={`Sentence ${s.index + 1}${ai ? `, ${Math.round(s.aiProbability)} out of 100 writing-pattern signal` : ""}`}
            onMouseEnter={() => setHoveredSentenceId(s.id)}
            onMouseLeave={() =>
              setHoveredSentenceId((prev) => (prev === s.id ? null : prev))
            }
            onClick={() => {
              setSelectedSentenceId(s.id);
              const firstFinding = findings.find(
                (f) => f.end > s.start && f.start < s.end,
              );
              if (firstFinding) setSelectedFindingId(firstFinding.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setSelectedSentenceId(s.id);
              }
            }}
          >
            {renderSentenceInline(s)}
          </span>,
        );
        cursor = Math.max(cursor, s.end);
      }
      if (cursor < p.end) {
        nodes.push(report.text.slice(cursor, p.end));
      }
      return { paragraph: p, nodes };
    });
  }, [
    paragraphs,
    sentences,
    report.text,
    layer,
    ai,
    aiThreshold,
    activeSentence?.id,
    findings,
    renderSentenceInline,
  ]);

  const displaySignals = useMemo(() => {
    const existing = ai?.signals || [];
    const byId = new Map(existing.map((s) => [s.id, s]));
    const rows: DetectorSignal[] = CANONICAL_SIGNALS.map((c) => {
      const hit = byId.get(c.id);
      if (hit) return hit;
      return {
        id: c.id,
        name: c.name,
        category: c.category,
        available: false,
        score: null,
        weight: 0,
        confidence: 0,
        status: "unavailable",
        summary: "Signal unavailable or not enabled on this run.",
        metrics: {},
      };
    });
    for (const s of existing) {
      if (!CANONICAL_SIGNALS.some((c) => c.id === s.id)) rows.push(s);
    }
    return rows;
  }, [ai]);

  async function downloadPdf() {
    setExporting(true);
    setError("");
    try {
      const blob = await exportInkPdf(report.id, filters);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "ai-ink-integrity-report.pdf";
      a.hidden = true;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "PDF export failed.");
    } finally {
      setExporting(false);
    }
  }

  function downloadJson() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            ...report,
            owner: undefined,
            view: {
              filters,
              excludedWords: filtered.excludedWords,
              match: filtered.match,
            },
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ai-ink-report.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function createShare() {
    setShareBusy(true);
    setShareError("");
    try {
      const rec = await createInkShare(report.id, includeExcerpt);
      if (!rec.shareToken) {
        throw Error("Server did not return a verification token.");
      }
      setShareRecord(rec);
      setShareToken(rec.shareToken);
    } catch (e) {
      setShareError(
        e instanceof Error ? e.message : "Could not create share link.",
      );
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShare() {
    setShareBusy(true);
    setShareError("");
    try {
      await revokeInkShare(report.id);
      setShareToken("");
      setShareRecord(null);
      setCopiedShare(false);
    } catch (e) {
      setShareError(
        e instanceof Error ? e.message : "Could not revoke verification link.",
      );
    } finally {
      setShareBusy(false);
    }
  }

  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const verifyPath = shareToken ? `/ink/verify/${shareToken}` : "";
  const verifyUrl = verifyPath ? `${origin}${verifyPath}` : "";

  async function copyShareUrl() {
    if (!verifyUrl) return;
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2500);
    } catch {
      setShareError("Copy failed — select and copy the URL manually.");
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await deleteInkReport(report.id);
      router.push("/ink/reports");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete report.");
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const evidence = report.evidence || [];
  const similarityScore = report.comparedSources
    ? `${Math.round(filtered.match.coverage * 100)}%`
    : "—";
  const attackAudit = ai?.attackAudit;
  const integrityFlagCount =
    attackAudit?.flags.length ?? report.integrity?.flags.length ?? 0;
  const attackRiskScore = attackAudit?.riskScore ?? 0;

  return (
    <div className="ink-page ink-page--wide ink-review">
      <div className="ink-review-actions">
        <Link className="ink-btn ink-btn--ghost" href="/ink/reports">
          <ArrowLeft size={15} /> My reports
        </Link>
        <div className="ink-chip-row">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => setFiltersOpen(true)}
          >
            <SlidersHorizontal size={15} /> Similarity filters
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => {
              setShareError("");
              setShareOpen(true);
            }}
          >
            <Share2 size={15} /> Share &amp; Verify Link
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => window.print()}
          >
            <Printer size={15} /> Print Dossier
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={downloadJson}
          >
            <FileJson size={15} /> Export JSON
          </button>
          <button
            type="button"
            className="ink-btn"
            onClick={downloadPdf}
            disabled={exporting}
          >
            <Download size={16} />
            {exporting ? "Preparing PDF…" : "Download Forensic PDF"}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="ink-banner" data-tone="bad">
          {error}
        </p>
      )}

      <header className="ink-review-cover">
        <div>
          <p className="ink-kicker">FORENSIC INTEGRITY DOSSIER</p>
          <h1>{report.title}</h1>
          <p>
            Checked {stamp(report.createdAt)} ·{" "}
            {report.words.toLocaleString()} words
            {report.documentMeta
              ? ` · ${report.documentMeta.fileType.toUpperCase()}${report.documentMeta.pageCount ? ` (${report.documentMeta.pageCount} pp.)` : ""}`
              : ""}
          </p>
          <code>{report.id}</code>
        </div>
        <div className="ink-report-seal">
          <ShieldCheck size={30} />
          <span>
            {shareToken ? "Shareable verification active" : "Private snapshot"}
          </span>
          <small>{report.methodVersion || "ink-evidence-2"}</small>
        </div>
      </header>

      {/* Dual-Axis Hero Verdict Panel */}
      <section className="ink-hero-grid" aria-label="Writing-pattern and source overview">
        <div className="ink-gauge-card">
          <div style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
            <AiGaugeRing
              score={ai && ai.band !== "insufficient" ? ai.overallScore : null}
              band={ai ? ai.band : "legacy"}
            />
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <div className="ink-chip-row">
                <span
                  className="ink-band-pill"
                  data-band={ai ? ai.band : "insufficient"}
                >
                  {ai
                    ? BAND_LABELS[ai.band]
                    : "Not measured (legacy snapshot)"}
                </span>
              </div>
              <h2 style={{ margin: "12px 0 6px", fontSize: 19 }}>
                {ai
                  ? ai.verdictLabel
                  : "Writing-pattern signals require a supported report version"}
              </h2>
              <p className="ink-note" style={{ margin: 0 }}>
                {ai
                  ? ai.summary
                  : "This report predates the AI writing-pattern review. Re-run the draft to inspect its current signals and source evidence."}
              </p>
            </div>
          </div>

          <div className="ink-chip-row">
            <span className="ink-tag" data-tone="info">
              Writing context:{" "}
              {DIALECT_LABELS[ai?.dialectDetected || report.dialect || "auto"]}
            </span>
            {ai && (
              <span className="ink-tag">
                Tier: {TIER_LABELS[ai.detectorTier]}
              </span>
            )}
            {ai && ai.mlServiceAvailable === false && (
              <span className="ink-tag" data-tone="warn">
                Local statistical + stylometry tier active
              </span>
            )}
          </div>
        </div>

        <div className="ink-review-overview" style={{ margin: 0 }}>
          <div className="ink-score-card">
            <span>Source similarity</span>
            <strong>{similarityScore}</strong>
            <p>
              {report.comparedSources
                ? `${filtered.match.matchedWords.toLocaleString()} of ${filtered.eligibleWords.toLocaleString()} eligible words`
                : "Not measured: no comparison sources."}
            </p>
            <small>
              Raw:{" "}
              {report.comparedSources
                ? `${Math.round(report.match.coverage * 100)}%`
                : "unmeasured"}{" "}
              · {filtered.excludedWords} words excluded
            </small>
          </div>

          <div className="ink-review-facts">
            <div>
              <strong>{paraphrases.length}</strong>
              <span>Paraphrase candidates</span>
            </div>
            <div>
              <strong>{report.citations.score}%</strong>
              <span>
                Citation health ({report.citations.cited}/
                {report.citations.totalClaims} claims)
              </span>
            </div>
            <div>
              <strong>{filtered.match.sourceCount}</strong>
              <span>
                Matching sources ({report.comparedSources} compared)
              </span>
            </div>
            <div>
              <strong>
                {integrityFlagCount === 0 && attackRiskScore < 20
                  ? "Clean"
                  : `${integrityFlagCount} flags`}
              </strong>
              <span>
                Attack integrity (risk {Math.round(attackRiskScore)}/100)
              </span>
            </div>
            <p>
              {ai?.disclaimer ||
                "Writing-pattern signals and source matches are limited evidence for human review; they do not determine authorship or misconduct."}
            </p>
          </div>
        </div>
      </section>

      {(report.match.limited || semanticSummary?.limited) && (
        <p className="ink-banner" data-tone="warn">
          A comparison or evidence budget was reached. This report represents a
          bounded review.
        </p>
      )}

      <section className="ink-match-groups" aria-label="Match groups">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-label={`Open ${g.count} passages: ${g.label}`}
            onClick={() => {
              const firstFinding = findings.find((finding) => finding.group === g.id);
              if (!firstFinding) {
                setTab("sources");
                return;
              }
              setTab("proof");
              setLayer("sources");
              setSelectedFindingId(firstFinding.id);
              window.requestAnimationFrame(() =>
                window.requestAnimationFrame(() =>
                  jumpToOffset(firstFinding.start, firstFinding.end),
                ),
              );
            }}
          >
            <strong>{g.count}</strong>
            <span>{g.label}</span>
            <small>Open passages</small>
          </button>
        ))}
      </section>

      <p className="ink-small-print">
        Exact-match groups count passages in compared sources. Paraphrase
            candidates and AI writing-pattern signals are evaluated separately and never
        inflate exact source similarity.
      </p>

      {report.index && (
        <p className="ink-note">
          Private index: {report.index.indexed} indexed,{" "}
          {report.index.candidates} candidates, {report.index.compared} compared
          {report.index.limited ? " · limited" : ""}.
        </p>
      )}

      {/* 5 Interactive Tabs */}
      <div
        className="ink-review-tabs"
        role="tablist"
        aria-label="Forensic report sections"
      >
        {TABS.map(([key, label], i) => (
          <button
            key={key}
            type="button"
            id={`tab-${key}`}
            role="tab"
            aria-controls={`panel-${key}`}
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={(e) => {
              let next = i;
              if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
              else if (e.key === "ArrowLeft")
                next = (i + TABS.length - 1) % TABS.length;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = TABS.length - 1;
              else return;
              e.preventDefault();
              setTab(TABS[next][0]);
              document.getElementById(`tab-${TABS[next][0]}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <section
        id={`panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        tabIndex={0}
        className="ink-review-panel"
      >
        {/* TAB 1: Document & Heatmap */}
        {tab === "proof" && (
          <>
            <div className="ink-heatmap-bar">
              <div
                className="ink-chip-row"
                role="group"
                aria-label="Heatmap overlay layer"
              >
                <span className="ink-count" style={{ marginRight: 4 }}>
                  <Layers size={13} style={{ verticalAlign: "-2px" }} /> Layer:
                </span>
                {LAYERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="ink-heatmap-chip"
                    aria-pressed={layer === key}
                    onClick={() => setLayer(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="ink-chip-row">
                <label
                  htmlFor="ink-ai-threshold"
                  className="ink-count"
                  style={{
                    margin: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 44,
                  }}
                >
                  AI filter &ge; {aiThreshold}%
                  <input
                    id="ink-ai-threshold"
                    type="range"
                    min={0}
                    max={90}
                    step={5}
                    value={aiThreshold}
                    disabled={!ai}
                    onChange={(e) => setAiThreshold(Number(e.target.value))}
                  />
                </label>
              </div>
            </div>

            <div
              className="ink-chip-row"
              style={{ marginBottom: 16 }}
              aria-label="Heatmap legend"
            >
              <span className="ink-band-pill" data-band="human-likely">
                0–35 Lower pattern signal
              </span>
              <span className="ink-band-pill" data-band="uncertain">
                35–65% Uncertain
              </span>
              <span className="ink-band-pill" data-band="ai-likely">
                65–100 Higher pattern signal
              </span>
              <span className="ink-tag">[S#] Exact source</span>
              <span className="ink-tag" data-tone="warn">
                [P#] Paraphrase
              </span>
              <span className="ink-tag">
                Hover or click sentence for token cues
              </span>
            </div>

            <div className="ink-forensic-grid ink-evidence-layout">
              <article className="ink-review-paper">
                <div className="ink-paper-heading">
                  <FileSearch size={17} />
                  <span>Interactive forensic manuscript</span>
                  <small>
                    {sentences.length} sentences · {findings.length} exact
                    matches · {paraphrases.length} paraphrases
                  </small>
                </div>
                <p className="ink-small-print">
                  Click any sentence to inspect compression and style cues,
                  configured detector output, trigger spans, and matching sources.
                </p>
                <div className="ink-review-manuscript">
                  {renderedParagraphs.map(({ paragraph, nodes }) => (
                    <div
                      key={paragraph.id}
                      style={{ marginBottom: "1.15em" }}
                    >
                      {(layer === "all" || layer === "ai") && ai && (
                        <div
                          className="ink-chip-row"
                          style={{ marginBottom: 4 }}
                        >
                          <span className="ink-count">
                            ¶{paragraph.index + 1}
                          </span>
                          <span
                            className="ink-band-pill"
                            data-band={paragraph.band}
                          >
                            {Math.round(paragraph.aiProbability)}/100 pattern signal
                          </span>
                          <span className="ink-count">
                            {paragraph.words} words
                          </span>
                        </div>
                      )}
                      <div>{nodes}</div>
                    </div>
                  ))}
                </div>
              </article>

              {/* Sticky Forensic Sentence Inspector */}
              <aside
                className="ink-match-inspector"
                aria-label="Forensic Sentence Inspector"
              >
                <h2>Forensic Sentence Inspector</h2>
                {activeSentence ? (
                  <div style={{ display: "grid", gap: 14 }}>
                    <div className="ink-signal-row-head">
                      <div>
                        <strong>
                          Sentence #{activeSentence.index + 1} · ¶
                          {activeSentence.paragraphIndex + 1}
                        </strong>
                        <div className="ink-count">
                          {activeSentence.words} words
                        </div>
                      </div>
                      <span
                        className="ink-band-pill"
                        data-band={ai ? activeSentence.band : "insufficient"}
                      >
                        {ai
                          ? `${Math.round(activeSentence.aiProbability)}/100 signal`
                          : "Legacy"}
                      </span>
                    </div>

                    {ai && (
                      <div style={{ display: "grid", gap: 10 }}>
                        {[
                          [
                            "Compression / surprisal proxy",
                            activeSentence.perplexityProxy,
                          ],
                          [
                            "Sentence cadence",
                            activeSentence.burstinessDelta,
                          ],
                          [
                            "Curvature proxy",
                            activeSentence.curvatureProxy,
                          ],
                          ["Stylometry score", activeSentence.stylometryScore],
                        ].map(([label, val]) => {
                          const num = Math.max(
                            0,
                            Math.min(100, Math.round(Number(val) || 0)),
                          );
                          const tone =
                            num >= 65 ? "bad" : num >= 35 ? "warn" : "good";
                          return (
                            <div key={String(label)}>
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  fontSize: 12,
                                  marginBottom: 4,
                                }}
                              >
                                <span>{label}</span>
                                <strong>{num}%</strong>
                              </div>
                              <div className="ink-bar-track">
                                <div
                                  className="ink-bar-fill"
                                  style={{ width: `${num}%` }}
                                  data-tone={tone}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div>
                      <h3 style={{ margin: "0 0 6px" }}>Why flagged</h3>
                      <ul
                        style={{
                          margin: 0,
                          paddingLeft: 18,
                          fontSize: 13,
                          lineHeight: 1.55,
                        }}
                      >
                        {(activeSentence.reasons.length
                          ? activeSentence.reasons
                          : ["No elevated indicators for this sentence."]
                        ).map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    </div>

                    {sentenceResolvedTokens.length > 0 && (
                      <div>
                        <h3 style={{ margin: "0 0 8px" }}>Trigger tokens</h3>
                        <div className="ink-chip-row">
                          {sentenceResolvedTokens.slice(0, 12).map((tok, i) => (
                            <span
                              key={i}
                              className="ink-tok"
                              data-dir={tok.weight >= 0 ? "ai" : "human"}
                              title={tok.reason}
                            >
                              {tok.text}{" "}
                              <small>
                                {tok.weight >= 0 ? "+" : ""}
                                {tok.weight.toFixed(2)}
                              </small>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {sentenceFindings.length > 0 && (
                      <div>
                        <h3 style={{ margin: "0 0 8px" }}>
                          Linked exact sources
                        </h3>
                        {sentenceFindings.map((f) => {
                          const src = filtered.match.sources.find(
                            (s) => s.source.id === f.sourceId,
                          );
                          return (
                            <div
                              key={f.id}
                              style={{
                                borderTop: "1px solid var(--line-soft)",
                                paddingTop: 10,
                                marginTop: 8,
                              }}
                            >
                              <div className="ink-source-title">
                                <b style={{ background: f.color }}>
                                  S{f.sourceNumber}
                                </b>
                                <div>
                                  <strong>
                                    {src?.source.title || "Matched source"}
                                  </strong>
                                  <div className="ink-count">
                                    {f.words} words · {GROUP_LABELS[f.group]}
                                  </div>
                                </div>
                              </div>
                              <blockquote>{f.sourceText}</blockquote>
                              <div className="ink-chip-row">
                                <button
                                  type="button"
                                  className="ink-btn ink-btn--ghost"
                                  onClick={() =>
                                    openCompareFinding(
                                      f,
                                      src?.source.title,
                                      src?.source.url,
                                    )
                                  }
                                >
                                  Compare source
                                </button>
                                {href(src?.source.url) && (
                                  <a
                                    className="ink-source-link"
                                    href={href(src?.source.url)}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Open source <ExternalLink size={13} />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {sentenceParaphrases.length > 0 && (
                      <div>
                        <h3 style={{ margin: "0 0 8px" }}>
                          Linked paraphrase matches
                        </h3>
                        {sentenceParaphrases.map((p) => (
                          <div
                            key={p.id}
                            style={{
                              borderTop: "1px solid var(--line-soft)",
                              paddingTop: 10,
                              marginTop: 8,
                            }}
                          >
                            <div className="ink-source-title">
                              <b style={{ background: "#9a6418" }}>
                                P{p.paraphraseNumber}
                              </b>
                              <div>
                                <strong>{p.source.title}</strong>
                                <div className="ink-count">
                                  {p.similarity !== undefined
                                    ? `${Math.round(p.similarity * 100)}% similarity · `
                                    : ""}
                                  {p.reason}
                                </div>
                              </div>
                            </div>
                            <blockquote>{p.source.text}</blockquote>
                            <button
                              type="button"
                              className="ink-btn ink-btn--ghost"
                              onClick={() => openCompareParaphrase(p)}
                            >
                              Compare paraphrase
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {sentenceUncited.length > 0 && (
                      <div>
                        <h3 style={{ margin: "0 0 6px" }}>Citation check</h3>
                        {sentenceUncited.map((u, idx) => (
                          <p className="ink-inline-notice" key={idx}>
                            {u.reason}
                          </p>
                        ))}
                      </div>
                    )}

                    {sentenceIntegrity.length > 0 && (
                      <div>
                        <h3 style={{ margin: "0 0 6px" }}>Integrity alert</h3>
                        {sentenceIntegrity.map((ig, idx) => (
                          <p className="ink-inline-notice" key={idx}>
                            {ig.label}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="ink-note">
                    Select any sentence in the manuscript to inspect its signals
                    and evidence.
                  </p>
                )}

                <div style={{ marginTop: 18 }}>
                  <h3 style={{ margin: "0 0 8px" }}>Quick jump</h3>
                  <div className="ink-passage-list">
                    {ai &&
                      [...sentences]
                        .filter((s) => s.aiProbability >= 45)
                        .sort((a, b) => b.aiProbability - a.aiProbability)
                        .slice(0, 6)
                        .map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            aria-pressed={activeSentence?.id === s.id}
                            onClick={() => scrollToSentence(s.id)}
                          >
                            <b style={{ color: BAND_COLORS[s.band] }}>
                              {Math.round(s.aiProbability)}/100
                            </b>
                            <span>{s.text.slice(0, 86)}…</span>
                            <small>Sentence #{s.index + 1}</small>
                          </button>
                        ))}
                    {findings.slice(0, 8).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={activeFinding?.id === f.id}
                        onClick={() => {
                          setSelectedFindingId(f.id);
                          jumpToOffset(f.start, f.end);
                        }}
                      >
                        <b style={{ color: f.color }}>S{f.sourceNumber}</b>
                        <span>{f.text.slice(0, 86)}…</span>
                        <small>{f.words} matched words</small>
                      </button>
                    ))}
                  </div>
                </div>
              </aside>
            </div>
          </>
        )}

        {/* TAB 2: AI writing-pattern signals */}
        {tab === "signals" && (
          <>
            <h2>AI writing-pattern signals</h2>
            {ai ? (
              <>
                <p className="ink-note">
                  Values are 0–100 pattern signals. They are not calibrated
                  probabilities and do not estimate the share of words written
                  by AI. Review each signal’s status and limitations.
                </p>
                <div className="ink-signal-table">
                  {displaySignals.map((sig) => {
                    const pct =
                      sig.score !== null
                        ? Math.max(0, Math.min(100, Math.round(sig.score)))
                        : null;
                    const barTone =
                      pct === null
                        ? "neutral"
                        : pct >= 65
                          ? "bad"
                          : pct >= 35
                            ? "warn"
                            : "good";
                    return (
                      <article className="ink-signal-row" key={sig.id}>
                        <div className="ink-signal-row-head">
                          <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                            <div className="ink-chip-row">
                              <h3 style={{ margin: 0 }}>{sig.name}</h3>
                              <span
                                className="ink-tag"
                                data-tone={
                                  sig.status === "active" ? "good" : "warn"
                                }
                              >
                                {sig.status}
                              </span>
                              <span className="ink-tag">{sig.category}</span>
                            </div>
                            <p style={{ marginTop: 6 }}>{sig.summary}</p>
                            {sig.detail && (
                              <p className="ink-small-print">{sig.detail}</p>
                            )}
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <strong style={{ fontSize: 22 }}>
                              {pct !== null ? `${pct}/100` : "N/A"}
                            </strong>
                            <div className="ink-count">
                              Ensemble weight {Math.round(sig.weight * 100)}%
                            </div>
                          </div>
                        </div>

                        <div className="ink-bar-track">
                          <div
                            className="ink-bar-fill"
                            style={{ width: `${pct ?? 0}%` }}
                            data-tone={barTone}
                          />
                        </div>

                        {Object.keys(sig.metrics || {}).length > 0 && (
                          <div className="ink-chip-row">
                            {Object.entries(sig.metrics).map(([k, v]) => (
                              <span className="ink-tag" key={k}>
                                {formatMetricName(k)}:{" "}
                                <strong>{formatMetricValue(v)}</strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                <h2 style={{ marginTop: 32 }}>
                  Score method &amp; writing context
                </h2>
                <div className="ink-coverage-grid">
                  <article>
                    <span className="ink-tag" data-tone="info">
                      {ai.calibration.empiricallyValidated
                        ? ai.calibration.method
                        : "Uncalibrated pattern score"}
                    </span>
                    <h3>How to read the result</h3>
                    <p>
                      The score combines weighted statistical and writing-style
                      signals. It is not independently calibrated for this
                      document and has not been validated to match Turnitin,
                      GPTZero, Originality.ai, or Copyleaks. The band is a
                      display category for this uncalibrated score; it is not a
                      statistical confidence interval or finding of authorship.
                    </p>
                    <small>
                      Writing context: {DIALECT_LABELS[ai.dialectDetected]}. It
                      is descriptive and does not change the score.
                    </small>
                  </article>
                  <article>
                    <span className="ink-tag">Signal notes</span>
                    <h3>Interpretive Safeguards</h3>
                    <ul
                      style={{
                        margin: "10px 0 0",
                        paddingLeft: 18,
                        fontSize: 13,
                        lineHeight: 1.6,
                      }}
                    >
                      {ai.calibration.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </article>
                </div>

                <h2>Paragraph pattern-signal profile</h2>
                <div className="ink-signal-table">
                  {paragraphs.map((p) => (
                    <article className="ink-signal-row" key={p.id}>
                      <div className="ink-signal-row-head">
                        <div>
                          <div className="ink-chip-row">
                            <strong>Paragraph {p.index + 1}</strong>
                            <span
                              className="ink-band-pill"
                              data-band={p.band}
                            >
                              {Math.round(p.aiProbability)}/100 pattern signal
                            </span>
                            <span className="ink-count">{p.words} words</span>
                          </div>
                          <p style={{ marginTop: 6 }}>{p.summary}</p>
                        </div>
                        <button
                          type="button"
                          className="ink-btn ink-btn--ghost"
                          onClick={() => jumpToOffset(p.start, p.end)}
                        >
                          Jump to paragraph <ArrowRight size={14} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <div className="ink-empty">
                <Sparkles size={26} />
                <strong>Legacy report snapshot</strong>
                <p>
                  This snapshot predates the current AI writing-pattern review.
                  Supporting stylometry metrics remain below.
                </p>
              </div>
            )}

            <h2 style={{ marginTop: 32 }}>
              Stylometric Vocabulary &amp; Sentence Telemetry
            </h2>
            <div className="ink-coverage-grid">
              <article>
                <h3>Vocabulary Distribution</h3>
                <p>
                  Type-token uniqueness:{" "}
                  {(report.style.vocabulary.uniqueRatio * 100).toFixed(1)}% ·
                  Average word length:{" "}
                  {report.style.vocabulary.averageWordLength.toFixed(2)} chars ·
                  Long words (&ge;8 chars):{" "}
                  {(report.style.vocabulary.longWordRatio * 100).toFixed(1)}%
                </p>
              </article>
              <article>
                <h3>Sentence Cadence</h3>
                <p>
                  Mean {report.style.sentenceStats.mean.toFixed(1)} words ·
                  Median {report.style.sentenceStats.median} · Std dev{" "}
                  {report.style.sentenceStats.stdDev.toFixed(1)} · Range{" "}
                  {report.style.sentenceStats.min}–
                  {report.style.sentenceStats.max} words
                </p>
              </article>
            </div>
          </>
        )}

        {/* TAB 3: Sources & Paraphrases */}
        {tab === "sources" && (
          <>
            <div className="ink-section-title">
              <h2>Exact Matching Sources</h2>
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                onClick={() => setFiltersOpen(true)}
              >
                <SlidersHorizontal size={15} /> Adjust filters
              </button>
            </div>
            <p className="ink-note">
              Numbered sources correspond to [S#] manuscript highlights. Source
              percentages can overlap; the overall score counts each matching
              word once.
            </p>

            {filtered.match.sources.map((s, i) => (
              <article className="ink-source-entry" key={s.source.id}>
                <b
                  className="ink-number"
                  style={{
                    background: SOURCE_COLORS[i % SOURCE_COLORS.length],
                  }}
                >
                  S{i + 1}
                </b>
                <div>
                  <h3>{s.source.title}</h3>
                  <p>
                    {s.source.provider || s.source.kind} ·{" "}
                    {s.source.scope || "Supplied comparison text"}
                  </p>
                  {href(s.source.url) && (
                    <a
                      href={href(s.source.url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {s.source.url}
                    </a>
                  )}
                  <small>
                    {s.matchedWords} matched words · {s.spans.length} passages ·
                    longest run {s.longestRun} words
                  </small>
                  <button
                    type="button"
                    className="ink-btn ink-btn--ghost"
                    onClick={() => {
                      const hit = findings.find(
                        (f) => f.sourceId === s.source.id,
                      );
                      if (hit) {
                        setSelectedFindingId(hit.id);
                        jumpToOffset(hit.start, hit.end);
                      } else {
                        setTab("proof");
                      }
                    }}
                  >
                    Inspect passages
                  </button>
                </div>
                <strong>{Math.round(s.coverage * 100)}%</strong>
              </article>
            ))}

            {!filtered.match.sources.length && (
              <p className="ink-note">
                No sources with exact matching runs under these filters.
              </p>
            )}

            <h2 style={{ marginTop: 30 }}>
              Paraphrased &amp; Semantic Source Matches
            </h2>
            <p className="ink-note">
              Passages flagged via skip-bigram, 4-gram Jaccard, weighted IDF,
              and semantic overlap analysis (
              {semanticSummary?.method || "lexical review"}
              {semanticSummary?.embeddingModel
                ? ` · ${semanticSummary.embeddingModel}`
                : ""}
              ). Separate from exact-match similarity.
            </p>
            {paraphrases.length ? (
              paraphrases.map((c) => (
                <article className="ink-reference-entry" key={c.id}>
                  <div className="ink-chip-row" style={{ marginBottom: 10 }}>
                    <span className="ink-tag" data-tone="warn">
                      P{c.paraphraseNumber}
                    </span>
                    <strong>{c.source.title}</strong>
                    {c.kind && <span className="ink-tag">{c.kind}</span>}
                    {c.similarity !== undefined && (
                      <span className="ink-tag" data-tone="info">
                        {Math.round(c.similarity * 100)}% match
                      </span>
                    )}
                    {c.semanticSimilarity !== undefined && (
                      <span className="ink-count">
                        Semantic {Math.round(c.semanticSimilarity * 100)}%
                      </span>
                    )}
                    {c.lexicalOverlap !== undefined && (
                      <span className="ink-count">
                        Lexical {Math.round(c.lexicalOverlap * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="ink-evidence-pair">
                    <section>
                      <h3>Your passage</h3>
                      <p>{c.text}</p>
                    </section>
                    <section>
                      <h3>Source excerpt</h3>
                      <p>{c.source.text}</p>
                    </section>
                  </div>
                  <p className="ink-note" style={{ marginTop: 10 }}>
                    {c.reason}
                  </p>
                  <div className="ink-chip-row" style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      className="ink-btn ink-btn--ghost"
                      onClick={() => openCompareParaphrase(c)}
                    >
                      Compare side-by-side
                    </button>
                    <button
                      type="button"
                      className="ink-btn ink-btn--ghost"
                      onClick={() => jumpToOffset(c.start, c.end)}
                    >
                      Jump to manuscript
                    </button>
                  </div>
                </article>
              ))
            ) : (
              <p className="ink-note">
                {semanticSummary?.message ||
                  "No paraphrased or semantic overlap candidates detected in compared sources."}
              </p>
            )}

            <h2 style={{ marginTop: 30 }}>
              Source Provenance &amp; Comparison Ledger
            </h2>
            <p className="ink-note">
              Includes every compared source (even those with zero matches) and
              its SHA-256 content fingerprint.
            </p>
            {evidence.length ? (
              evidence.map((s) => (
                <details className="ink-reference-entry" key={s.id}>
                  <summary>
                    {s.title} · {s.matchedWords} matched words
                  </summary>
                  <p>
                    {s.provider} · {s.scope} · {s.characters.toLocaleString()}{" "}
                    characters{s.truncated ? " · truncated" : ""}
                  </p>
                  {s.retrievedAt && <p>Retrieved {stamp(s.retrievedAt)}</p>}
                  <code>SHA-256 {s.sha256}</code>
                  {href(s.url) && (
                    <p>
                      <a href={href(s.url)} target="_blank" rel="noreferrer">
                        {s.url}
                      </a>
                    </p>
                  )}
                </details>
              ))
            ) : (
              <p className="ink-note">
                This snapshot does not contain an extended provenance ledger.
              </p>
            )}
          </>
        )}

        {/* TAB 4: References & DOIs */}
        {tab === "citations" && (
          <>
            <h2>Reference Audit</h2>
            <p className="ink-note">
              Citation score: <strong>{report.citations.score}%</strong> (
              {report.citations.cited} of {report.citations.totalClaims} claims
              linked). Metadata verification confirms registry existence, not
              argument support.
            </p>

            <h3>Reference-list issues</h3>
            {report.citations.issues?.length ? (
              report.citations.issues.map((x, i) => (
                <article key={i} className="ink-reference-entry">
                  <span className="ink-tag" data-tone="warn">
                    {x.kind.replaceAll("-", " ")}
                  </span>
                  <p>{x.text}</p>
                  <button
                    type="button"
                    className="ink-btn ink-btn--ghost"
                    onClick={() => jumpToOffset(x.start, x.end)}
                  >
                    Jump to context <ArrowRight size={14} />
                  </button>
                </article>
              ))
            ) : (
              <p className="ink-note">
                No supported reference-list formatting issues were flagged.
              </p>
            )}

            <h3>Uncited claims to review</h3>
            {report.citations.uncited.length ? (
              report.citations.uncited.map((c, i) => {
                const ctxStart = Math.max(0, c.start - 70);
                const ctxEnd = Math.min(report.text.length, c.end + 70);
                const snippet = report.text.slice(ctxStart, ctxEnd);
                return (
                  <article className="ink-reference-entry" key={i}>
                    <p>{c.text}</p>
                    <small>{c.reason}</small>
                    <blockquote
                      style={{
                        margin: "10px 0",
                        padding: "10px 14px",
                        background: "var(--canvas)",
                        borderLeft: "2px solid var(--line-soft)",
                      }}
                    >
                      {ctxStart > 0 ? "…" : ""}
                      {snippet}
                      {ctxEnd < report.text.length ? "…" : ""}
                    </blockquote>
                    <button
                      type="button"
                      className="ink-btn ink-btn--ghost"
                      onClick={() => jumpToOffset(c.start, c.end)}
                    >
                      Jump to passage <ArrowRight size={14} />
                    </button>
                  </article>
                );
              })
            ) : (
              <p className="ink-note">No uncited empirical claims flagged.</p>
            )}

            <h3>Recognized references</h3>
            {(report.citations.references || []).length ? (
              (report.citations.references || []).map((r) => (
                <p className="ink-reference-entry" key={r.id}>
                  {r.text}
                </p>
              ))
            ) : (
              <p className="ink-note">
                No numbered or author–year reference entries extracted.
              </p>
            )}

            <h3>DOI Verification</h3>
            <p className="ink-note">
              {report.scholarly?.message ||
                "No DOI verification was recorded."}
            </p>
            {report.scholarly?.records.map((r) => (
              <article className="ink-reference-entry" key={r.doi}>
                <div className="ink-chip-row">
                  <a
                    href={`https://doi.org/${encodeURIComponent(r.doi)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {r.doi} <ExternalLink size={12} />
                  </a>
                  <span
                    className="ink-tag"
                    data-tone={r.status === "found" ? "good" : "warn"}
                  >
                    Crossref: {r.status}
                  </span>
                  <span className="ink-tag">Scopus: {r.scopus}</span>
                </div>
                <p>{r.title || "Metadata not available"}</p>
                {(r.year || r.publisher) && (
                  <small>
                    {[r.year, r.publisher].filter(Boolean).join(" · ")}
                  </small>
                )}
              </article>
            ))}
          </>
        )}

        {/* TAB 5: Integrity & Dossier */}
        {tab === "coverage" && (
          <>
            <h2>Attack &amp; Evasion Integrity Audit</h2>
            <p className="ink-note">
              Inspects Unicode homoglyphs (Cyrillic, Greek, math alphanumerics),
              zero-width joiners, bidirectional overrides, punctuation jitter,
              and humanizer/paraphrase evasion indicators.
            </p>

            <div className="ink-batch-stats">
              <div className="ink-batch-stat-card">
                <span>Evasion risk score</span>
                <strong>{Math.round(attackRiskScore)}/100</strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Homoglyphs</span>
                <strong>
                  {attackAudit?.homoglyphCount ??
                    report.integrity?.homoglyphCount ??
                    0}
                </strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Zero-width chars</span>
                <strong>
                  {attackAudit?.zeroWidthCount ??
                    report.integrity?.zeroWidthCount ??
                    0}
                </strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Bidi controls</span>
                <strong>
                  {attackAudit?.bidiCount ?? report.integrity?.bidiCount ?? 0}
                </strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Mixed-script words</span>
                <strong>
                  {attackAudit?.mixedScriptWords ??
                    report.integrity?.mixedScriptWords ??
                    0}
                </strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Punctuation jitter</span>
                <strong>
                  {Math.round(
                    attackAudit?.punctuationJitterScore ??
                      report.integrity?.punctuationJitterScore ??
                      0,
                  )}
                </strong>
              </div>
              <div className="ink-batch-stat-card">
                <span>Paraphrase risk</span>
                <strong>
                  {Math.round(attackAudit?.paraphraseRiskScore ?? 0)}
                </strong>
              </div>
            </div>

            {attackAudit?.flags?.length ? (
              attackAudit.flags.map((f, idx) => (
                <article key={idx} className="ink-reference-entry">
                  <div className="ink-chip-row">
                    <span
                      className="ink-tag"
                      data-tone={f.severity === "high" ? "warn" : "info"}
                    >
                      <ShieldAlert size={13} /> {f.severity} severity
                    </span>
                    <strong>
                      {f.label} · {f.count}
                    </strong>
                  </div>
                  <p>{f.detail}</p>
                  {f.samples?.length ? (
                    <code>Samples: {f.samples.slice(0, 6).join(", ")}</code>
                  ) : null}
                </article>
              ))
            ) : report.integrity?.flags?.length ? (
              report.integrity.flags.map((f) => (
                <article key={f.kind} className="ink-reference-entry">
                  <strong>
                    {f.kind.replaceAll("-", " ")} · {f.count}
                  </strong>
                  <p>{f.message}</p>
                </article>
              ))
            ) : (
              <p className="ink-note">
                No adversarial obfuscation flags detected in supported Unicode
                and punctuation checks.
              </p>
            )}

            <h2 style={{ marginTop: 30 }}>Document Extraction Metadata</h2>
            {report.documentMeta ? (
              <div className="ink-coverage-grid">
                <article>
                  <span className="ink-tag" data-tone="info">
                    {report.documentMeta.fileType.toUpperCase()}
                  </span>
                  <h3>{report.documentMeta.fileName}</h3>
                  <p>
                    {(report.documentMeta.byteSize / 1024).toFixed(1)} KB ·{" "}
                    {report.documentMeta.wordCount.toLocaleString()} words ·{" "}
                    {report.documentMeta.pageCount !== null
                      ? `${report.documentMeta.pageCount} pages · `
                      : ""}
                    Encoding: {report.documentMeta.encoding || "utf-8"}
                  </p>
                  {report.documentMeta.scriptProfile && (
                    <small>
                      Primary script:{" "}
                      {report.documentMeta.scriptProfile.primaryScript} (Latin{" "}
                      {Math.round(
                        report.documentMeta.scriptProfile.latinRatio * 100,
                      )}
                      %, Devanagari{" "}
                      {Math.round(
                        report.documentMeta.scriptProfile.devanagariRatio * 100,
                      )}
                      %)
                    </small>
                  )}
                </article>
                <article>
                  <span className="ink-tag">Extraction Warnings</span>
                  <h3>Parser Notes</h3>
                  {report.documentMeta.warnings.length ? (
                    <ul
                      style={{
                        margin: "10px 0 0",
                        paddingLeft: 18,
                        fontSize: 13,
                        lineHeight: 1.55,
                      }}
                    >
                      {report.documentMeta.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>Clean extraction with zero parser warnings.</p>
                  )}
                </article>
              </div>
            ) : (
              <p className="ink-note">
                Submitted via pasted text or legacy importer (no extended file
                metadata recorded).
              </p>
            )}

            <h2>Source Discovery &amp; Coverage Ledger</h2>
            <div className="ink-coverage-grid">
              <article>
                <span className="ink-tag">{report.search.status}</span>
                <h3>Web discovery</h3>
                <p>{report.search.message}</p>
                <small>
                  {report.search.results} comparison results · provider:{" "}
                  {report.search.provider}
                </small>
              </article>
              {report.coverage?.map((c) => (
                <article key={c.provider}>
                  <span
                    className="ink-tag"
                    data-tone={c.status === "compared" ? "good" : undefined}
                  >
                    {c.status.replaceAll("-", " ")}
                  </span>
                  <h3>{c.provider}</h3>
                  <p>{c.message}</p>
                  <small>
                    {c.discovered} records discovered · {c.compared} text
                    sources compared
                  </small>
                </article>
              ))}
            </div>

            <h3>Methodology &amp; External Research Links</h3>
            <p className="ink-note">
              Manual lookups open external academic repositories in a new tab.{" "}
              <Link href="/ink/benchmarks">
              View the in-product benchmark and its limits
              </Link>
              {" · "}
              <Link href="/ink/how-it-works">Read full methodology</Link>.
            </p>
            <div className="ink-lookup-links">
              <a
                href={`https://scholar.google.com/scholar?q=${encodeURIComponent(report.title)}`}
                target="_blank"
                rel="noreferrer"
              >
                Google Scholar ↗
              </a>
              <a
                href={`https://www.sciencedirect.com/search?qs=${encodeURIComponent(report.title)}`}
                target="_blank"
                rel="noreferrer"
              >
                ScienceDirect ↗
              </a>
              <a
                href="https://www.scopus.com/"
                target="_blank"
                rel="noreferrer"
              >
                Scopus ↗
              </a>
            </div>
          </>
        )}
      </section>

      <footer className="ink-review-footer">
        <p>
          Private forensic report · {report.methodVersion || "ink-evidence-2"}.
          Re-run in the composer to include newly added private sources.
        </p>
        <div>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={downloadJson}
          >
            <FileJson size={15} /> Export JSON
          </button>
          <button
            type="button"
            className="ink-icon-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            aria-label="Delete report"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </footer>

      {/* Similarity Filters Dialog */}
      <InkDialog
        title="Similarity filters"
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
      >
        <p>
          Recalculate exact-match similarity without altering stored report
          evidence.
        </p>
        <label className="ink-filter-row">
          <input
            type="checkbox"
            checked={filters.bibliography}
            onChange={(e) =>
              setFilters({ ...filters, bibliography: e.target.checked })
            }
          />
          Exclude bibliography
        </label>
        <label className="ink-filter-row">
          <input
            type="checkbox"
            checked={filters.quotes}
            onChange={(e) =>
              setFilters({ ...filters, quotes: e.target.checked })
            }
          />
          Exclude paired quotations
        </label>
        <label className="ink-label">
          Minimum matching words
          <input
            className="ink-input"
            type="number"
            min={12}
            max={100}
            value={filters.minWords}
            onChange={(e) =>
              setFilters({ ...filters, minWords: Number(e.target.value) })
            }
          />
        </label>
        {report.match.sources.length > 0 && (
          <>
            <p>Exclude matching sources</p>
            {report.match.sources.map((s) => (
              <label className="ink-filter-row" key={s.source.id}>
                <input
                  type="checkbox"
                  checked={filters.excludedSources.includes(s.source.id)}
                  onChange={(e) =>
                    setFilters({
                      ...filters,
                      excludedSources: e.target.checked
                        ? [...filters.excludedSources, s.source.id]
                        : filters.excludedSources.filter(
                            (x) => x !== s.source.id,
                          ),
                    })
                  }
                />
                {s.source.title}
              </label>
            ))}
          </>
        )}
        <div className="ink-dialog-actions">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => setFilters(DEFAULT_MATCH_FILTERS)}
          >
            Reset filters
          </button>
          <button
            type="button"
            className="ink-btn"
            onClick={() => setFiltersOpen(false)}
          >
            Done
          </button>
        </div>
      </InkDialog>

      {/* Side-by-Side Compare Modal with Synced Scroll */}
      <InkDialog
        title={compareData?.title || "Side-by-side evidence"}
        open={!!compareData}
        onClose={() => setCompareData(null)}
        wide
      >
        {compareData && (
          <>
            <div
              className="ink-library-toolbar"
              style={{ marginBottom: 14, gap: 12 }}
            >
              {compareData.metaLine && (
                <span className="ink-count">{compareData.metaLine}</span>
              )}
              <label className="ink-checkbox-row">
                <input
                  type="checkbox"
                  checked={syncScroll}
                  onChange={(e) => setSyncScroll(e.target.checked)}
                />
                Synced scroll
              </label>
            </div>
            <div className="ink-evidence-pair">
              <section
                ref={leftCompareRef}
                onScroll={() => handleSyncScroll("left")}
                style={{ maxHeight: 340, overflow: "auto" }}
              >
                <h3>{compareData.leftHeading}</h3>
                <p>{compareData.leftText}</p>
              </section>
              <section
                ref={rightCompareRef}
                onScroll={() => handleSyncScroll("right")}
                style={{ maxHeight: 340, overflow: "auto" }}
              >
                <h3>{compareData.rightHeading}</h3>
                <p>{compareData.rightText}</p>
              </section>
            </div>
            <div className="ink-dialog-actions">
              {compareData.url ? (
                <a
                  className="ink-source-link"
                  href={compareData.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open original source <ExternalLink size={13} />
                </a>
              ) : (
                <span />
              )}
              <button
                type="button"
                className="ink-btn"
                onClick={() => setCompareData(null)}
              >
                Close
              </button>
            </div>
          </>
        )}
      </InkDialog>

      {/* Share & Verify Link Modal */}
      <InkDialog
        title="Share & Verify Report"
        open={shareOpen}
        onClose={() => {
          if (!shareBusy) setShareOpen(false);
        }}
        dismissible={!shareBusy}
      >
        <p className="ink-note">
          Generate a tamper-evident verification link containing the SHA-256
          text hash, AI-pattern signal band and heuristic range, source similarity %, and
          timestamp. Your account email and private sources are never exposed.
        </p>

        {shareError && (
          <p className="ink-banner" data-tone="bad" role="alert">
            {shareError}
          </p>
        )}

        {shareToken ? (
          <div style={{ marginTop: 14 }}>
            <span className="ink-tag" data-tone="good">
              <ShieldCheck size={14} /> Active verification token
            </span>
            <label htmlFor="ink-share-url">Public verification URL</label>
            <input
              id="ink-share-url"
              className="ink-input"
              readOnly
              value={verifyUrl || verifyPath}
              onFocus={(e) => e.currentTarget.select()}
            />
            {shareRecord?.textSha256 && (
              <p className="ink-small-print">
                SHA-256: <code>{shareRecord.textSha256}</code>
              </p>
            )}
            <div className="ink-dialog-actions">
              <button
                type="button"
                className="ink-btn"
                onClick={copyShareUrl}
                disabled={shareBusy}
              >
                {copiedShare ? <Check size={15} /> : <Copy size={15} />}
                {copiedShare ? "Copied!" : "Copy link"}
              </button>
              <Link
                className="ink-btn ink-btn--ghost"
                href={verifyPath}
                target="_blank"
              >
                Open verification page <ExternalLink size={14} />
              </Link>
              <button
                type="button"
                className="ink-btn ink-btn--danger"
                onClick={revokeShare}
                disabled={shareBusy}
              >
                {shareBusy ? "Revoking…" : "Revoke link"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <label className="ink-filter-row" style={{ marginTop: 12 }}>
              <input
                type="checkbox"
                checked={includeExcerpt}
                onChange={(e) => setIncludeExcerpt(e.target.checked)}
                disabled={shareBusy}
              />
              Include sanitized opening excerpt on public verification card
            </label>
            <div className="ink-dialog-actions">
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                onClick={() => setShareOpen(false)}
                disabled={shareBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ink-btn"
                onClick={createShare}
                disabled={shareBusy}
              >
                <Link2 size={15} />
                {shareBusy ? "Creating link…" : "Create verification link"}
              </button>
            </div>
          </>
        )}
      </InkDialog>

      {/* Delete Confirmation Dialog */}
      <InkDialog
        title="Delete this report?"
        open={confirmDelete}
        onClose={() => {
          if (!deleting) setConfirmDelete(false);
        }}
        dismissible={!deleting}
      >
        <p>
          This permanently removes this private report and any active share
          verification link. Your indexed sources remain available.
        </p>
        <div className="ink-dialog-actions">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            disabled={deleting}
            onClick={() => setConfirmDelete(false)}
          >
            Keep report
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--danger"
            disabled={deleting}
            onClick={remove}
          >
            {deleting ? "Deleting…" : "Delete report"}
          </button>
        </div>
      </InkDialog>
    </div>
  );
}
