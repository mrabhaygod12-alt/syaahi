"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Clock,
  FileText,
  Layers,
  LoaderCircle,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from "lucide-react";
import {
  consumePendingBatchFiles,
  createInkBatch,
  getInkBatch,
  listInkBatches,
} from "../client";
import { useInkSearch } from "../InkAccess";
import InkTermsConsent from "../InkTermsConsent";
import type {
  AiBand,
  BatchJobItem,
  BatchJobReport,
  DialectProfile,
} from "../types";

type BatchSortKey =
  | "index"
  | "title"
  | "words"
  | "aiScore"
  | "similarityScore"
  | "integrityFlags";

interface PastedBatchEntry {
  id: string;
  title: string;
  text: string;
}

const ACCEPTED_RE = /\.(pdf|docx|txt|md|tex)$/i;
const PLAIN_RE = /\.(txt|md|tex)$/i;
const MAX_FILES = 20;
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_PLAIN_BYTES = 500 * 1024;

const DIALECT_OPTIONS: Array<{ value: DialectProfile; label: string }> = [
  { value: "auto", label: "Auto-detect dialect" },
  { value: "academic", label: "Academic / Research" },
  { value: "general", label: "General Prose" },
  { value: "esl", label: "Non-native / ESL" },
  { value: "hinglish", label: "Hindi / Hinglish" },
  { value: "technical", label: "Technical / Code Docs" },
];

const BAND_LABELS: Record<AiBand, string> = {
  "human-likely": "Lower pattern signal",
  uncertain: "Mixed pattern signal",
  "ai-likely": "Higher pattern signal",
  insufficient: "Insufficient",
};

function validateQueuedFile(file: File): string | null {
  if (!ACCEPTED_RE.test(file.name)) {
    return `${file.name}: unsupported type (use PDF, DOCX, TXT, MD, or TEX).`;
  }
  if (file.size === 0) {
    return `${file.name}: file is empty.`;
  }
  if (PLAIN_RE.test(file.name) && file.size > MAX_PLAIN_BYTES) {
    return `${file.name}: plain text files must be under 500 KB.`;
  }
  if (file.size > MAX_DOC_BYTES) {
    return `${file.name}: documents must be under 10 MB.`;
  }
  return null;
}

export default function InkBatchPage() {
  const searchConfigured = useInkSearch();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [batchTitle, setBatchTitle] = useState("Cohort integrity batch");
  const [files, setFiles] = useState<File[]>([]);
  const [pastedItems, setPastedItems] = useState<PastedBatchEntry[]>([]);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");

  const [dialect, setDialect] = useState<DialectProfile>("auto");
  const [useIndex, setUseIndex] = useState(true);
  const [verifyScholarly, setVerifyScholarly] = useState(false);
  const [allowWeb, setAllowWeb] = useState(false);
  const [allowResearch, setAllowResearch] = useState(false);
  const [useLlmForensic, setUseLlmForensic] = useState(false);
  const [allowExternalDetection, setAllowExternalDetection] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsRefreshKey, setTermsRefreshKey] = useState(0);
  const [error, setError] = useState("");

  const [activeBatch, setActiveBatch] = useState<BatchJobReport | null>(null);
  const [history, setHistory] = useState<BatchJobReport[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const [sortKey, setSortKey] = useState<BatchSortKey>("index");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // Consume staged files handed off from Scan Studio
  useEffect(() => {
    const staged = consumePendingBatchFiles();
    if (staged.length > 0) {
      const valid: File[] = [];
      const errors: string[] = [];
      for (const f of staged) {
        const err = validateQueuedFile(f);
        if (err) errors.push(err);
        else valid.push(f);
      }
      if (valid.length) setFiles(valid.slice(0, MAX_FILES));
      if (errors.length) setError(errors[0]);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const list = await listInkBatches();
      setHistory(list);
      setActiveBatch((prev) => prev || list[0] || null);
    } catch {
      // Non-fatal on initial load
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Automatic polling while active batch is queued or processing
  useEffect(() => {
    if (
      !activeBatch ||
      (activeBatch.status !== "queued" && activeBatch.status !== "processing")
    ) {
      return;
    }
    let cancelled = false;
    const timer = setInterval(() => {
      getInkBatch(activeBatch.id)
        .then((updated) => {
          if (cancelled) return;
          setActiveBatch(updated);
          setHistory((prev) =>
            prev.some((b) => b.id === updated.id)
              ? prev.map((b) => (b.id === updated.id ? updated : b))
              : [updated, ...prev],
          );
        })
        .catch(() => {});
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeBatch?.id, activeBatch?.status]);

  function addFiles(incoming: FileList | File[]) {
    setError("");
    const currentCount = files.length + pastedItems.length;
    const next: File[] = [...files];
    const errs: string[] = [];
    for (const f of Array.from(incoming)) {
      if (next.length + pastedItems.length >= MAX_FILES) {
        errs.push(`Up to ${MAX_FILES} items allowed per batch.`);
        break;
      }
      const err = validateQueuedFile(f);
      if (err) {
        errs.push(err);
        continue;
      }
      if (!next.some((x) => x.name === f.name && x.size === f.size)) {
        next.push(f);
      }
    }
    if (currentCount >= MAX_FILES && !errs.length) {
      errs.push(`Up to ${MAX_FILES} items allowed per batch.`);
    }
    setFiles(next);
    if (errs.length) setError(errs[0]);
  }

  function addPastedEntry() {
    setError("");
    if (files.length + pastedItems.length >= MAX_FILES) {
      setError(`Maximum ${MAX_FILES} documents per batch.`);
      return;
    }
    const cleanText = pasteText.trim();
    if (cleanText.length < 200 || cleanText.length > 120000) {
      setError("Each pasted document must be 200–120,000 characters.");
      return;
    }
    const cleanTitle =
      pasteTitle.trim() || `Pasted text #${pastedItems.length + 1}`;
    setPastedItems((prev) => [
      ...prev,
      {
        id: `paste-${Date.now()}-${prev.length + 1}`,
        title: cleanTitle,
        text: cleanText,
      },
    ]);
    setPasteTitle("");
    setPasteText("");
  }

  async function submitBatch() {
    const totalCount = files.length + pastedItems.length;
    if (!totalCount || submitting || !termsAccepted) return;
    setSubmitting(true);
    setError("");
    try {
      let created: BatchJobReport;
      if (files.length > 0) {
        const form = new FormData();
        form.set("title", batchTitle.trim() || "Cohort integrity batch");
        form.set("dialect", dialect);
        form.set("useIndex", String(useIndex));
        form.set("verifyScholarly", String(verifyScholarly));
        form.set("allowWeb", String(allowWeb));
        form.set("allowResearch", String(allowResearch));
        form.set("useLlmForensic", String(useLlmForensic));
        form.set("allowExternalDetection", String(allowExternalDetection));
        for (const f of files) {
          form.append("files", f);
        }
        for (const p of pastedItems) {
          const safeSlug =
            p.title
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .slice(0, 48) || "pasted";
          const txtFile = new File([p.text], `${safeSlug}.txt`, {
            type: "text/plain",
          });
          form.append("files", txtFile);
        }
        created = await createInkBatch(form);
      } else {
        created = await createInkBatch({
          title: batchTitle.trim() || "Cohort integrity batch",
          dialect,
          useIndex,
          verifyScholarly,
          allowWeb,
          allowResearch,
          useLlmForensic,
          allowExternalDetection,
          items: pastedItems.map((p) => ({
            title: p.title,
            text: p.text,
          })),
        });
      }
      setActiveBatch(created);
      setHistory((prev) => [
        created,
        ...prev.filter((b) => b.id !== created.id),
      ]);
      setFiles([]);
      setPastedItems([]);
    } catch (e) {
      if ((e as { code?: string }).code === "INK_TERMS_REQUIRED") {
        setTermsAccepted(false);
        setTermsRefreshKey((value) => value + 1);
      }
      setError(e instanceof Error ? e.message : "Could not start batch job.");
    } finally {
      setSubmitting(false);
    }
  }

  const cohortStats = useMemo(() => {
    if (!activeBatch) return null;
    const items = activeBatch.items || [];
    const aiLikelyCount = items.filter(
      (i) => i.aiBand === "ai-likely",
    ).length;
    const uncertainCount = items.filter(
      (i) => i.aiBand === "uncertain",
    ).length;
    const humanLikelyCount = items.filter(
      (i) => i.aiBand === "human-likely",
    ).length;
    const flaggedIntegrityCount = items.filter(
      (i) => (i.integrityFlags ?? 0) > 0,
    ).length;
    const maxSimilarity = items.reduce(
      (max, i) => Math.max(max, i.similarityScore ?? 0),
      0,
    );
    return {
      total: activeBatch.summary.total,
      completed: activeBatch.summary.completed,
      failed: activeBatch.summary.failed,
      meanAi: activeBatch.summary.avgAiScore,
      aiLikelyCount,
      uncertainCount,
      humanLikelyCount,
      flaggedIntegrityCount,
      maxSimilarity,
    };
  }, [activeBatch]);

  const sortedItems = useMemo(() => {
    if (!activeBatch) return [];
    const copy = [...activeBatch.items];
    copy.sort((a: BatchJobItem, b: BatchJobItem) => {
      let cmp = 0;
      if (sortKey === "title") {
        cmp = a.title.localeCompare(b.title);
      } else if (sortKey === "words") {
        cmp = (a.words ?? 0) - (b.words ?? 0);
      } else if (sortKey === "aiScore") {
        cmp = (a.aiScore ?? -1) - (b.aiScore ?? -1);
      } else if (sortKey === "similarityScore") {
        cmp = (a.similarityScore ?? -1) - (b.similarityScore ?? -1);
      } else if (sortKey === "integrityFlags") {
        cmp = (a.integrityFlags ?? 0) - (b.integrityFlags ?? 0);
      } else {
        cmp = a.index - b.index;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [activeBatch, sortKey, sortDir]);

  function toggleSort(key: BatchSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "index" || key === "title" ? "asc" : "desc");
    }
  }

  const totalQueued = files.length + pastedItems.length;

  return (
    <div className="ink-page ink-page--wide">
      <InkTermsConsent
        onAcceptedChange={setTermsAccepted}
        refreshKey={termsRefreshKey}
      />
      <div className="ink-lead ink-composer-lead" data-ink-reveal>
        <div>
          <p className="ink-kicker">BATCH DOCUMENT QUEUE</p>
          <h1>
            Cohort checking.
            <br />
            <span>One unified queue.</span>
          </h1>
          <p>
            Drop up to 20 essays, manuscripts, or pasted drafts to inspect
            cohort-wide writing-pattern signals, source similarity, and
            integrity indicators.
          </p>
        </div>
        <Link className="ink-btn ink-btn--ghost" href="/ink">
          <ScanLine size={16} /> Single Scan Studio
        </Link>
      </div>

      <div className="ink-studio-grid">
        <section className="ink-upload-card" aria-label="Create batch check">
          <div className="ink-section-head">
            <span>
              <Layers size={18} /> Batch queue ({totalQueued}/{MAX_FILES})
            </span>
            <button
              type="button"
              className="ink-btn ink-btn--ghost"
              onClick={() => setPasteMode((m) => !m)}
            >
              {pasteMode ? "Hide paste panel" : "Paste multiple texts"}
            </button>
          </div>

          <div style={{ padding: "18px 22px 0" }}>
            <label className="ink-label" htmlFor="ink-batch-title">
              Batch title
            </label>
            <input
              id="ink-batch-title"
              className="ink-title-input"
              value={batchTitle}
              onChange={(e) => setBatchTitle(e.target.value)}
              maxLength={120}
              disabled={submitting}
              placeholder="e.g. Fall Seminar Submissions"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="ink-visually-hidden"
            aria-label="Select multiple documents for batch check"
            accept=".pdf,.docx,.txt,.md,.tex"
            disabled={submitting}
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <div
            className={`ink-batch-drop${dragging ? " is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!submitting) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!submitting && e.dataTransfer.files?.length) {
                addFiles(e.dataTransfer.files);
              }
            }}
          >
            <UploadCloud size={26} />
            <h2>Drop up to {MAX_FILES} documents here</h2>
            <p>
              PDF and DOCX up to 10 MB each · TXT, MD, and TEX up to 500 KB.
            </p>
            <button
              type="button"
              className="ink-btn"
              disabled={submitting || totalQueued >= MAX_FILES}
              onClick={() => fileInputRef.current?.click()}
            >
              <Plus size={16} /> Add files
            </button>
          </div>

          {pasteMode && (
            <div style={{ padding: "0 22px 18px" }}>
              <label className="ink-label" htmlFor="ink-paste-item-title">
                Text item title
              </label>
              <input
                id="ink-paste-item-title"
                className="ink-title-input"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                maxLength={120}
                placeholder="Student or draft label"
              />
              <label
                className="ink-label"
                htmlFor="ink-paste-item-body"
                style={{ marginTop: 14 }}
              >
                Draft text (200–120,000 characters)
              </label>
              <textarea
                id="ink-paste-item-body"
                className="ink-textarea"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Paste a draft to add to the batch queue…"
              />
              <div className="ink-dialog-actions">
                <span className="ink-count">
                  {pasteText.trim().length.toLocaleString()} characters
                </span>
                <button
                  type="button"
                  className="ink-btn ink-btn--ghost"
                  onClick={addPastedEntry}
                  disabled={
                    submitting ||
                    totalQueued >= MAX_FILES ||
                    pasteText.trim().length < 200
                  }
                >
                  <Plus size={15} /> Add to queue
                </button>
              </div>
            </div>
          )}

          {totalQueued > 0 && (
            <div className="ink-dropzone-multi">
              <div className="ink-dropzone-multi-head">
                <div>
                  <h2>Queued items ({totalQueued})</h2>
                  <p>Ready for concurrent batch analysis.</p>
                </div>
                <button
                  type="button"
                  className="ink-clear-btn"
                  disabled={submitting}
                  onClick={() => {
                    setFiles([]);
                    setPastedItems([]);
                  }}
                >
                  Clear queue
                </button>
              </div>
              <ul>
                {files.map((f, idx) => (
                  <li key={`${f.name}-${idx}`}>
                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <FileText size={15} /> {f.name}
                    </span>
                    <div className="ink-chip-row">
                      <span className="ink-count">
                        {(f.size / 1024).toFixed(1)} KB
                      </span>
                      <button
                        type="button"
                        className="ink-icon-btn"
                        aria-label={`Remove ${f.name}`}
                        disabled={submitting}
                        onClick={() =>
                          setFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
                {pastedItems.map((p) => (
                  <li key={p.id}>
                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <FileText size={15} /> {p.title}
                    </span>
                    <div className="ink-chip-row">
                      <span className="ink-count">
                        {p.text.length.toLocaleString()} chars (pasted)
                      </span>
                      <button
                        type="button"
                        className="ink-icon-btn"
                        aria-label={`Remove ${p.title}`}
                        disabled={submitting}
                        onClick={() =>
                          setPastedItems((prev) =>
                            prev.filter((x) => x.id !== p.id),
                          )
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <aside className="ink-scan-settings">
          <div className="ink-settings-head">
            <span className="ink-icon-tile">
              <ShieldCheck size={22} />
            </span>
            <h2>Cohort configuration</h2>
            <p>Applied uniformly to every item in this batch.</p>
          </div>

          <div className="ink-field-block">
            <label className="ink-label" htmlFor="ink-batch-dialect">
              Writing context profile
            </label>
            <div className="ink-select-wrap">
              <select
                id="ink-batch-dialect"
                className="ink-dialect-select"
                value={dialect}
                disabled={submitting}
                onChange={(e) => setDialect(e.target.value as DialectProfile)}
              >
                {DIALECT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </div>
          </div>

          <label className="ink-web-toggle">
            <span>
              <strong>Private source index</strong>
              <small>Compare against your saved private index</small>
            </span>
            <input
              type="checkbox"
              checked={useIndex}
              disabled={submitting}
              onChange={(e) => setUseIndex(e.target.checked)}
            />
          </label>

          <label className="ink-web-toggle">
            <span>
              <strong>Verify DOIs</strong>
              <small>Check cited DOIs against Crossref</small>
            </span>
            <input
              type="checkbox"
              checked={verifyScholarly}
              disabled={submitting}
              onChange={(e) => setVerifyScholarly(e.target.checked)}
            />
          </label>

          <label className="ink-web-toggle">
            <span>
              <strong>
                {searchConfigured ? "Search the web" : "Web search unavailable"}
              </strong>
              <small>Send selected excerpts to web discovery</small>
            </span>
            <input
              type="checkbox"
              checked={allowWeb}
              disabled={submitting || !searchConfigured}
              onChange={(e) => setAllowWeb(e.target.checked)}
            />
          </label>

          <label className="ink-web-toggle">
            <span>
              <strong>Discover research abstracts</strong>
              <small>Opt-in OpenAlex &amp; Crossref abstracts</small>
            </span>
            <input
              type="checkbox"
              checked={allowResearch}
              disabled={submitting}
              onChange={(e) => setAllowResearch(e.target.checked)}
            />
          </label>

          <label className="ink-web-toggle">
            <span>
              <strong>External detector models</strong>
              <small>Send document text to configured detector services</small>
            </span>
            <input
              type="checkbox"
              checked={allowExternalDetection}
              disabled={submitting}
              onChange={(e) => setAllowExternalDetection(e.target.checked)}
            />
          </label>

          <label className="ink-web-toggle">
            <span>
              <strong>Optional AI writing-pattern critique</strong>
              <small>Send up to 5,500 characters to the configured AI provider; AI-generated feedback adds one low-weight heuristic signal and is not human expert review</small>
            </span>
            <input
              type="checkbox"
              checked={useLlmForensic}
              disabled={submitting}
              onChange={(e) => setUseLlmForensic(e.target.checked)}
            />
          </label>

          <button
            type="button"
            className="ink-btn ink-btn--scan"
            disabled={totalQueued === 0 || submitting || !termsAccepted}
            onClick={submitBatch}
          >
            {submitting ? (
              <LoaderCircle size={18} className="ink-spin" />
            ) : (
              <Layers size={18} />
            )}
            {submitting
              ? "Submitting batch…"
              : `Run batch (${totalQueued} ${totalQueued === 1 ? "doc" : "docs"})`}
          </button>
        </aside>
      </div>

      {error && (
        <p
          className="ink-banner"
          data-tone="bad"
          role="alert"
          style={{ marginTop: 18 }}
        >
          {error}
        </p>
      )}

      {/* Active Batch Cohort Dashboard */}
      {activeBatch && cohortStats && (
        <section
          style={{ marginTop: 36 }}
          aria-label="Active batch cohort summary"
        >
          <div className="ink-section-title">
            <div>
              <h2 style={{ margin: 0 }}>{activeBatch.title}</h2>
              <span className="ink-count">
                Status: <strong>{activeBatch.status}</strong> · Dialect:{" "}
                {activeBatch.dialect} · Updated{" "}
                {new Date(activeBatch.updatedAt).toLocaleString()}
              </span>
            </div>
            {(activeBatch.status === "queued" ||
              activeBatch.status === "processing") && (
              <span className="ink-tag" data-tone="info" role="status">
                <LoaderCircle size={13} className="ink-spin" /> Polling live
                progress…
              </span>
            )}
          </div>

          <div className="ink-batch-stats">
            <div className="ink-batch-stat-card">
              <span>
                Total Docs ({cohortStats.completed} done
                {cohortStats.failed ? `, ${cohortStats.failed} failed` : ""})
              </span>
              <strong>{cohortStats.total}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Mean pattern signal</span>
              <strong>
                {cohortStats.meanAi !== null
                  ? `${Math.round(cohortStats.meanAi)}/100`
                  : "—"}
              </strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Higher-signal documents</span>
              <strong>{cohortStats.aiLikelyCount}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Flagged Integrity Count</span>
              <strong>{cohortStats.flaggedIntegrityCount}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Max Similarity %</span>
              <strong>{Math.round(cohortStats.maxSimilarity)}%</strong>
            </div>
          </div>

          {/* Cohort Band Distribution Bars */}
          <div
            className="ink-signal-row"
            style={{ marginTop: 16, marginBottom: 20 }}
          >
            <strong>Cohort Band Distribution</strong>
            <div style={{ display: "grid", gap: 10 }}>
              {[
                {
                  label: "Lower pattern signal (0–35)",
                  count: cohortStats.humanLikelyCount,
                  tone: "good",
                },
                {
                  label: "Mixed pattern signal (35–65)",
                  count: cohortStats.uncertainCount,
                  tone: "warn",
                },
                {
                  label: "Higher pattern signal (65–100)",
                  count: cohortStats.aiLikelyCount,
                  tone: "bad",
                },
              ].map((row) => {
                const pct = cohortStats.total
                  ? Math.round((row.count / cohortStats.total) * 100)
                  : 0;
                return (
                  <div key={row.label}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: 13,
                        marginBottom: 4,
                      }}
                    >
                      <span>{row.label}</span>
                      <strong>
                        {row.count} ({pct}%)
                      </strong>
                    </div>
                    <div className="ink-bar-track">
                      <div
                        className="ink-bar-fill"
                        style={{ width: `${pct}%` }}
                        data-tone={row.tone}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {activeBatch.crossSubmissionOverlaps &&
            activeBatch.crossSubmissionOverlaps.length > 0 && (
              <div className="ink-signal-row" style={{ marginBottom: 20 }}>
                <strong>Cross-submission overlaps</strong>
                {activeBatch.crossSubmissionOverlaps.map((ov, i) => (
                  <p key={i} className="ink-note">
                    <strong>{ov.titleA}</strong> ↔ <strong>{ov.titleB}</strong>
                    : {Math.round(ov.overlapRatio * 100)}% overlap (
                    {ov.matchedWords} matched words)
                  </p>
                ))}
              </div>
            )}

          <div className="ink-table-scroll">
            <table className="ink-batch-table">
              <thead>
                <tr>
                  <th>
                    <button
                      type="button"
                      onClick={() => toggleSort("title")}
                    >
                      Document <ArrowUpDown size={13} />
                    </button>
                  </th>
                  <th>Status</th>
                  <th>
                    <button
                      type="button"
                      onClick={() => toggleSort("words")}
                    >
                      Words <ArrowUpDown size={13} />
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      onClick={() => toggleSort("aiScore")}
                    >
                      Pattern signal <ArrowUpDown size={13} />
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      onClick={() => toggleSort("similarityScore")}
                    >
                      Similarity <ArrowUpDown size={13} />
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      onClick={() => toggleSort("integrityFlags")}
                    >
                      Integrity <ArrowUpDown size={13} />
                    </button>
                  </th>
                  <th>Report</th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.title}</strong>
                      <div className="ink-count">{item.fileName}</div>
                      {item.error && (
                        <div
                          className="ink-small-print"
                          style={{ color: "#8a2b22" }}
                        >
                          <AlertCircle size={12} /> {item.error}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className="ink-tag"
                        data-tone={
                          item.status === "completed"
                            ? "good"
                            : item.status === "failed"
                              ? "bad"
                              : "info"
                        }
                      >
                        {item.status === "completed" ? (
                          <Check size={12} />
                        ) : item.status === "analysing" ||
                          item.status === "extracting" ? (
                          <LoaderCircle size={12} className="ink-spin" />
                        ) : (
                          <Clock size={12} />
                        )}
                        {item.status}
                      </span>
                    </td>
                    <td>{item.words?.toLocaleString() ?? "—"}</td>
                    <td>
                      {typeof item.aiScore === "number" ? (
                        <span
                          className="ink-band-pill"
                          data-band={item.aiBand || "uncertain"}
                        >
                          {Math.round(item.aiScore)}/100{" "}
                          {item.aiBand ? BAND_LABELS[item.aiBand] : ""}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {typeof item.similarityScore === "number"
                        ? `${Math.round(item.similarityScore)}%`
                        : "—"}
                    </td>
                    <td>{item.integrityFlags ?? 0}</td>
                    <td>
                      {item.reportId ? (
                        <Link
                          className="ink-btn ink-btn--ghost"
                          href={`/ink/report/${item.reportId}`}
                        >
                          Open report
                        </Link>
                      ) : (
                        <span className="ink-count">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Recent Batch History */}
      <section style={{ marginTop: 40 }} aria-label="Recent batch history">
        <div className="ink-section-title">
          <h2>Recent batches</h2>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => void loadHistory()}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {loadingHistory ? (
          <p role="status" className="ink-note">
            Loading batch history…
          </p>
        ) : !history.length ? (
          <div className="ink-recent-empty">
            <Layers size={20} />
            <span>No saved batches yet. Queue up to 20 files above.</span>
          </div>
        ) : (
          <div className="ink-recent-grid">
            {history.map((b) => (
              <button
                key={b.id}
                type="button"
                className="ink-recent-card"
                onClick={() => setActiveBatch(b)}
                style={{ textAlign: "left" }}
              >
                <span className="ink-tag" data-tone="info">
                  {b.status}
                </span>
                <h3>{b.title}</h3>
                <span className="ink-count">
                  {b.summary.completed}/{b.summary.total} docs ·{" "}
                  {new Date(b.createdAt).toLocaleDateString()}
                </span>
                <div>
                  <span className="ink-count">
                    Mean signal:{" "}
                    {b.summary.avgAiScore !== null
                      ? `${Math.round(b.summary.avgAiScore)}/100`
                      : "—"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
