import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { openSync, type Font } from "fontkit";
import type { InkReport } from "./store";
import { filterMatches, type MatchFilters } from "./filters";
import { reportFindings, matchGroups } from "./report-model";
import { bibliographyRange, quoteRanges } from "./sections";
import type {
  AiBand,
  ParaphraseMatchItem,
  SemanticMatchSummary,
  SentenceHeatItem,
} from "./types";

let fonts: { body: Font; hindi: Font } | undefined;

const BAND_COLORS: Record<AiBand, string> = {
  "human-likely": "#1f6b4b",
  uncertain: "#9a6418",
  "ai-likely": "#b34432",
  insufficient: "#596961",
};

const BAND_LABELS: Record<AiBand, string> = {
  "human-likely": "Lower pattern signal (0-35)",
  uncertain: "Mixed / inconclusive (35-65)",
  "ai-likely": "Higher pattern signal (65-100)",
  insufficient: "Insufficient sample",
};

/** No HTML, remote fonts, remote images or network access during export. */
export async function integrityPdf(
  report: InkReport,
  filters: MatchFilters,
): Promise<Buffer> {
  const regular = resolve(process.cwd(), "lib/ink/fonts/NotoSans.ttf");
  const hindi = resolve(process.cwd(), "lib/ink/fonts/NotoSansDevanagari.ttf");
  fonts ||= { body: openSync(regular) as Font, hindi: openSync(hindi) as Font };

  const digest = createHash("sha256").update(report.text).digest("hex");
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "https://www.syaahii.in"
  ).replace(/\/+$/, "");
  const verifyTarget = report.shareToken
    ? `${appUrl}/ink/verify/${report.shareToken}`
    : `${appUrl}/ink/report/${report.id}`;

  const qrBuffer = await QRCode.toBuffer(verifyTarget, {
    type: "png",
    width: 160,
    margin: 1,
    color: { dark: "#173f35", light: "#fffef8" },
  });

  const doc = new PDFDocument({
    size: "A4",
    margin: 48,
    bufferPages: true,
    font: regular,
    info: {
      Title: report.title,
      Author: "AI Ink by Syaahii",
      Subject: "AI Ink writing-pattern, similarity and citation report",
    },
  });
  doc.registerFont("body", regular);
  doc.registerFont("hindi", hindi);

  const parts: Buffer[] = [];
  const output = new Promise<Buffer>((done, fail) => {
    doc.on("data", (c) => parts.push(c));
    doc.on("end", () => done(Buffer.concat(parts)));
    doc.on("error", fail);
  });

  const margin = 48;
  const width = doc.page.width - margin * 2;
  const green = "#173f35";
  const accent = "#245447";
  const ink = "#202d40";
  const muted = "#596961";
  const border = "#dce3db";
  const paperTint = "#f7f8f5";

  function page() {
    doc.addPage();
    doc.x = margin;
  }

  function room(height: number) {
    if (doc.y + height > doc.page.height - 72) page();
  }

  function sanitizeText(value: string): string {
    return [...value]
      .map((c) => {
        if (/\s|[\u200c\u200d]/u.test(c)) return c;
        const font = /[\u0900-\u097f]/u.test(c) ? fonts!.hindi : fonts!.body;
        return font.hasGlyphForCodePoint(c.codePointAt(0)!)
          ? c
          : `[U+${c.codePointAt(0)!.toString(16).toUpperCase()}]`;
      })
      .join("");
  }

  function line(
    value: string,
    size = 10,
    color = ink,
    opts: PDFKit.Mixins.TextOptions = {},
  ) {
    const rendered = sanitizeText(value);
    const lines = rendered.split("\n");
    const targetWidth = opts.width ?? width;
    lines.forEach((part, p) => {
      const runs = part.match(
        /[\u0900-\u097f\u200c\u200d]+|[^\u0900-\u097f\u200c\u200d]+/gu,
      ) || [""];
      runs.forEach((run, i) => {
        doc
          .font(/[\u0900-\u097f]/.test(run) ? "hindi" : "body")
          .fontSize(size)
          .fillColor(color);
        doc.text(run, {
          width: targetWidth,
          lineGap: 3.5,
          underline: false,
          ...opts,
          continued:
            i < runs.length - 1 ||
            p < lines.length - 1 ||
            opts.continued === true,
        });
      });
      if (p < lines.length - 1) {
        doc.text("\n", {
          width: targetWidth,
          lineGap: 3.5,
          continued: false,
        });
        doc.x = opts.continued ? doc.x : margin;
      }
    });
  }

  function at(
    x: number,
    y: number,
    value: string,
    size = 9,
    color = ink,
    maxWidth = 200,
  ) {
    doc.save();
    doc
      .font(/[\u0900-\u097f]/.test(value) ? "hindi" : "body")
      .fontSize(size)
      .fillColor(color);
    doc.text(sanitizeText(value), x, y, {
      width: maxWidth,
      lineGap: 2.5,
    });
    doc.restore();
  }

  function title(value: string) {
    room(54);
    doc.moveDown(0.5);
    line(value, 16, green);
    doc.moveDown(0.25);
  }

  function rule(gap = 12) {
    const y = doc.y + 6;
    doc
      .moveTo(margin, y)
      .lineTo(margin + width, y)
      .strokeColor(border)
      .lineWidth(0.75)
      .stroke();
    doc.y = y + gap;
    doc.x = margin;
  }

  const excerpt = (value: string, max = 900) =>
    value.length > max ? value.slice(0, max) + " [excerpt shortened]" : value;

  const view = filterMatches(report.text, report.match, filters);
  const match = view.match;
  const findings = reportFindings(report.text, match);
  const ai = report.ai;
  const semanticSummary: SemanticMatchSummary | undefined =
    report.semanticMatch || report.phrasing;
  const paraphraseCandidates: ParaphraseMatchItem[] = (
    semanticSummary?.candidates || []
  ).filter((c) => !filters.excludedSources.includes(c.source.id));

  // ------------------------------------------------------- 1. EXECUTIVE COVER
  line("AI INK / SYAAHII · FORENSIC INTEGRITY DOSSIER", 9.5, accent);
  doc.moveDown(0.4);
  line(report.title || "Untitled submission", 21, green);
  doc.moveDown(0.25);

  const metaLine = [
    `Report: ${report.id}`,
    `Checked: ${new Date(report.createdAt).toISOString()}`,
    `Method: ${report.methodVersion || "ink-evidence-2"}`,
    report.dialect || ai?.dialectDetected
      ? `Dialect: ${ai?.dialectDetected || report.dialect}`
      : null,
    ai?.detectorTier
      ? `Analysis: ${ai.detectorTier === "ensemble-neural-heuristic" || ai.detectorTier === "ensemble-neural-calibrated" ? "External neural + local signals" : ai.detectorTier === "ensemble-statistical-llm" ? "Statistical + qualitative model critique" : "Local statistical + stylometry"}`
      : null,
  ]
    .filter(Boolean)
    .join("  |  ");
  line(metaLine, 8.5, muted);

  if (report.documentMeta) {
    const dm = report.documentMeta;
    line(
      `Source file: ${dm.fileName} (${dm.fileType.toUpperCase()}${dm.pageCount ? `, ${dm.pageCount} pages` : ""}, ${dm.wordCount.toLocaleString()} words${dm.encoding ? `, ${dm.encoding}` : ""})`,
      8.5,
      muted,
    );
  }

  doc.moveDown(0.6);

  // Dual-Axis Executive Cards
  const cardGap = 12;
  const cardW = (width - cardGap) / 2;
  const cardH = 122;
  const cardsY = doc.y;

  // Card 1: Writing-pattern signal
  const aiColor = ai ? BAND_COLORS[ai.band] : muted;
  doc.save();
  doc
    .roundedRect(margin, cardsY, cardW, cardH, 6)
    .fillAndStroke("#fffef8", border);
  doc.roundedRect(margin, cardsY, 5, cardH, 2).fill(aiColor);
  doc.restore();

  at(margin + 14, cardsY + 10, "AI WRITING-PATTERN SIGNAL", 8, muted, cardW - 24);
  if (ai && ai.band !== "insufficient") {
    at(
      margin + 14,
      cardsY + 24,
      `${Math.round(ai.overallScore)}/100`,
      26,
      aiColor,
      110,
    );
    at(
      margin + 14,
      cardsY + 56,
      BAND_LABELS[ai.band],
      9.5,
      aiColor,
      cardW - 24,
    );
    at(margin + 14, cardsY + 71, ai.verdictLabel, 8, ink, cardW - 24);
    at(
      margin + 14,
      cardsY + 86,
      excerpt(ai.summary, 110),
      7.5,
      muted,
      cardW - 24,
    );
  } else {
    at(
      margin + 14,
      cardsY + 28,
      ai ? "Insufficient text" : "Not measured",
      17,
      muted,
      cardW - 24,
    );
    at(
      margin + 14,
      cardsY + 54,
      `Legacy style footprint: ${report.style.footprint}/100 (${report.style.band})`,
      9,
      ink,
      cardW - 24,
    );
    at(
      margin + 14,
      cardsY + 72,
      "Legacy v1/v2 snapshot without multi-signal AI ensemble.",
      8,
      muted,
      cardW - 24,
    );
  }

  // Card 2: Originality, Citations & Adversarial Integrity
  const rightX = margin + cardW + cardGap;
  const simPct = report.comparedSources
    ? `${Math.round(match.coverage * 100)}%`
    : "N/A";
  const integrityFlagsCount = report.integrity?.flags?.length ?? 0;
  const attackRisk = ai?.attackAudit?.riskScore ?? 0;

  doc.save();
  doc
    .roundedRect(rightX, cardsY, cardW, cardH, 6)
    .fillAndStroke("#fffef8", border);
  doc.roundedRect(rightX, cardsY, 5, cardH, 2).fill(accent);
  doc.restore();

  at(
    rightX + 14,
    cardsY + 10,
    "ORIGINALITY, CITATIONS & INTEGRITY",
    8,
    muted,
    cardW - 24,
  );
  at(
    rightX + 14,
    cardsY + 24,
    `${simPct} similarity`,
    20,
    accent,
    cardW - 24,
  );
  at(
    rightX + 14,
    cardsY + 51,
    `${match.matchedWords} / ${view.eligibleWords} eligible words · ${match.sourceCount} matching source(s)`,
    8.5,
    ink,
    cardW - 24,
  );
  at(
    rightX + 14,
    cardsY + 67,
    `Citation Health: ${report.citations.score}% (${report.citations.cited}/${report.citations.totalClaims} claims cited)`,
    8.5,
    ink,
    cardW - 24,
  );
  at(
    rightX + 14,
    cardsY + 83,
    `Integrity Status: ${integrityFlagsCount === 0 && attackRisk < 20 ? "Clean" : `${integrityFlagsCount} flag(s) · Risk ${Math.round(attackRisk)}/100`}`,
    8.5,
    integrityFlagsCount > 0 || attackRisk >= 20 ? "#b34432" : "#1f6b4b",
    cardW - 24,
  );
  at(
    rightX + 14,
    cardsY + 99,
    `Words: ${report.words.toLocaleString()} · Compared sources: ${report.comparedSources}`,
    8,
    muted,
    cardW - 24,
  );

  doc.y = cardsY + cardH + 12;
  doc.x = margin;

  // Cryptographic SHA-256 & QR Verification Box
  const qrBoxY = doc.y;
  const qrBoxH = 98;
  doc.save();
  doc
    .roundedRect(margin, qrBoxY, width, qrBoxH, 6)
    .fillAndStroke(paperTint, border);
  doc.restore();
  doc.image(qrBuffer, margin + width - 90, qrBoxY + 9, {
    width: 80,
    height: 80,
  });

  at(
    margin + 12,
    qrBoxY + 10,
    "CRYPTOGRAPHIC INTEGRITY & QR VERIFICATION",
    8.5,
    green,
    width - 115,
  );
  at(
    margin + 12,
    qrBoxY + 25,
    `Document SHA-256: ${digest}`,
    7.8,
    ink,
    width - 115,
  );
  at(
    margin + 12,
    qrBoxY + 46,
    report.shareToken
      ? `Public Verification URL: ${verifyTarget}`
      : `Snapshot Reference: ${verifyTarget} (enable sharing to issue public token)`,
    8,
    muted,
    width - 115,
  );
  at(
    margin + 12,
    qrBoxY + 69,
    "Scan QR code to verify the document SHA-256 hash, AI-pattern signal band, and timestamp.",
    7.5,
    muted,
    width - 115,
  );

  doc.y = qrBoxY + qrBoxH + 10;
  doc.x = margin;

  // Applied filters & passage review groups
  title("Applied filters & passage review");
  line(
    `Bibliography: ${filters.bibliography ? "excluded" : "included"} | Paired quotations: ${filters.quotes ? "excluded" : "included"} | Min run: ${Math.max(12, Math.min(100, filters.minWords))} words | Excluded sources: ${filters.excludedSources.length} (${view.excludedWords} words)`,
    9,
  );
  const groupsSummary = matchGroups(report.text, match)
    .map((g) => `${g.label}: ${g.count}`)
    .join("  |  ");
  line(groupsSummary, 9, muted);

  if (report.match.limited || semanticSummary?.limited || report.scholarly?.limited) {
    doc.moveDown(0.3);
    line(
      "PARTIAL REVIEW: one or more source comparison or verification budgets were reached.",
      9.5,
      "#a04a28",
    );
  }

  doc.moveDown(0.3);
  line(
    "Methodology notice: The writing-pattern score is an uncalibrated heuristic, not a probability, percentage of words written by AI, or proof of authorship. Similarity findings compare text only with the sources listed in this report. Review the evidence; do not use it alone for an academic or employment decision.",
    8.2,
    muted,
  );

  // ------------------------------------------- 2. DETECTOR SIGNAL BREAKDOWN
  page();
  title("Writing-pattern signals & limitations");

  if (ai?.signals?.length) {
    for (const sig of ai.signals) {
      room(46);
      const scoreLabel =
        sig.score !== null ? `${Math.round(sig.score)}/100` : sig.status.toUpperCase();
      const rowY = doc.y;
      doc.save();
      doc
        .roundedRect(margin, rowY, width, 36, 4)
        .fillAndStroke("#ffffff", border);
      if (sig.score !== null) {
        const barW = Math.max(2, Math.round((Math.min(100, Math.max(0, sig.score)) / 100) * 110));
        const barColor =
          sig.score >= 65 ? "#b34432" : sig.score >= 35 ? "#9a6418" : "#1f6b4b";
        doc.roundedRect(margin + width - 124, rowY + 8, 110, 6, 3).fill("#e9ede8");
        doc.roundedRect(margin + width - 124, rowY + 8, barW, 6, 3).fill(barColor);
      }
      doc.restore();

      at(
        margin + 10,
        rowY + 6,
        `${sig.name} [${sig.status}] · Ensemble weight ${Math.round(sig.weight * 100)}%`,
        9,
        green,
        width - 150,
      );
      at(margin + 10, rowY + 20, excerpt(sig.summary, 115), 8, muted, width - 150);
      at(
        margin + width - 124,
        rowY + 18,
        scoreLabel,
        8.5,
        sig.available ? ink : muted,
        112,
      );
      doc.y = rowY + 41;
      doc.x = margin;
    }

    if (ai.calibration) {
      room(52);
      doc.moveDown(0.2);
      line(
        `Score treatment: ${ai.calibration.method} | Independently validated for this submission: no | Writing-context adjustment: none`,
        8.5,
        accent,
      );
      if (ai.calibration.notes?.length) {
        line(ai.calibration.notes.slice(0, 3).join(" · "), 8, muted);
      }
    }
  } else {
    line("Legacy writing-style telemetry (0-100 scale, not an AI probability):", 9, muted);
    for (const s of report.style.signals) {
      room(30);
      line(`${s.label} (${Math.round(s.weight * 100)}%): ${s.value}/100 — ${s.reading}`, 9);
    }
  }

  // Paragraph Risk Profile & Section Breakdown
  title("Paragraph pattern-signal profile & section structure");
  const bib = bibliographyRange(report.text);
  const quotes = quoteRanges(report.text);
  line(
    `Paragraphs: ${report.style.paragraphs} | Sentences: ${report.style.sentences} | Mean sentence length: ${report.style.sentenceStats.mean}w (SD ${report.style.sentenceStats.stdDev}) | Bibliography section: ${bib ? "detected" : "not detected"} | Quoted spans: ${quotes.length}`,
    8.5,
    muted,
  );
  doc.moveDown(0.3);

  if (ai?.paragraphs?.length) {
    for (const p of ai.paragraphs.slice(0, 35)) {
      room(32);
      const py = doc.y;
      const pColor = BAND_COLORS[p.band];
      const barW = Math.max(2, Math.round((Math.min(100, Math.max(0, p.aiProbability)) / 100) * 90));
      doc.save();
      doc.roundedRect(margin, py + 4, 90, 6, 3).fill("#e9ede8");
      doc.roundedRect(margin, py + 4, barW, 6, 3).fill(pColor);
      doc.restore();
      at(
        margin + 98,
        py + 1,
        `P${p.index + 1} (${p.words}w) · signal ${Math.round(p.aiProbability)}/100 · ${p.band}${p.dominantSignals?.length ? ` · ${p.dominantSignals.slice(0, 2).join(", ")}` : ""}`,
        8.5,
        pColor,
        width - 102,
      );
      at(margin + 98, py + 13, excerpt(p.summary, 110), 7.8, muted, width - 102);
      doc.y = py + 27;
      doc.x = margin;
    }
  } else {
    line("Per-paragraph pattern-signal profile was not recorded in this snapshot.", 9, muted);
  }

  // ------------------------------------------- 3. ANNOTATED MANUSCRIPT
  page();
  title("Annotated manuscript (AI bands & source markers)");
  line(
    "Legend: [AI signal XX/100] coral = higher pattern signal (>=65) | amber = mixed signal (35-65) | [S#] colored underline = exact source match | [P#] purple underline = semantic overlap. Pattern scores are not probabilities. Character offsets correspond to extracted text.",
    8.5,
    muted,
  );
  doc.moveDown(0.5);

  interface OverlaySpan {
    start: number;
    end: number;
    tag: string;
    color: string;
    underline: boolean;
  }

  const overlays: OverlaySpan[] = [];
  const occupied = (start: number, end: number) =>
    overlays.some((o) => start < o.end && end > o.start);

  for (const f of [...findings].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (f.end <= f.start || occupied(f.start, f.end)) continue;
    overlays.push({
      start: f.start,
      end: f.end,
      tag: `[S${f.sourceNumber}]`,
      color: f.color,
      underline: true,
    });
  }

  paraphraseCandidates.forEach((p, idx) => {
    if (p.end <= p.start || occupied(p.start, p.end)) return;
    overlays.push({
      start: p.start,
      end: p.end,
      tag: `[P${idx + 1}]`,
      color: "#6d438b",
      underline: true,
    });
  });

  overlays.sort((a, b) => a.start - b.start);

  const aiSentences: SentenceHeatItem[] = [...(ai?.sentences || [])].sort(
    (a, b) => a.start - b.start,
  );

  const sentenceToneAt = (pos: number): { color: string; underline: boolean; sent?: SentenceHeatItem } => {
    const s = aiSentences.find((item) => pos >= item.start && pos < item.end);
    if (!s) return { color: ink, underline: false };
    if (s.band === "ai-likely") return { color: "#9b3727", underline: true, sent: s };
    if (s.band === "uncertain") return { color: "#8a5a14", underline: false, sent: s };
    return { color: ink, underline: false, sent: s };
  };

  const renderRange = (
    start: number,
    end: number,
    color = ink,
    underline = false,
  ) => {
    if (end <= start) return;
    const slice = report.text.slice(start, end);
    for (let i = 0; i < slice.length; i += 2500) {
      line(slice.slice(i, i + 2500), 9.5, color, {
        continued: true,
        underline,
      });
    }
  };

  // Build ordered boundaries across overlays + AI-flagged sentences so every char is emitted once.
  const boundaries = new Set<number>([0, report.text.length]);
  for (const o of overlays) {
    boundaries.add(Math.max(0, Math.min(report.text.length, o.start)));
    boundaries.add(Math.max(0, Math.min(report.text.length, o.end)));
  }
  for (const s of aiSentences) {
    if (s.band === "ai-likely" || s.band === "uncertain") {
      boundaries.add(Math.max(0, Math.min(report.text.length, s.start)));
      boundaries.add(Math.max(0, Math.min(report.text.length, s.end)));
    }
  }
  const pts = [...boundaries].sort((a, b) => a - b);
  const announcedSentences = new Set<string>();
  const announcedOverlays = new Set<number>();

  for (let i = 0; i + 1 < pts.length; i++) {
    const segStart = pts[i];
    const segEnd = pts[i + 1];
    if (segEnd <= segStart) continue;

    const ovIdx = overlays.findIndex(
      (o) => segStart >= o.start && segEnd <= o.end,
    );
    const tone = sentenceToneAt(segStart);

    if (
      tone.sent &&
      (tone.sent.band === "ai-likely" || tone.sent.band === "uncertain") &&
      !announcedSentences.has(tone.sent.id) &&
      segStart === tone.sent.start
    ) {
      announcedSentences.add(tone.sent.id);
      const shortReason = tone.sent.reasons?.[0]
        ? ` · ${tone.sent.reasons[0].slice(0, 36)}`
        : "";
      line(
        `[AI signal ${Math.round(tone.sent.aiProbability)}/100${shortReason}] `,
        8,
        BAND_COLORS[tone.sent.band],
        { continued: true },
      );
    }

    if (ovIdx !== -1) {
      const ov = overlays[ovIdx];
      if (!announcedOverlays.has(ovIdx) && segStart === ov.start) {
        announcedOverlays.add(ovIdx);
        line(`${ov.tag} `, 8, ov.color, { continued: true });
      }
      renderRange(segStart, segEnd, ov.color, true);
    } else {
      renderRange(segStart, segEnd, tone.color, tone.underline);
    }
  }
  line("\n", 9.5);

  // ------------------------------------------- 4. FULL EVIDENCE LEDGER
  page();
  title("AI-flagged sentence evidence");
  const flaggedAiSentences = aiSentences
    .filter((s) => s.aiProbability >= 45 || s.band === "ai-likely" || s.band === "uncertain")
    .sort((a, b) => b.aiProbability - a.aiProbability)
    .slice(0, 15);

  if (flaggedAiSentences.length) {
    for (const s of flaggedAiSentences) {
      room(70);
      line(
        `Sentence #${s.index + 1} · pattern signal ${Math.round(s.aiProbability)}/100 (${s.band}) · Compression/surprisal proxy ${Math.round(s.perplexityProxy)} · Cadence ${Math.round(s.burstinessDelta)} · Stylometry ${Math.round(s.stylometryScore)}`,
        9.5,
        BAND_COLORS[s.band],
      );
      if (s.reasons?.length) {
        line(`Reasons: ${s.reasons.join("; ")}`, 8.5, green);
      }
      if (s.tokenSpans?.length) {
        const topTokens = s.tokenSpans
          .slice(0, 5)
          .map((t) => `"${t.text}" (${t.reason})`)
          .join(", ");
        line(`Trigger tokens: ${topTokens}`, 8, muted);
      }
      line(excerpt(s.text, 420), 9);
      doc.moveDown(0.35);
    }
  } else {
    line(
      ai
        ? "No sentences crossed the 45/100 mixed-or-higher pattern-signal threshold."
        : "Sentence-level pattern signals were not recorded in this legacy snapshot.",
      9,
      muted,
    );
  }

  title("Numbered matching & paraphrased sources");
  if (!match.sources.length && !paraphraseCandidates.length) {
    line(
      "No matching or paraphrased sources under these filters. Unavailable sources were not checked.",
      9,
      muted,
    );
  }

  match.sources.forEach((s, i) => {
    room(65);
    line(`[S${i + 1}] ${s.source.title}`, 11, green);
    line(
      `${s.matchedWords} exact words (${Math.round(s.coverage * 100)}%) · ${s.spans.length} passage(s) · ${s.source.provider || s.source.kind} / ${s.source.scope || "supplied comparison text"}`,
      8.5,
      muted,
    );
    if (s.source.url) line(s.source.url, 8, muted);
    doc.moveDown(0.25);
  });

  if (findings.length) {
    title("Exact passage excerpts");
    findings.slice(0, 40).forEach((f, i) => {
      room(85);
      rule(8);
      line(
        `Match ${i + 1} / [S${f.sourceNumber}] / ${f.words} words / ${f.group}`,
        10,
        f.color,
      );
      line(`Submitted (chars ${f.start + 1}-${f.end}): ${excerpt(f.text, 600)}`, 8.8);
      line(`Source excerpt: ${excerpt(f.sourceText, 600)}`, 8.5, muted);
    });
  }

  if (paraphraseCandidates.length) {
    title("Paraphrased & semantic overlap candidates");
    line(
      `Method: ${semanticSummary?.method || "lexical-semantic"}. Paraphrase candidates are flagged for editorial attribution review and do not inflate exact-match coverage.`,
      8.5,
      muted,
    );
    paraphraseCandidates.slice(0, 20).forEach((c, idx) => {
      room(85);
      line(
        `[P${idx + 1}] ${c.source.title}${typeof c.similarity === "number" ? ` · Similarity ${Math.round(c.similarity * 100)}%` : ""}${c.kind ? ` (${c.kind})` : ""}`,
        10,
        "#6d438b",
      );
      line(`Reason: ${c.reason}`, 8.2, muted);
      line(`Submitted: ${excerpt(c.text, 500)}`, 8.8);
      line(`Source excerpt: ${excerpt(c.source.text, 500)}`, 8.5, muted);
      doc.moveDown(0.25);
    });
  }

  title("Citation audit & DOI verification");
  for (const issue of (report.citations.issues || []).slice(0, 25)) {
    room(40);
    line(`${issue.kind.replaceAll("-", " ")}: ${issue.text}`, 9);
  }
  if (!report.citations.issues?.length) {
    line("No supported reference-list issues flagged.", 9, muted);
  }
  if (report.citations.uncited.length) {
    doc.moveDown(0.25);
    line("Claims requiring review:", 10, green);
    for (const c of report.citations.uncited.slice(0, 20)) {
      room(45);
      line(excerpt(c.text, 350), 9);
      line(c.reason, 8, muted);
    }
  }
  doc.moveDown(0.25);
  line(
    `DOI verification: ${report.scholarly?.message || "Not requested."}`,
    8.5,
    muted,
  );
  for (const r of report.scholarly?.records || []) {
    room(35);
    line(`${r.doi} | Crossref: ${r.status} | Scopus: ${r.scopus}`, 8.5);
    if (r.title) line(r.title, 8.5, muted);
  }

  title("Adversarial integrity & source coverage ledger");
  if (ai?.attackAudit) {
    const aa = ai.attackAudit;
    line(
      `Attack risk score: ${Math.round(aa.riskScore)}/100 | Homoglyphs: ${aa.homoglyphCount} | Zero-width: ${aa.zeroWidthCount} | Bidi: ${aa.bidiCount} | Mixed-script words: ${aa.mixedScriptWords} | Punctuation jitter: ${Math.round(aa.punctuationJitterScore)} | Paraphrase risk: ${Math.round(aa.paraphraseRiskScore)}`,
      8.5,
      aa.riskScore >= 25 ? "#b34432" : ink,
    );
  }
  if (report.integrity) {
    line(report.integrity.message, 8.2, muted);
    for (const f of report.integrity.flags) {
      room(35);
      line(`${f.kind}: ${f.count} — ${f.message}`, 9, green);
    }
  }
  line(`Web discovery: ${report.search.status}. ${report.search.message}`, 8.5);
  for (const c of report.coverage || []) {
    room(36);
    line(
      `${c.provider} [${c.status}]: ${c.discovered} discovered, ${c.compared} compared — ${c.message}`,
      8.2,
      muted,
    );
  }
  if (report.evidence?.length) {
    doc.moveDown(0.3);
    line("Source SHA-256 ledger:", 9.5, green);
    for (const s of report.evidence.slice(0, 34)) {
      room(38);
      line(
        `${s.title} (${s.provider}/${s.scope}, ${s.characters} chars, ${s.matchedWords} matched) · SHA-256: ${s.sha256}`,
        8,
        muted,
      );
    }
  }

  rule(10);
  line(
    `Methodology & Disclaimer: AI Ink combines local statistical and writing-style indicators, optional configured external detection, lexical source matching, paraphrase candidates, and separate Unicode integrity checks. The writing-pattern score is an uncalibrated heuristic, not a probability or proof of authorship; source matches depend on the sources listed in this report. Review all findings. Submission text SHA-256: ${digest}`,
    8,
    muted,
  );

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("body").fontSize(8).fillColor(muted);
    doc.text(
      `AI Ink by Syaahii | Forensic dossier | SHA-256 ${digest.slice(0, 12)}…`,
      margin,
      doc.page.height - 36,
      { width: width - 90, lineBreak: false },
    );
    doc.text(
      `${i + 1} / ${range.count}`,
      doc.page.width - 120,
      doc.page.height - 36,
      { width: 72, align: "right", lineBreak: false },
    );
    doc.page.margins.bottom = bottom;
  }

  doc.end();
  return output;
}
