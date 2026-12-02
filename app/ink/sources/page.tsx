"use client";

import { useEffect, useRef, useState } from "react";
import {
  FileText,
  Plus,
  Trash2,
  UploadCloud,
  Search,
  ShieldCheck,
} from "lucide-react";
import { InkDialog } from "../InkUI";
import {
  addInkSource,
  deleteInkSource,
  importInkFile,
  importInkSourceUrl,
  listInkSources,
  type InkPrivateSourceSummary,
} from "../client";

const ACCEPTED_FILE_RE = /\.(pdf|docx|txt|md|tex)$/i;
const TEXT_FILE_RE = /\.(txt|md|tex)$/i;
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 500 * 1024;

export default function SourcesPage() {
  const [sources, setSources] = useState<InkPrivateSourceSummary[]>([]);
  const [pageError, setPageError] = useState("");
  const [addError, setAddError] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [remove, setRemove] = useState<InkPrivateSourceSummary | null>(null);
  const [query, setQuery] = useState("");
  const [url, setUrl] = useState("");
  const file = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    setPageError("");
    try {
      const res = await listInkSources();
      setSources(res.sources);
    } catch (e) {
      setPageError(
        e instanceof Error ? e.message : "Could not load private sources.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleImportUrl() {
    setBusy(true);
    setAddError("");
    try {
      await importInkSourceUrl(url);
      setOpen(false);
      setUrl("");
      await load();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : "Source import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportFile(f?: File) {
    if (!f) return;
    setAddError("");
    if (!ACCEPTED_FILE_RE.test(f.name)) {
      setAddError("Unsupported file type. Use PDF, DOCX, TXT, MD, or TEX.");
      return;
    }
    const isPlain = TEXT_FILE_RE.test(f.name);
    if (isPlain && f.size > MAX_TEXT_BYTES) {
      setAddError("Plain text files (.txt, .md, .tex) must be under 500 KB.");
      return;
    }
    if (f.size > MAX_DOC_BYTES) {
      setAddError("PDF and DOCX documents must be under 10 MB.");
      return;
    }
    if (f.size === 0) {
      setAddError("This file appears to be empty.");
      return;
    }

    setBusy(true);
    try {
      const data = await importInkFile(f);
      if (data.text.trim().length < 200) {
        throw Error("Source must contain at least 200 readable characters.");
      }
      if (data.text.length > 60000) {
        throw Error(
          "Split this source into sections under 60,000 characters.",
        );
      }
      setText(data.text);
      setTitle(data.name.replace(/\.[^.]+$/, "").slice(0, 160));
    } catch (e) {
      setAddError(e instanceof Error ? e.message : "Could not import source.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setAddError("");
    try {
      await addInkSource({ title, text });
      setOpen(false);
      setText("");
      setTitle("");
      await load();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : "Could not index source.");
    } finally {
      setBusy(false);
    }
  }

  function openAddDialog() {
    setAddError("");
    setDragging(false);
    setOpen(true);
  }

  function closeAddDialog() {
    if (busy) return;
    setOpen(false);
    setAddError("");
    setDragging(false);
  }

  function openRemoveDialog(source: InkPrivateSourceSummary) {
    setRemoveError("");
    setRemove(source);
  }

  function closeRemoveDialog() {
    if (busy) return;
    setRemove(null);
    setRemoveError("");
  }

  return (
    <div className="ink-page ink-page--wide">
      <div className="ink-lead ink-composer-lead" data-ink-reveal>
        <div>
          <p className="ink-kicker">PRIVATE SOURCE INDEX</p>
          <h1>
            Your research.
            <br />
            <span>Ready to compare.</span>
          </h1>
          <p>
            Keep papers, notes, and chapters as private comparison sources for
            exact and paraphrase checks.
          </p>
        </div>
        <button type="button" className="ink-btn" onClick={openAddDialog}>
          <Plus size={16} /> Add source
        </button>
      </div>

      <div className="ink-library-toolbar">
        <label className="ink-search-field">
          <Search size={16} />
          <input
            aria-label="Search indexed sources"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a source…"
          />
        </label>
        <span className="ink-count">{sources.length} / 20 sources</span>
      </div>

      {pageError && (
        <p className="ink-banner" data-tone="bad" role="alert">
          {pageError}
        </p>
      )}

      {loading ? (
        <p role="status">Loading your private index…</p>
      ) : !sources.length ? (
        <div className="ink-empty">
          <ShieldCheck size={30} />
          <strong>A private comparison shelf.</strong>Add only material you have
          permission to use. Your sources aren’t shared with other accounts.
        </div>
      ) : !sources.some((s) =>
          s.title.toLowerCase().includes(query.toLowerCase()),
        ) ? (
        <div className="ink-empty">
          <Search size={26} />
          <strong>No sources found.</strong>Try another title.
        </div>
      ) : (
        <div className="ink-recent-grid">
          {sources
            .filter((s) => s.title.toLowerCase().includes(query.toLowerCase()))
            .map((s) => (
              <article className="ink-recent-card" key={s.id}>
                <span className="ink-file-symbol">
                  <FileText size={21} />
                </span>
                <h3>{s.title}</h3>
                <span className="ink-count">
                  {s.words.toLocaleString()} words · Indexed
                </span>
                <div>
                  <span className="ink-tag" data-tone="good">
                    Private
                  </span>
                  <button
                    type="button"
                    className="ink-icon-btn"
                    style={{ minWidth: 44, minHeight: 44 }}
                    aria-label={`Remove ${s.title}`}
                    onClick={() => openRemoveDialog(s)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))}
        </div>
      )}

      <p className="ink-small-print">
        Up to 20 sources, 60,000 characters and 12,000 words each. Scan reports
        show how many indexed candidates were compared. Removing a source
        doesn’t alter existing report snapshots.
      </p>

      <InkDialog
        open={open}
        onClose={closeAddDialog}
        title="Add a private source"
        wide
      >
        <label className="ink-label" htmlFor="ink-source-url">
          Public article URL
        </label>
        <input
          id="ink-source-url"
          className="ink-input"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.org/research-article"
          disabled={busy}
        />
        <button
          type="button"
          className="ink-btn ink-btn--ghost"
          disabled={busy || !url.trim()}
          onClick={handleImportUrl}
          style={{ marginTop: 10 }}
        >
          Import permitted page
        </button>
        <p className="ink-small-print">
          Stores readable page text in your private index. Robots restrictions,
          sign-in, and paywalls are respected. Scholar, Scopus, and
          ScienceDirect require manual or licensed access.
        </p>

        <div
          className={`ink-dropzone${dragging ? " is-dragging" : ""}`}
          style={{ margin: "18px 0 8px", padding: "18px 16px" }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy) void handleImportFile(e.dataTransfer.files?.[0]);
          }}
        >
          <UploadCloud size={22} />
          <p style={{ margin: "8px 0 12px" }}>
            Drag and drop a source file here, or choose from your device
          </p>
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            disabled={busy}
            onClick={() => file.current?.click()}
          >
            <UploadCloud size={16} /> Import PDF / DOCX
          </button>
          <span className="ink-file-limits">
            PDF or DOCX up to 10 MB · TXT, MD, or TEX up to 500 KB
          </span>
        </div>

        <input
          ref={file}
          type="file"
          className="ink-visually-hidden"
          aria-label="Import index source"
          accept=".pdf,.docx,.txt,.md,.tex"
          onChange={(e) => {
            void handleImportFile(e.target.files?.[0]);
            e.target.value = "";
          }}
          disabled={busy}
        />

        <label htmlFor="ink-index-title">Source title</label>
        <input
          id="ink-index-title"
          className="ink-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
          disabled={busy}
        />
        <label htmlFor="ink-index-text">Source text</label>
        <textarea
          id="ink-index-text"
          className="ink-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={60000}
          disabled={busy}
          placeholder="Or paste a paper or chapter passage…"
        />
        {addError && (
          <p
            role="alert"
            className="ink-banner"
            data-tone="bad"
            style={{ marginTop: 12 }}
          >
            {addError}
          </p>
        )}
        <div className="ink-dialog-actions">
          <span className="ink-count">
            {text.length.toLocaleString()} / 60,000 characters
          </span>
          <button
            type="button"
            className="ink-btn"
            disabled={busy || text.trim().length < 200 || !title.trim()}
            onClick={save}
          >
            {busy ? "Preparing source…" : "Index source"}
          </button>
        </div>
      </InkDialog>

      <InkDialog
        open={!!remove}
        onClose={closeRemoveDialog}
        title="Remove this indexed source?"
        dismissible={!busy}
      >
        <p className="ink-note">
          The private source and its fingerprints will be deleted. Existing
          report excerpts stay with their reports.
        </p>
        {removeError && (
          <p role="alert" className="ink-banner" data-tone="bad">
            {removeError}
          </p>
        )}
        <div className="ink-dialog-actions">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            onClick={closeRemoveDialog}
            disabled={busy}
          >
            Keep source
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--danger"
            disabled={busy}
            onClick={async () => {
              if (!remove) return;
              setBusy(true);
              setRemoveError("");
              try {
                await deleteInkSource(remove.id);
                setRemove(null);
                await load();
              } catch (e) {
                setRemoveError(
                  e instanceof Error ? e.message : "Could not remove source.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Removing…" : "Delete indexed source"}
          </button>
        </div>
      </InkDialog>
    </div>
  );
}
