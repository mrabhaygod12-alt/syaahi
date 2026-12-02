"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  Layers,
  LoaderCircle,
  Plus,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import {
  importInkFile,
  listInkReports,
  listOwnedDocuments,
  listOwnedLessons,
  runInkAnalysis,
  setPendingBatchFiles,
  type OwnedDocumentOption,
  type OwnedLessonOption,
} from "./client";
import { InkDialog, InkPaperArt } from "./InkUI";
import InkTermsConsent from "./InkTermsConsent";
import type {
  AiBand,
  DialectProfile,
  DocumentExtractionMeta,
  InkSummary,
} from "./types";
import { useInkSearch } from "./InkAccess";
import { normalise, wordCount } from "@/lib/ink/text";

const DRAFT_STORAGE_KEY = "syaahi:ink:composer-draft:v1";
const MIN_CHARS = 200;
const MAX_CHARS = 120000;
const MAX_PDF_DOCX_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 500_000;
const MAX_BATCH_FILES = 20;
const ACCEPTED_EXT_RE = /\.(pdf|docx|txt|md|tex)$/i;
const TEXT_EXT_RE = /\.(txt|md|tex)$/i;

const DIALECT_OPTIONS: Array<{ value: DialectProfile; label: string }> = [
  { value: "auto", label: "Auto-detect" },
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

interface SavedDraftState {
  title?: string;
  text?: string;
  filename?: string;
  dialect?: DialectProfile;
  referenceText?: string;
  attached?: string[];
  lessonIds?: string[];
  useIndex?: boolean;
  verifyScholarly?: boolean;
  allowWeb?: boolean;
  allowResearch?: boolean;
  useLlmForensic?: boolean;
  allowExternalDetection?: boolean;
  externalAiConsent?: boolean;
  savedAt?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateSingleFile(file: File): string | null {
  if (!ACCEPTED_EXT_RE.test(file.name)) {
    return `${file.name}: choose a PDF, DOCX, TXT, Markdown, or LaTeX file.`;
  }
  if (TEXT_EXT_RE.test(file.name)) {
    if (file.size > MAX_TEXT_BYTES) {
      return `${file.name}: text files (TXT, MD, TEX) must be under 500 KB.`;
    }
  } else if (file.size > MAX_PDF_DOCX_BYTES) {
    return `${file.name}: PDF and DOCX files must be under 10 MB.`;
  }
  return null;
}

export default function InkComposer() {
  const router = useRouter();
  const searchConfigured = useInkSearch();

  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [fileMeta, setFileMeta] = useState<DocumentExtractionMeta | null>(null);
  const [dialect, setDialect] = useState<DialectProfile>("auto");
  const [referenceText, setReferenceText] = useState("");
  const [allowWeb, setAllowWeb] = useState(false);
  const [useIndex, setUseIndex] = useState(true);
  const [verifyScholarly, setVerifyScholarly] = useState(false);
  const [allowResearch, setAllowResearch] = useState(false);
  const [useLlmForensic, setUseLlmForensic] = useState(false);
  const [allowExternalDetection, setAllowExternalDetection] = useState(false);
  const [externalAiConsent, setExternalAiConsent] = useState(false);

  const [busy, setBusy] = useState<"import" | "scan" | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsRefreshKey, setTermsRefreshKey] = useState(0);
  const [scanElapsed, setScanElapsed] = useState(0);
  const [error, setError] = useState("");
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const [documents, setDocuments] = useState<OwnedDocumentOption[]>([]);
  const [lessons, setLessons] = useState<OwnedLessonOption[]>([]);
  const [attached, setAttached] = useState<string[]>([]);
  const [lessonIds, setLessonIds] = useState<string[]>([]);

  const [recent, setRecent] = useState<InkSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);

  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<File | null>(null);
  const [queuedBatchFiles, setQueuedBatchFiles] = useState<File[]>([]);

  const fileInput = useRef<HTMLInputElement>(null);
  const requestId = useRef("");

  const words = useMemo(() => wordCount(normalise(text)), [text]);
  const trimmedLength = text.trim().length;
  const rawLength = text.length;
  const isTooShort = trimmedLength > 0 && trimmedLength < MIN_CHARS;
  const isTooLong = rawLength > MAX_CHARS;
  const isLengthValid = trimmedLength >= MIN_CHARS && rawLength <= MAX_CHARS;
  const ready = isLengthValid && !busy && termsAccepted;

  // Hydrate autosaved local draft safely on client mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedDraftState;
        if (typeof parsed.title === "string") setTitle(parsed.title);
        if (typeof parsed.text === "string") setText(parsed.text);
        if (typeof parsed.filename === "string") setFilename(parsed.filename);
        if (
          parsed.dialect &&
          DIALECT_OPTIONS.some((opt) => opt.value === parsed.dialect)
        ) {
          setDialect(parsed.dialect);
        }
        if (typeof parsed.referenceText === "string")
          setReferenceText(parsed.referenceText);
        if (Array.isArray(parsed.attached))
          setAttached(
            parsed.attached.filter((x): x is string => typeof x === "string"),
          );
        if (Array.isArray(parsed.lessonIds))
          setLessonIds(
            parsed.lessonIds.filter((x): x is string => typeof x === "string"),
          );
        if (typeof parsed.useIndex === "boolean") setUseIndex(parsed.useIndex);
        if (typeof parsed.verifyScholarly === "boolean")
          setVerifyScholarly(parsed.verifyScholarly);
        if (typeof parsed.allowWeb === "boolean") setAllowWeb(parsed.allowWeb);
        if (typeof parsed.allowResearch === "boolean")
          setAllowResearch(parsed.allowResearch);
        // Older drafts stored `useLlmForensic: true` as a UI default, not as
        // consent. Only restore external processing when the new consent marker
        // was saved by an explicit user choice.
        if (parsed.externalAiConsent === true) {
          setExternalAiConsent(true);
          if (typeof parsed.useLlmForensic === "boolean")
            setUseLlmForensic(parsed.useLlmForensic);
          if (typeof parsed.allowExternalDetection === "boolean")
            setAllowExternalDetection(parsed.allowExternalDetection);
        }
        if (typeof parsed.savedAt === "string") setSavedAt(parsed.savedAt);
      }
    } catch {
      // Ignore corrupt or blocked localStorage
    } finally {
      setDraftHydrated(true);
    }
  }, []);

  // Debounced autosave to localStorage
  useEffect(() => {
    if (!draftHydrated) return;
    const timer = window.setTimeout(() => {
      try {
        if (!text && !title && !referenceText) {
          window.localStorage.removeItem(DRAFT_STORAGE_KEY);
          setSavedAt(null);
          return;
        }
        const now = new Date().toISOString();
        const payload: SavedDraftState = {
          title,
          text,
          filename,
          dialect,
          referenceText,
          attached,
          lessonIds,
          useIndex,
          verifyScholarly,
          allowWeb,
          allowResearch,
          useLlmForensic,
          allowExternalDetection,
          externalAiConsent,
          savedAt: now,
        };
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
        setSavedAt(now);
      } catch {
        // Storage full or disabled
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    title,
    text,
    filename,
    dialect,
    referenceText,
    attached,
    lessonIds,
    useIndex,
    verifyScholarly,
    allowWeb,
    allowResearch,
    useLlmForensic,
    allowExternalDetection,
    externalAiConsent,
  ]);

  // Fetch recent reports, uploaded study PDFs, and saved lessons
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    listInkReports({ limit: 3, sort: "recent" }, controller.signal)
      .then((res) => {
        if (active) setRecent(res.reports.slice(0, 3));
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setListError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    listOwnedDocuments(controller.signal).then((docs) => {
      if (active) setDocuments(docs);
    });

    listOwnedLessons(controller.signal).then((owned) => {
      if (active) setLessons(owned);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  // Reset idempotency requestId whenever scan inputs change
  useEffect(() => {
    requestId.current = "";
  }, [
    text,
    title,
    dialect,
    referenceText,
    allowWeb,
    attached,
    lessonIds,
    useIndex,
    verifyScholarly,
    allowResearch,
    useLlmForensic,
    allowExternalDetection,
  ]);

  // Show elapsed wall-clock time only; the browser cannot observe server
  // pipeline stages, so it must not simulate completed steps.
  useEffect(() => {
    if (busy !== "scan") {
      setScanElapsed(0);
      return;
    }
    const startedAt = Date.now();
    setScanElapsed(0);
    const timer = window.setInterval(
      () => setScanElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [busy]);

  function clearDraft() {
    setTitle("");
    setText("");
    setFilename("");
    setFileMeta(null);
    setQueuedBatchFiles([]);
    setError("");
    setSavedAt(null);
    requestId.current = "";
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  async function importFile(file?: File, replace = false) {
    if (!file || busy) return;
    const validationError = validateSingleFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (text.trim() && !replace) {
      setPending(file);
      return;
    }
    setPending(null);
    setQueuedBatchFiles([]);
    setBusy("import");
    setError("");
    try {
      const data = await importInkFile(file);
      setText(data.text);
      setFilename(data.name);
      setFileMeta(data.meta || null);
      setTitle(data.name.replace(/\.[^.]+$/, ""));
    } catch (e) {
      if ((e as { code?: string }).code === "INK_TERMS_REQUIRED") {
        setTermsAccepted(false);
        setTermsRefreshKey((value) => value + 1);
      }
      setError(
        e instanceof Error
          ? e.message
          : "Import failed. Your existing draft is unchanged.",
      );
    } finally {
      setBusy(null);
    }
  }

  function handleIncomingFiles(fileList: FileList | File[] | null) {
    if (!fileList || busy) return;
    const list = Array.from(fileList);
    if (!list.length) return;

    if (list.length === 1) {
      void importFile(list[0]);
      return;
    }

    const valid: File[] = [];
    const invalidReasons: string[] = [];
    for (const f of list.slice(0, MAX_BATCH_FILES)) {
      const err = validateSingleFile(f);
      if (err) invalidReasons.push(err);
      else valid.push(f);
    }
    if (list.length > MAX_BATCH_FILES) {
      invalidReasons.push(
        `Only the first ${MAX_BATCH_FILES} files were staged for batch processing.`,
      );
    }

    if (valid.length >= 2) {
      setQueuedBatchFiles(valid);
      setError(invalidReasons.length ? invalidReasons[0] : "");
    } else if (valid.length === 1) {
      setError(
        invalidReasons.length
          ? `${invalidReasons[0]} Importing the 1 valid file into the editor instead.`
          : "",
      );
      void importFile(valid[0]);
    } else {
      setQueuedBatchFiles([]);
      setError(
        invalidReasons[0] ||
          "Choose PDF, DOCX, TXT, Markdown, or LaTeX documents.",
      );
    }
  }

  function sendFilesToBatch() {
    if (queuedBatchFiles.length < 2) return;
    setPendingBatchFiles(queuedBatchFiles);
    router.push("/ink/batch");
  }

  async function run() {
    if (!ready) return;
    setBusy("scan");
    setError("");
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try {
      const result = await runInkAnalysis({
        title,
        text,
        dialect,
        lessonIds,
        sourceIds: attached,
        referenceText,
        useIndex,
        allowWeb: searchConfigured ? allowWeb : false,
        verifyScholarly,
        allowResearch,
        useLlmForensic,
        allowExternalDetection,
        documentMeta: fileMeta || undefined,
        requestId: requestId.current,
      });
      try {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // Ignore
      }
      router.push(`/ink/report/${result.report.id}`);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Check failed. Your draft is unchanged.",
      );
      setBusy(null);
    }
  }

  const comparisonCount =
    attached.length + lessonIds.length + (referenceText.trim() ? 1 : 0);

  return (
    <div className="ink-page ink-page--wide">
      <InkTermsConsent
        onAcceptedChange={setTermsAccepted}
        refreshKey={termsRefreshKey}
      />
      <div className="ink-lead ink-composer-lead" data-ink-reveal>
        <div>
          <p className="ink-kicker">
            <span aria-hidden="true" /> SCAN STUDIO
          </p>
          <h1>
            Good ideas.
            <br />
            <span>Your words.</span>
          </h1>
          <p>
            Review writing-pattern signals, compare the sources you select,
            check citation details, and export a clear report.
          </p>
        </div>
        <div className="ink-process" aria-label="Workflow">
          <span className="is-current">
            <b>01</b> Upload
          </span>
          <i aria-hidden="true" />
          <span>
            <b>02</b> Forensics
          </span>
          <i aria-hidden="true" />
          <span>
            <b>03</b> Dossier
          </span>
        </div>
      </div>

      <div className="ink-studio-grid" data-ink-reveal>
        <section
          className="ink-upload-card"
          aria-label="Submit a draft"
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleIncomingFiles(e.dataTransfer.files);
          }}
        >
          <div className="ink-section-head">
            <span>
              <FileText size={18} aria-hidden="true" /> Your document
            </span>
            <span className="ink-tag">PDF · DOCX · TXT · MD · TEX</span>
          </div>

          <input
            ref={fileInput}
            id="ink-file"
            className="ink-visually-hidden"
            type="file"
            multiple
            aria-label="Import a paper or chapter"
            accept=".pdf,.docx,.txt,.md,.tex"
            disabled={!!busy}
            onChange={(e) => {
              handleIncomingFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {queuedBatchFiles.length >= 2 && (
            <div className="ink-dropzone-multi" role="region" aria-label="Multiple files staged for batch">
              <div className="ink-dropzone-multi-head">
                <div>
                  <h2>
                    {queuedBatchFiles.length} documents ready for Batch Queue
                  </h2>
                  <p>
                    Single Scan Studio checks one document at a time. Forward
                    all {queuedBatchFiles.length} files directly into a cohort
                    batch job.
                  </p>
                </div>
                <span className="ink-tag" data-tone="info">
                  <Layers size={13} aria-hidden="true" />{" "}
                  {queuedBatchFiles.length} files
                </span>
              </div>
              <ul>
                {queuedBatchFiles.map((f, idx) => (
                  <li key={`${f.name}-${idx}`}>
                    <span>{f.name}</span>
                    <span className="ink-count">{formatBytes(f.size)}</span>
                  </li>
                ))}
              </ul>
              <div className="ink-chip-row">
                <button
                  type="button"
                  className="ink-btn"
                  onClick={sendFilesToBatch}
                >
                  <Layers size={16} aria-hidden="true" /> Send{" "}
                  {queuedBatchFiles.length} files to Batch Queue{" "}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ink-btn ink-btn--ghost"
                  onClick={() => void importFile(queuedBatchFiles[0])}
                >
                  Check first file only
                </button>
                <button
                  type="button"
                  className="ink-clear-btn"
                  onClick={() => setQueuedBatchFiles([])}
                >
                  Clear batch selection
                </button>
              </div>
            </div>
          )}

          {!text ? (
            <div className={`ink-dropzone${dragging ? " is-dragging" : ""}`}>
              <InkPaperArt scanning={busy === "import"} />
              <h2>
                {busy === "import"
                  ? "Reading your document…"
                  : "Drop 1 document here, or 2+ for Batch Queue"}
              </h2>
              <p>
                Research paper, book chapter, essay, or multiple cohort files.
              </p>
              <button
                type="button"
                className="ink-btn"
                disabled={!!busy}
                onClick={() => fileInput.current?.click()}
              >
                <UploadCloud size={18} aria-hidden="true" /> Upload document
              </button>
              <span className="ink-file-limits">
                PDF or DOCX up to 10 MB · TXT, MD, TEX up to 500 KB
              </span>
              <button
                type="button"
                className="ink-text-link"
                disabled={!!busy}
                onClick={() => setPasteOpen(true)}
              >
                Or paste your text <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="ink-loaded-document">
              <div className="ink-file-chip">
                <span className="ink-file-symbol" aria-hidden="true">
                  <FileText size={21} />
                </span>
                <div>
                  <strong>{filename || "Pasted draft"}</strong>
                  <small>{words.toLocaleString()} words</small>
                </div>
                <div className="ink-file-chip-actions">
                  <button
                    type="button"
                    className="ink-clear-btn"
                    disabled={!!busy}
                    onClick={clearDraft}
                    aria-label="Clear draft"
                  >
                    <RotateCcw size={14} aria-hidden="true" /> Clear draft
                  </button>
                  <button
                    type="button"
                    className="ink-icon-btn"
                    disabled={!!busy}
                    aria-label="Replace document"
                    onClick={() => fileInput.current?.click()}
                  >
                    <UploadCloud size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {fileMeta && (
                <div className="ink-meta-badges" aria-label="Document metadata">
                  <span className="ink-tag" data-tone="info">
                    {fileMeta.fileType.toUpperCase()}
                  </span>
                  {fileMeta.pageCount !== null && (
                    <span className="ink-tag">
                      {fileMeta.pageCount}{" "}
                      {fileMeta.pageCount === 1 ? "page" : "pages"}
                    </span>
                  )}
                  <span className="ink-tag">
                    {fileMeta.wordCount.toLocaleString()} extracted words
                  </span>
                  {fileMeta.encoding && (
                    <span className="ink-tag">
                      {fileMeta.encoding.toUpperCase()}
                    </span>
                  )}
                  {fileMeta.scriptProfile &&
                    fileMeta.scriptProfile.primaryScript !== "latin" && (
                      <span className="ink-tag" data-tone="info">
                        Script: {fileMeta.scriptProfile.primaryScript}
                      </span>
                    )}
                </div>
              )}

              {fileMeta?.warnings && fileMeta.warnings.length > 0 && (
                <div className="ink-banner" data-tone="warn" role="status">
                  {fileMeta.warnings.join(" ")}
                </div>
              )}

              <label htmlFor="ink-title" className="ink-label">
                Title
              </label>
              <input
                id="ink-title"
                className="ink-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                disabled={!!busy}
                placeholder="Untitled research paper"
              />

              <label htmlFor="ink-text" className="ink-label">
                Your text
              </label>
              <textarea
                id="ink-text"
                className="ink-textarea ink-document-editor"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={!!busy}
                spellCheck
                aria-describedby="ink-text-help"
              />

              <div className="ink-editor-bottom">
                <span id="ink-text-help" className="ink-count">
                  {rawLength.toLocaleString()} / 120,000 characters
                  {savedAt ? " · Saved locally" : ""}
                </span>
                {trimmedLength === 0 ? (
                  <span className="ink-tag">
                    Minimum {MIN_CHARS} characters
                  </span>
                ) : isTooShort ? (
                  <span className="ink-tag" data-tone="warn">
                    {MIN_CHARS - trimmedLength} more characters needed
                  </span>
                ) : isTooLong ? (
                  <span className="ink-tag" data-tone="bad">
                    Exceeds limit by{" "}
                    {(rawLength - MAX_CHARS).toLocaleString()} chars
                  </span>
                ) : (
                  <span className="ink-tag" data-tone="good">
                    <Check size={12} aria-hidden="true" /> Draft ready
                  </span>
                )}
              </div>

              {(isTooShort || isTooLong) && (
                <p
                  className="ink-banner"
                  data-tone={isTooLong ? "bad" : "warn"}
                  role="status"
                >
                  {isTooLong
                    ? `Your text is ${rawLength.toLocaleString()} characters. Shorten it below 120,000 characters or split sections across multiple checks.`
                    : `Add at least ${MIN_CHARS - trimmedLength} more characters (${MIN_CHARS} minimum) so the writing-pattern review has more context.`}
                </p>
              )}
            </div>
          )}

          <div className="ink-upload-footer">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>
              Private report. No public document repository or shared training.
            </span>
          </div>
        </section>

        <aside className="ink-scan-settings" aria-label="Check configuration">
          <div className="ink-settings-head">
            <span className="ink-icon-tile" aria-hidden="true">
              <ScanLine size={22} />
            </span>
            <h2>Review settings</h2>
            <p>Run text checks, then add sources if you need similarity matching.</p>
          </div>

          <div className="ink-scan-included">
            <span className="ink-scan-included-label">Checks in this report</span>
            <div className="ink-review-check-grid">
              <article className="ink-review-check">
                <span className="ink-review-check-icon" aria-hidden="true">
                  <ScanLine size={17} />
                </span>
                <span className="ink-review-check-copy">
                  <strong>Writing patterns</strong>
                  <small>Heuristic signals, not authorship proof</small>
                </span>
                <span className="ink-review-check-status">Included</span>
              </article>
              <article className="ink-review-check">
                <span className="ink-review-check-icon" aria-hidden="true">
                  <Layers size={17} />
                </span>
                <span className="ink-review-check-copy">
                  <strong>Source similarity</strong>
                  <small>Only sources available to this scan</small>
                </span>
                <span
                  className="ink-review-check-status"
                  data-optional={
                    comparisonCount === 0 && !useIndex ? "true" : undefined
                  }
                >
                  {comparisonCount > 0
                    ? `${comparisonCount} added`
                    : useIndex
                      ? "Index on"
                      : "Optional"}
                </span>
              </article>
              <article className="ink-review-check">
                <span className="ink-review-check-icon" aria-hidden="true">
                  <FileText size={17} />
                </span>
                <span className="ink-review-check-copy">
                  <strong>Citation structure</strong>
                  <small>Reference links and uncited claim candidates</small>
                </span>
                <span className="ink-review-check-status">Included</span>
              </article>
              <article className="ink-review-check">
                <span className="ink-review-check-icon" aria-hidden="true">
                  <ShieldCheck size={17} />
                </span>
                <span className="ink-review-check-copy">
                  <strong>Text integrity</strong>
                  <small>Unicode and formatting anomalies</small>
                </span>
                <span className="ink-review-check-status">Included</span>
              </article>
            </div>
            <p>
              Similarity is not a plagiarism verdict. Citation checks do not
              verify whether claims are true. AI Ink does not include human
              expert review or image-authorship detection.
            </p>
            <button
              type="button"
              className="ink-source-button ink-review-source-action"
              disabled={!!busy}
              onClick={() => setSourcesOpen(true)}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Manage comparison sources</span>
              <span className="ink-source-count">{comparisonCount}</span>
            </button>
          </div>

          <details className="ink-advanced-checks">
            <summary>
              <span>Advanced checks</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="ink-advanced-checks-body">
              <div className="ink-field-block">
                <label htmlFor="ink-dialect" className="ink-label">
                  Writing context
                </label>
                <div className="ink-select-wrap">
                  <select
                    id="ink-dialect"
                    className="ink-dialect-select"
                    value={dialect}
                    onChange={(e) => setDialect(e.target.value as DialectProfile)}
                    disabled={!!busy}
                  >
                    {DIALECT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </div>
                <p className="ink-small-print">
                  Context can affect style signals; it cannot establish who wrote a text.
                </p>
              </div>

              <label className="ink-web-toggle">
                <span>
                  <strong>Compare private source index</strong>
                  <small>Match against sources you indexed for your account</small>
                </span>
                <input
                  type="checkbox"
                  checked={useIndex}
                  onChange={(e) => setUseIndex(e.target.checked)}
                  disabled={!!busy}
                  aria-label="Compare private source index"
                />
              </label>

              <label className="ink-web-toggle">
                <span>
                  <strong>Verify reference DOIs</strong>
                  <small>Send DOI identifiers to Crossref and Scopus when configured</small>
                </span>
                <input
                  type="checkbox"
                  checked={verifyScholarly}
                  onChange={(e) => setVerifyScholarly(e.target.checked)}
                  disabled={!!busy}
                  aria-label="Verify DOI identifiers with Crossref and configured Scopus"
                />
              </label>

              <label className="ink-web-toggle">
                <span>
                  <strong>{searchConfigured ? "Search the web" : "Web search unavailable"}</strong>
                  <small>
                    {searchConfigured
                      ? "Send selected excerpts to the configured search provider"
                      : "No web search provider is configured on this server"}
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={allowWeb}
                  onChange={(e) => setAllowWeb(e.target.checked)}
                  disabled={!!busy || !searchConfigured}
                  aria-label="Allow selected excerpts to be sent to web search"
                />
              </label>

              <label className="ink-web-toggle">
                <span>
                  <strong>Discover research abstracts</strong>
                  <small>Send selected excerpts to OpenAlex and Crossref</small>
                </span>
                <input
                  type="checkbox"
                  checked={allowResearch}
                  onChange={(e) => setAllowResearch(e.target.checked)}
                  disabled={!!busy}
                  aria-label="Allow excerpt research with OpenAlex and Crossref"
                />
              </label>

              <label className="ink-web-toggle">
                <span>
                  <strong>External detector models</strong>
                  <small>Send the full draft to configured detector services. Off means local signals only.</small>
                </span>
                <input
                  type="checkbox"
                  checked={allowExternalDetection}
                  onChange={(e) => {
                    setExternalAiConsent(true);
                    setAllowExternalDetection(e.target.checked);
                  }}
                  disabled={!!busy}
                  aria-label="Allow the full draft to be sent to configured external detector services"
                />
              </label>

              <label className="ink-web-toggle">
                <span>
                  <strong>AI writing-pattern critique</strong>
                  <small>Send up to 5,500 characters to the configured AI provider; its AI-generated critique adds one low-weight heuristic signal, not human expert feedback</small>
                </span>
                <input
                  type="checkbox"
                  checked={useLlmForensic}
                  onChange={(e) => {
                    setExternalAiConsent(true);
                    setUseLlmForensic(e.target.checked);
                  }}
                  disabled={!!busy}
                  aria-label="Allow up to 5,500 characters to be sent to the configured AI provider for a qualitative critique that contributes one low-weight writing-pattern signal"
                />
              </label>
            </div>
          </details>

          <button
            type="button"
            className="ink-btn ink-btn--scan"
            disabled={!ready}
            onClick={() => void run()}
          >
            {busy ? (
              <LoaderCircle className="ink-spin" size={18} aria-hidden="true" />
            ) : (
              <ScanLine size={18} aria-hidden="true" />
            )}{" "}
            {busy === "scan"
              ? "Checking your draft…"
              : busy === "import"
                ? "Reading document…"
                : "Check this draft"}
            {!busy && <ArrowRight size={17} aria-hidden="true" />}
          </button>

          <p className="ink-small-print">
            200–120,000 characters. Authorship signals are uncertain evidence,
            not proof; no minimum wait is added to a completed scan.{" "}
            <Link href="/ink/how-it-works">See methodology</Link>
          </p>

          {text &&
            !referenceText.trim() &&
            !attached.length &&
            !lessonIds.length &&
            !allowWeb &&
            !allowResearch && (
              <p className="ink-inline-notice">
                {useIndex
                  ? "Your private index will be checked. The report shows which sources were compared."
                  : "Add a source to compare overlap. Without one, writing-pattern, integrity, and citation checks run."}
              </p>
            )}
        </aside>
      </div>

      {error && (
        <div className="ink-banner" data-tone="bad" role="alert">
          {error}
        </div>
      )}

      <section className="ink-recent-section" data-ink-reveal>
        <div className="ink-section-title">
          <h2>Recent documents</h2>
          <div className="ink-chip-row">
            <Link href="/ink/batch">
              <Layers size={15} aria-hidden="true" /> Batch queue
            </Link>
            <Link href="/ink/reports">
              All reports <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>

        {loading ? (
          <p role="status" className="ink-note">
            Loading your reports…
          </p>
        ) : listError ? (
          <p className="ink-note">
            Reports couldn’t load.{" "}
            <Link href="/ink/reports">Try the reports library.</Link>
          </p>
        ) : recent.length ? (
          <div className="ink-recent-grid">
            {recent.map((r) => (
              <Link
                className="ink-recent-card"
                key={r.id}
                href={`/ink/report/${r.id}`}
              >
                <span className="ink-file-symbol" aria-hidden="true">
                  <FileText size={21} />
                </span>
                <h3>{r.title}</h3>
                <span className="ink-count">
                  {r.words.toLocaleString()} words
                </span>
                <div>
                  <div className="ink-chip-row">
                    {r.aiBand && (
                      <span className="ink-band-pill" data-band={r.aiBand}>
                        {typeof r.aiScore === "number"
                          ? `${Math.round(r.aiScore)}/100 · ${BAND_LABELS[r.aiBand]}`
                          : BAND_LABELS[r.aiBand]}
                      </span>
                    )}
                    <span className="ink-tag" data-tone="info">
                      {r.sources
                        ? `${r.matched}% matched`
                        : "No sources compared"}
                    </span>
                  </div>
                  <ArrowRight size={17} aria-hidden="true" />
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="ink-recent-empty">
            <FolderOpen size={23} aria-hidden="true" />
            <span>Your first report will appear here.</span>
            <span className="ink-count">A fresh start.</span>
          </div>
        )}
      </section>

      <InkDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Paste your draft"
        wide
      >
        <label htmlFor="ink-paste-title" className="ink-label">
          Title
        </label>
        <input
          id="ink-paste-title"
          className="ink-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
          placeholder="Research paper title"
        />
        <label htmlFor="ink-paste-text" className="ink-label">
          Your text
        </label>
        <textarea
          id="ink-paste-text"
          className="ink-textarea"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFilename("");
            setFileMeta(null);
          }}
          placeholder="Paste at least 200 characters…"
        />
        <div className="ink-dialog-actions">
          <span className="ink-count">
            {words.toLocaleString()} words · {rawLength.toLocaleString()} chars
          </span>
          <button
            type="button"
            className="ink-btn"
            disabled={!text.trim()}
            onClick={() => setPasteOpen(false)}
          >
            Use this draft <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </InkDialog>

      <InkDialog
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        title="Comparison sources"
        wide
      >
        <p className="ink-note">
          Compare against a pasted passage, your uploaded study PDFs, or your
          saved lessons.
        </p>
        <label htmlFor="ink-reference" className="ink-label">
          Reference text to compare (optional)
        </label>
        <textarea
          id="ink-reference"
          className="ink-textarea"
          maxLength={60000}
          value={referenceText}
          onChange={(e) => setReferenceText(e.target.value)}
          placeholder="Paste the original source passage…"
        />

        {documents.length > 0 && (
          <>
            <h3 className="ink-h3">
              Uploaded study PDFs · {attached.length}/10 selected
            </h3>
            <div className="ink-library-options">
              {documents.map((d) => {
                const selected = attached.includes(d.id);
                return (
                  <button
                    type="button"
                    key={d.id}
                    aria-pressed={selected}
                    onClick={() =>
                      setAttached((v) =>
                        v.includes(d.id)
                          ? v.filter((x) => x !== d.id)
                          : v.length < 10
                            ? [...v, d.id]
                            : v,
                      )
                    }
                  >
                    <FileText size={17} aria-hidden="true" />
                    <span>{d.name}</span>
                    {selected ? (
                      <Check size={17} aria-hidden="true" />
                    ) : (
                      <Plus size={17} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {lessons.length > 0 && (
          <>
            <h3 className="ink-h3">
              Saved lessons · {lessonIds.length}/10 selected
            </h3>
            <div className="ink-library-options">
              {lessons.map((l) => {
                const selected = lessonIds.includes(l.id);
                return (
                  <button
                    type="button"
                    key={l.id}
                    aria-pressed={selected}
                    onClick={() =>
                      setLessonIds((v) =>
                        v.includes(l.id)
                          ? v.filter((x) => x !== l.id)
                          : v.length < 10
                            ? [...v, l.id]
                            : v,
                      )
                    }
                  >
                    <BookOpen size={17} aria-hidden="true" />
                    <span>
                      {l.title} ({l.done} pages)
                    </span>
                    {selected ? (
                      <Check size={17} aria-hidden="true" />
                    ) : (
                      <Plus size={17} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="ink-dialog-actions">
          <div className="ink-chip-row">
            <Link href="/ink/sources" className="ink-text-link">
              Manage private index
            </Link>
            <Link href="/dashboard?tab=sources" className="ink-text-link">
              Upload study PDF
            </Link>
          </div>
          <button
            type="button"
            className="ink-btn"
            onClick={() => setSourcesOpen(false)}
          >
            Done <Check size={16} aria-hidden="true" />
          </button>
        </div>
      </InkDialog>

      <InkDialog
        open={!!pending}
        onClose={() => setPending(null)}
        title="Replace your current draft?"
      >
        <p className="ink-note">
          The new document replaces this desk’s text. Saved reports stay in your
          reports library.
        </p>
        <div className="ink-dialog-actions">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={() => setPending(null)}
          >
            Keep current draft
          </button>
          <button
            type="button"
            className="ink-btn"
            onClick={() => void importFile(pending || undefined, true)}
          >
            Replace draft
          </button>
        </div>
      </InkDialog>

      <InkDialog
        open={busy === "scan"}
        onClose={() => {}}
        dismissible={false}
        title="Checking your document"
      >
        <div className="ink-scanning-state" aria-live="polite">
          <InkPaperArt scanning />
          <h3>Running AI &amp; source forensics</h3>
          <p role="status">
            Server checks are running · {scanElapsed < 60
              ? `${scanElapsed}s elapsed`
              : `${Math.floor(scanElapsed / 60)}m ${scanElapsed % 60}s elapsed`}
          </p>
          <p className="ink-scan-explainer">
            The scan finishes when the enabled checks return. Progress is not
            estimated or simulated.
          </p>

          <span className="ink-progress-track">
            <i />
          </span>
          <small>Your private report opens automatically when finished.</small>
        </div>
      </InkDialog>
    </div>
  );
}
