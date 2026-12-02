"use client";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyleKit } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import Placeholder from "@tiptap/extension-placeholder";
import { requestJson, ServiceRequestError } from "@/lib/http-client";
import {
  textDocument,
  documentText,
  normalizeDocument,
  type RichNode,
} from "@/lib/writing/document";
import type { Story } from "@/lib/writing/stories";
import StoryDocument from "./StoryDocument";
import WriterShell from "./writer/WriterShell";
import WriterRibbon from "./writer/WriterRibbon";
import {
  ParagraphIndent,
  ArticleDesign,
  Equation,
  Video,
  Contents,
} from "./writer/editor-extensions";
import { articleStyles, normalizeDesign } from "@/lib/writing/design";
import Modal from "./Modal";
import WriterDiscovery from "./writer/WriterDiscovery";
import WriterReview from "./writer/WriterReview";
import { DEFAULT_WRITER_VIEW, type WriterView } from "./writer/workspace-view";
import WriterRuler from "./writer/WriterRuler";
import "./writer/editor-workspace.css";
type WriterInkResult = {
  id: string;
  aiScore: number | null;
  aiBand: string;
  similarity: number;
  matchedWords: number;
  citationIssues: number;
  uncitedClaims: number;
  integrityFlags: number;
  creditsCharged?: number;
  checkedAt: string;
};

function formatWriterInkBand(band: string) {
  switch (band) {
    case "human-likely":
      return "Human-likely";
    case "uncertain":
      return "Uncertain";
    case "ai-likely":
      return "AI-likely";
    default:
      return "Insufficient";
  }
}

function StudioContent() {
  const [active, setActive] = useState<Story | null>(null),
    [title, setTitle] = useState(""),
    [summary, setSummary] = useState(""),
    [byline, setByline] = useState(""),
    [autoSave, setAutoSave] = useState(true),
    [view, updateView] = useState<WriterView>(DEFAULT_WRITER_VIEW),
    [reviewOpen, setReviewOpen] = useState(false),
    [canonicalUrl, setCanonicalUrl] = useState(""),
    [publishTime, setPublishTime] = useState(""),
    [tags, setTags] = useState("");
  const [document, setDocument] = useState<RichNode>(textDocument("")),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [paused, setPaused] = useState(false),
    [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [inkOpen, setInkOpen] = useState(false);
  const [inkBusy, setInkBusy] = useState(false);
  const [inkError, setInkError] = useState("");
  const [inkNeedsUpgrade, setInkNeedsUpgrade] = useState(false);
  const [inkResult, setInkResult] = useState<WriterInkResult | null>(null);
  const [pageWidth, setPageWidth] = useState(760);
  const [message, setMessage] = useState(""),
    [saveError, setSaveError] = useState(false),
    [preview, setPreview] = useState(false),
    [focus, setFocus] = useState(false),
    [tools, setTools] = useState(true),
    [dialog, setDialog] = useState<
      "image" | "publish" | "history" | "discovery" | "import" | null
    >(null),
    [file, setFile] = useState<File | null>(null),
    [alt, setAlt] = useState(""),
    [caption, setCaption] = useState("");
  const activeRef = useRef<Story | null>(null),
    saving = useRef(false),
    revision = useRef(0),
    initialized = useRef(false),
    readyDocument = useRef<RichNode | null>(null),
    newDraftId = useRef(""),
    imagePosition = useRef<{ from: number; to: number } | null>(null);
  const locked =
    !!active && !["draft", "changes_requested"].includes(active.status);
  function edited() {
    revision.current++;
    setDirty(true);
    setPaused(false);
    setSaveError(false);
    setMessage("Changes pending save.");
  }
  function setView(value: Partial<WriterView>) {
    if (value.navigation) {
      setReviewOpen(false);
      setInkOpen(false);
    }
    updateView((current) => ({ ...current, ...value }));
  }
  function openPreview() {
    setPreview(true);
    setReviewOpen(false);
    setInkOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false },
      }),
      Image,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TextStyleKit,
      Highlight.configure({ multicolor: true }),
      Subscript,
      Superscript,
      TableKit,
      Placeholder.configure({ placeholder: "Tell your story…" }),
      ParagraphIndent,
      ArticleDesign,
      Equation,
      Video,
      Contents,
    ],
    content: textDocument(""),
    editorProps: {
      attributes: {
        "aria-label": "Story editor",
        role: "textbox",
        "aria-multiline": "true",
        class: "writer-content",
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor }) => {
      if (!initialized.current) return;
      setDocument(editor.getJSON() as RichNode);
      edited();
    },
  });
  const load = () => {
    setLoadError("");
    const requestedId = new URLSearchParams(location.search).get("draft");
    requestJson(
      "/api/stories" +
        (requestedId ? `?id=${encodeURIComponent(requestedId)}` : ""),
    )
      .then(({ response, data }) => {
        if (!response.ok)
          throw new Error(data.error || "Unable to load draft.");
        const id = new URLSearchParams(location.search).get("draft");
        const story = id ? data.stories.find((s: Story) => s.id === id) : null;
        if (id && !story)
          throw new Error(
            "This draft could not be found. Open it from Your stories.",
          );
        activeRef.current = story;
        setActive(story);
        setTitle(story?.title || "");
        setSummary(story?.summary || "");
        setByline(story?.authorByline || "");
        setCanonicalUrl(story?.canonicalUrl || "");
        if (story?.requestedPublishAt) {
          const d = new Date(story.requestedPublishAt);
          setPublishTime(
            new Date(d.getTime() - d.getTimezoneOffset() * 60000)
              .toISOString()
              .slice(0, 16),
          );
        } else setPublishTime("");
        setTags(story?.tags.join(", ") || "");
        const nextDocument = story?.document || textDocument(story?.body || "");
        if (!story) {
          try {
            const saved = localStorage.getItem("syaahi-article-design");
            if (saved) nextDocument.attrs = normalizeDesign(JSON.parse(saved));
          } catch {
            /* Default design is optional. */
          }
        }
        readyDocument.current = nextDocument;
        setDocument(nextDocument);
        setLoaded(true);
      })
      .catch((e) => setLoadError(e.message));
  };
  useEffect(load, []);
  useEffect(() => {
    newDraftId.current = crypto.randomUUID();
    const savedWidth = Number(localStorage.getItem("syaahi-editor-width"));
    if ([640, 760, 960].includes(savedWidth)) setPageWidth(savedWidth);
  }, []);
  useEffect(() => {
    if (editor && loaded && !initialized.current) {
      editor.commands.setContent(readyDocument.current!, { emitUpdate: false });
      initialized.current = true;
    }
  }, [editor, loaded]);
  useEffect(() => {
    editor?.setEditable(
      loaded && !locked && !preview && !submitting && dialog !== "image",
      false,
    );
  }, [editor, loaded, locked, preview, submitting, dialog]);
  useEffect(() => {
    const protect = (e: BeforeUnloadEvent) => {
      if (dirty || saving.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  async function save(action: "save" | "submit") {
    if (saving.current || locked || !loaded) return;
    saving.current = true;
    setBusy(true);
    setSaveError(false);
    setMessage("Saving…");
    if (action === "submit") setSubmitting(true);
    const savingRevision = revision.current;
    let payload: Record<string, any> | null = null;
    try {
      payload = {
        id: activeRef.current?.id,
        draftId: activeRef.current ? undefined : newDraftId.current,
        expectedUpdatedAt: activeRef.current?.updatedAt,
        title: title.trim() || "Untitled story",
        summary,
        authorByline: byline,
        canonicalUrl,
        // Publication options cannot prevent saving the writer's text.
        requestedPublishAt:
          action === "submit"
            ? publishTime
              ? new Date(publishTime).toISOString()
              : null
            : undefined,
        document: normalizeDocument(editor?.getJSON() || document),
        body: "",
        tags: tags.split(","),
        action,
      };
      const { response, data } = await requestJson("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok)
        throw new ServiceRequestError(
          data.error || "Draft could not be saved.",
          response.status,
          data.requestId,
        );
      activeRef.current = data.story;
      setActive(data.story);
      setPaused(false);
      if (revision.current === savingRevision) setDirty(false);
      if (!new URLSearchParams(location.search).get("draft"))
        window.history.replaceState(null, "", `/write?draft=${data.story.id}`);
      setMessage(
        action === "submit"
          ? "Submitted for review. Your story remains private until approved."
          : revision.current === savingRevision
            ? "Saved to your account."
            : "Saving your latest changes next…",
      );
      if (action === "submit") setDialog(null);
    } catch (e) {
      // A POST can commit while its response is lost. Read to reconcile it;
      // never blindly replay a write or bypass another tab's conflict.
      if (
        e instanceof ServiceRequestError &&
        (e.status < 400 || e.status >= 500) &&
        payload
      ) {
        try {
          const recovered = await requestJson(
            `/api/stories?id=${encodeURIComponent(payload.id || payload.draftId)}`,
          );
          const story = recovered.data.stories?.[0] as Story | undefined;
          if (
            recovered.response.ok &&
            story &&
            story.title === payload.title &&
            JSON.stringify(story.document) ===
              JSON.stringify(payload.document) &&
            story.summary === payload.summary.trim() &&
            (story.authorByline || "") === payload.authorByline.trim() &&
            JSON.stringify(story.tags) ===
              JSON.stringify(
                [
                  ...new Set(
                    payload.tags
                      .map((t: string) => t.trim().toLowerCase())
                      .filter(Boolean),
                  ),
                ]
                  .slice(0, 5)
                  .map((t: any) => t.slice(0, 32)),
              ) &&
            (story.canonicalUrl || "") ===
              (payload.canonicalUrl.trim()
                ? new URL(payload.canonicalUrl.trim()).href
                : "") &&
            (action !== "submit" ||
              (story.requestedPublishAt || null) ===
                payload.requestedPublishAt) &&
            story.status === (action === "submit" ? "submitted" : "draft") &&
            story.updatedAt !== payload.expectedUpdatedAt
          ) {
            activeRef.current = story;
            setActive(story);
            setPaused(false);
            if (revision.current === savingRevision) setDirty(false);
            window.history.replaceState(null, "", `/write?draft=${story.id}`);
            setMessage(
              action === "submit"
                ? "Submitted for review. Your story remains private until approved."
                : "Saved to your account. Connection recovered.",
            );
            if (action === "submit") setDialog(null);
            return;
          }
        } catch {
          /* Leave the draft intact and offer an explicit retry. */
        }
      }
      setPaused(true);
      setSaveError(true);
      setMessage(
        e instanceof Error
          ? e.message
          : "Save failed. Your changes remain in the editor.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
      setSubmitting(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveRef.current("save");
      }
      if (event.key === "Escape" && preview) setPreview(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [preview]);
  useEffect(() => {
    editor?.setOptions({
      editorProps: {
        attributes: {
          class: "writer-content",
          "aria-label": "Story editor",
          spellcheck: String(view.spellcheck),
        },
      },
    });
  }, [editor, view.spellcheck]);
  useEffect(() => {
    if (
      !loaded ||
      paused ||
      !autoSave ||
      !dirty ||
      locked ||
      busy ||
      (!title.trim() && !documentText(document).trim())
    )
      return;
    const timer = setTimeout(() => void saveRef.current("save"), 4000);
    return () => clearTimeout(timer);
  }, [
    title,
    byline,
    autoSave,
    summary,
    canonicalUrl,
    publishTime,
    tags,
    document,
    dirty,
    locked,
    busy,
    paused,
    loaded,
  ]);
  async function insertImage() {
    if (!file || !alt.trim() || !editor) return;
    setBusy(true);
    saving.current = true;
    try {
      const form = new FormData();
      form.set("image", file);
      form.set("alt", alt);
      const { response, data } = await requestJson("/api/writing/images", {
        method: "POST",
        body: form,
      });
      if (!response.ok)
        throw new ServiceRequestError(
          data.error || "Image upload failed.",
          response.status,
          data.requestId,
        );
      editor
        .chain()
        .focus()
        .setTextSelection(imagePosition.current || editor.state.selection)
        .setImage({ src: data.url, alt: data.alt, title: caption.trim() })
        .run();
      setDialog(null);
      setFile(null);
      setAlt("");
      setCaption("");
    } catch (e) {
      setSaveError(true);
      setMessage(e instanceof Error ? e.message : "Image upload failed.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function openImage() {
    if (!editor || locked) return;
    const { from, to } = editor.state.selection;
    imagePosition.current = { from, to };
    setSaveError(false);
    setDialog("image");
  }
  function exportDraft() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            title,
            summary,
            authorByline: byline,
            document,
            tags: tags.split(","),
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `${title || "draft"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }
  async function runAiInkCheck() {
    if (!loaded || inkBusy) return;
    setPreview(false);
    setReviewOpen(false);
    setView({ navigation: false });
    setInkOpen(true);
    const currentDoc = normalizeDocument(editor?.getJSON() || document);
    const draftText = documentText(currentDoc).trim();
    if (draftText.length < 200) {
      setInkNeedsUpgrade(false);
      setInkError(
        `Write at least 200 characters before running an AI Ink check (${draftText.length}/200).`,
      );
      return;
    }
    setInkBusy(true);
    setInkError("");
    setInkNeedsUpgrade(false);
    try {
      const { response, data } = await requestJson("/api/ink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "analyse",
          title: title.trim() || "Untitled story",
          text: draftText.slice(0, 120000),
          dialect: "auto",
          allowResearch: false,
          verifyScholarly: false,
        }),
      });
      if (response.status === 401) {
        setInkError("Please sign in to run an AI Ink integrity check.");
        return;
      }
      if (response.status === 402) {
        setInkNeedsUpgrade(true);
        setInkError(
          data.error ||
            "AI Ink requires an active plan, a purchased pack, or at least 2 credits.",
        );
        return;
      }
      if (!response.ok || !data?.report?.id) {
        throw new Error(data.error || "AI Ink check could not be completed.");
      }
      const report = data.report;
      const summary = data.summary;
      setInkResult({
        id: String(report.id),
        aiScore:
          typeof report?.ai?.overallScore === "number"
            ? Math.round(report.ai.overallScore)
            : typeof summary?.aiScore === "number"
              ? Math.round(summary.aiScore)
              : null,
        aiBand: String(report?.ai?.band || summary?.aiBand || "insufficient"),
        similarity:
          typeof summary?.matched === "number"
            ? summary.matched
            : Math.round((report?.match?.coverage ?? 0) * 100),
        matchedWords: Number(report?.match?.matchedWords ?? 0),
        citationIssues: Array.isArray(report?.citations?.issues)
          ? report.citations.issues.length
          : 0,
        uncitedClaims: Array.isArray(report?.citations?.uncited)
          ? report.citations.uncited.length
          : 0,
        integrityFlags: Array.isArray(report?.integrity?.flags)
          ? report.integrity.flags.length
          : Number(summary?.integrityFlags ?? 0),
        creditsCharged:
          typeof data.creditsCharged === "number"
            ? data.creditsCharged
            : undefined,
        checkedAt: new Date().toISOString(),
      });
    } catch (e) {
      setInkError(
        e instanceof Error ? e.message : "AI Ink check could not be completed.",
      );
    } finally {
      setInkBusy(false);
    }
  }
  const words = documentText(document)
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (loadError)
    return (
      <div className="writer-gate">
        <h1>Your draft could not open.</h1>
        <p role="alert">{loadError}</p>
        <button className="btn light" onClick={load}>
          Try again
        </button>{" "}
        <a href="/writer/stories">Back to stories</a>
      </div>
    );
  return (
    <div
      className={`writer-studio${focus ? " focus-mode" : ""}${preview ? " reader-preview" : ""} layout-${view.layout}`}
    >
      <div className="writer-toolbar-stack">
        <div className="writer-editor-actions">
          <a href="/writer/stories">← Your stories</a>
          <label className="writer-autosave">
            <input
              type="checkbox"
              checked={autoSave}
              disabled={locked || !loaded}
              onChange={(e) => setAutoSave(e.target.checked)}
            />
            AutoSave <strong>{autoSave ? "On" : "Off"}</strong>
          </label>
          <span className="writer-save-status" role="status">
            {saveError
              ? "Save needs attention"
              : busy
                ? "Saving…"
                : dirty
                  ? "Unsaved changes"
                  : active
                    ? "Saved"
                    : "Private draft"}
          </span>
          <button
            className="writer-text-button"
            onClick={() => setTools(!tools)}
          >
            {tools ? "Hide tools" : "Show tools"}
          </button>
          <button
            className="writer-text-button"
            onClick={() => setFocus(!focus)}
          >
            {focus ? "Exit focus" : "Focus"}
          </button>
          <button
            className="btn light"
            aria-pressed={preview}
            disabled={!loaded}
            onClick={() => (preview ? setPreview(false) : openPreview())}
          >
            {preview ? "Back to editor" : "Preview"}
          </button>
          <button
            className="writer-text-button"
            disabled={!loaded || locked || busy}
            onClick={() => void save("save")}
          >
            Save draft
          </button>
          <button
            type="button"
            className="writer-text-button"
            disabled={!loaded || inkBusy}
            aria-pressed={inkOpen}
            onClick={() => void runAiInkCheck()}
          >
            {inkBusy ? "Checking AI Ink…" : "Run AI Ink Integrity Check"}
          </button>
          <button
            className="writer-text-button"
            disabled={!active || locked || busy || dirty || submitting}
            onClick={() => setDialog("discovery")}
          >
            Discovery
          </button>
          <button
            className="btn dark"
            disabled={busy || locked || !loaded || !title.trim()}
            onClick={() => setDialog("publish")}
          >
            Publish
          </button>
          <details className="writer-more">
            <summary aria-label="More story actions">•••</summary>
            <div>
              <button
                disabled={busy || locked || !loaded}
                onClick={() => void save("save")}
              >
                Save now
              </button>
              <button onClick={() => setDialog("history")}>
                Revision history
              </button>
              <button onClick={exportDraft}>Download draft</button>
              <button
                disabled={!!active || busy || !loaded}
                onClick={() => setDialog("import")}
              >
                Import draft
              </button>
              <button onClick={() => window.print()}>Print / Save PDF</button>
            </div>
          </details>
        </div>
        {tools && (
          <div hidden={preview}>
            <WriterRibbon
              editor={editor}
              disabled={!loaded || busy || locked}
              image={openImage}
              history={() => setDialog("history")}
              preview={openPreview}
              focus={() => setFocus(!focus)}
              message={setMessage}
              view={view}
              setView={setView}
              review={() => {
                setReviewOpen(!reviewOpen);
                setInkOpen(false);
                setView({ navigation: false });
              }}
            />
          </div>
        )}
      </div>
      {preview && (
        <div className="writer-preview-banner" role="status">
          <div>
            <span className="writer-kicker">READER PREVIEW</span>
            <p>Your story, as a reader sees it. This preview is private.</p>
          </div>
          <span>
            {words} words · {Math.max(1, Math.ceil(words / 220))} min read
          </span>
        </div>
      )}
      {!preview && !focus && view.ruler && (
        <WriterRuler
          editor={editor}
          disabled={!loaded || locked || busy}
          width={pageWidth}
          onWidth={(width) => {
            setPageWidth(width);
            localStorage.setItem("syaahi-editor-width", String(width));
          }}
        />
      )}
      <div
        className={`writer-document-workspace${!preview && (view.navigation || reviewOpen || inkOpen) ? " with-inspector" : ""}`}
      >
        {!preview && view.navigation && (
          <aside className="writer-inspector" aria-label="Document navigation">
            <div className="writer-inspector-heading">
              <h2>Outline</h2>
              <button
                aria-label="Close navigation pane"
                onClick={() => setView({ navigation: false })}
              >
                ×
              </button>
            </div>
            <p className="writer-fine-print">
              Jump to a section in your story.
            </p>
            <ol>
              {(document.content || []).map(
                (node, index) =>
                  node.type === "heading" && (
                    <li key={index}>
                      <button
                        onClick={() => {
                          let position = 0;
                          editor?.state.doc.forEach((_node, offset, i) => {
                            if (i === index) position = offset + 1;
                          });
                          editor
                            ?.chain()
                            .focus()
                            .setTextSelection(position)
                            .scrollIntoView()
                            .run();
                        }}
                      >
                        {documentText(node)}
                      </button>
                    </li>
                  ),
              )}
            </ol>
            {!(document.content || []).some((n) => n.type === "heading") && (
              <p>Add a heading using Home → Heading 2 or Heading 3.</p>
            )}
          </aside>
        )}
        {!preview && reviewOpen && (
          <WriterReview
            title={title}
            document={document}
            editor={editor}
            close={() => setReviewOpen(false)}
          />
        )}
        {!preview && inkOpen && (
          <aside
            className="writer-inspector"
            aria-label="AI Ink integrity check"
          >
            <div className="writer-inspector-heading">
              <div>
                <span className="writer-kicker">AI INK 3.0</span>
                <h2>Integrity check</h2>
              </div>
              <button
                type="button"
                aria-label="Close AI Ink panel"
                onClick={() => setInkOpen(false)}
              >
                ×
              </button>
            </div>
            <p className="writer-fine-print">
              Scan your draft across workspaces for AI authorship signals,
              similarity, citation completeness, and character integrity before
              submitting for editorial review.
            </p>
            <button
              type="button"
              disabled={!loaded || inkBusy}
              onClick={() => void runAiInkCheck()}
              style={{
                background: "var(--w-green)",
                color: "#fff",
                borderRadius: 6,
                padding: "10px 14px",
                width: "100%",
                textAlign: "center",
                fontWeight: 600,
                cursor: !loaded || inkBusy ? "wait" : "pointer",
                marginBottom: 12,
              }}
            >
              {inkBusy
                ? "Running AI Ink check…"
                : inkResult
                  ? "Re-run AI Ink Check"
                  : "Run AI Ink Integrity Check"}
            </button>
            {inkError && (
              <div role="alert" style={{ marginBottom: 12 }}>
                <p
                  className="writer-fine-print"
                  style={{ color: "#9a3e32", margin: "0 0 8px" }}
                >
                  {inkError}
                </p>
                {inkNeedsUpgrade && (
                  <a className="btn light" href="/pricing">
                    View plans & credits ↗
                  </a>
                )}
              </div>
            )}
            {inkResult && (
              <>
                <div className="writer-review-counts">
                  <span>
                    <strong>
                      {inkResult.aiScore !== null
                        ? `${inkResult.aiScore}%`
                        : "N/A"}
                    </strong>
                    AI ({formatWriterInkBand(inkResult.aiBand)})
                  </span>
                  <span>
                    <strong>{inkResult.similarity}%</strong>
                    Similarity ({inkResult.matchedWords}w)
                  </span>
                  <span>
                    <strong>
                      {inkResult.citationIssues + inkResult.uncitedClaims}
                    </strong>
                    Citation notices
                  </span>
                  <span>
                    <strong>{inkResult.integrityFlags}</strong>
                    Integrity flags
                  </span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gap: 8,
                    marginTop: 14,
                    marginBottom: 12,
                  }}
                >
                  <a
                    className="btn light"
                    href={`/ink/report/${encodeURIComponent(inkResult.id)}`}
                  >
                    Open full AI Ink report ↗
                  </a>
                  <a className="btn light" href="/ink">
                    Open AI Ink Studio
                  </a>
                </div>
                <p className="writer-fine-print">
                  Checked {new Date(inkResult.checkedAt).toLocaleTimeString()}
                  {inkResult.creditsCharged
                    ? ` · ${inkResult.creditsCharged} credits used`
                    : ""}
                  . Advisory forensic signals only.
                </p>
              </>
            )}
          </aside>
        )}
        <article
          className={`writer-canvas article-design${view.grid && !preview ? " show-grid" : ""} theme-${normalizeDesign(document.attrs).theme} border-${normalizeDesign(document.attrs).pageBorder}`}
          style={
            {
              ...articleStyles(document.attrs),
              maxWidth: view.layout === "web" && !preview ? 1040 : pageWidth,
              "--writer-zoom": String(view.zoom / 100),
            } as React.CSSProperties
          }
        >
          {!locked && !preview && loaded && (
            <details className="writer-block-insert">
              <summary aria-label="Add story element">+</summary>
              <div>
                <button
                  disabled={busy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={openImage}
                >
                  Image
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    editor?.chain().focus().setHorizontalRule().run()
                  }
                >
                  Divider
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    editor?.chain().focus().toggleCodeBlock().run()
                  }
                >
                  Code block
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    editor
                      ?.chain()
                      .focus()
                      .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                      .run()
                  }
                >
                  Table
                </button>
              </div>
            </details>
          )}
          {preview ? (
            <>
              <h1 className="writer-preview-title">
                {title || "Untitled story"}
              </h1>
              <p className="writer-preview-byline">
                {byline || active?.authorName || "Your byline"} · Private
                reading preview
              </p>
            </>
          ) : (
            <>
              <label className="sr-only" htmlFor="story-title">
                Story title
              </label>
              <textarea
                id="story-title"
                className="writer-title"
                placeholder="Title"
                rows={2}
                value={title}
                maxLength={140}
                disabled={!loaded || locked || submitting}
                onChange={(e) => {
                  setTitle(e.target.value);
                  edited();
                }}
              />
            </>
          )}
          {active?.revisionOf && (
            <p className="writer-review-note">
              Private revision · Your original article stays unchanged until
              this revision passes editorial review.
            </p>
          )}
          {locked && (
            <p className="writer-review-note">
              {active?.status === "published"
                ? "This story is published."
                : active?.status === "scheduled"
                  ? `Approved and scheduled for ${new Date(active.scheduledFor!).toLocaleString()}.`
                  : active?.status === "unpublished"
                    ? "This article is unpublished. Start a private revision from Your stories to republish it."
                    : active?.status === "archived"
                      ? "This revision has been approved and applied to its original article."
                      : active?.status === "removed"
                        ? "This article was removed by moderation."
                        : "This story is awaiting editorial review."}{" "}
              {active?.slug &&
                ["published", "archived"].includes(active.status) && (
                  <a href={`/guides/${active.slug}`}>Read published story ↗</a>
                )}
            </p>
          )}
          {preview ? (
            <>
              <p className="writer-preview-summary">{summary}</p>
              <StoryDocument document={document} fallback="" embedded />
            </>
          ) : (
            <EditorContent editor={editor} />
          )}
          {!loaded && <p role="status">Opening your draft…</p>}
          {active?.reviewNote && (
            <p className="writer-review-note">
              <strong>Editorial feedback:</strong> {active.reviewNote}
            </p>
          )}
        </article>
      </div>
      <div className="writer-editor-status">
        <span>
          {words} words · {Math.max(1, Math.ceil(words / 220))} min read ·{" "}
          {view.zoom}%
        </span>
        <p role={saveError ? "alert" : "status"}>
          {message || "Private until you submit for publication."}
        </p>
        {paused && (
          <button disabled={busy} onClick={() => void save("save")}>
            Retry save
          </button>
        )}
      </div>
      {dialog === "discovery" && active && (
        <Modal
          title="Story discovery"
          wide
          onClose={() => {
            if (!submitting) setDialog(null);
          }}
        >
          <WriterDiscovery
            story={active}
            ready={!busy && !dirty && !locked}
            onBusy={setSubmitting}
            onApply={(story) => {
              activeRef.current = story;
              setActive(story);
              setMessage("Approved search metadata saved.");
            }}
          />
        </Modal>
      )}
      {dialog === "import" && (
        <Modal title="Import draft" onClose={() => setDialog(null)}>
          <h2>Continue from a saved draft.</h2>
          <p className="writer-fine-print">
            Import a Syaahi draft JSON into this new story. Existing stories
            keep their ownership and review history.
          </p>
          <label className="writer-import-file">
            Draft JSON (up to 1 MB)
            <input
              aria-label="Import article draft"
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const selected = e.target.files?.[0];
                if (!selected || active || busy) return;
                try {
                  if (selected.size > 1024 * 1024)
                    throw new Error("Choose a draft under 1 MB.");
                  const data = JSON.parse(await selected.text());
                  if (
                    !data ||
                    typeof data.title !== "string" ||
                    data.title.length > 140 ||
                    typeof data.summary !== "string" ||
                    data.summary.length > 320 ||
                    (data.authorByline !== undefined &&
                      (typeof data.authorByline !== "string" ||
                        data.authorByline.length > 80 ||
                        /[<>\r\n]/.test(data.authorByline))) ||
                    !Array.isArray(data.tags) ||
                    data.tags.some((tag: unknown) => typeof tag !== "string")
                  )
                    throw new Error(
                      "Use a valid Syaahi draft with title, summary, document and topics.",
                    );
                  const next = normalizeDocument(data.document);
                  if (
                    dirty &&
                    !window.confirm(
                      "Replace the unsaved text in this new draft with the imported article?",
                    )
                  )
                    return;
                  setTitle(data.title);
                  setSummary(data.summary);
                  setByline(data.authorByline || "");
                  setTags(data.tags.slice(0, 5).join(", "));
                  setDocument(next);
                  editor?.commands.setContent(next, { emitUpdate: false });
                  edited();
                  setDialog(null);
                  setMessage(
                    "Draft imported. AutoSave will save it to your account.",
                  );
                } catch (error) {
                  setSaveError(true);
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : "This draft could not be imported.",
                  );
                } finally {
                  e.target.value = "";
                }
              }}
            />
          </label>
          {saveError && <p role="alert">{message}</p>}
        </Modal>
      )}
      {dialog === "publish" && (
        <Modal
          title="Publish your story"
          wide
          onClose={() => {
            if (!busy) setDialog(null);
          }}
        >
          <form
            className="writer-publish-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save("submit");
            }}
          >
            <div>
              <p className="writer-kicker">YOUR STORY, READY FOR READERS</p>
              <h2>Publish your story</h2>
              <div className="writer-publish-preview">
                <h3>{title}</h3>
                <p>{summary || "Add a summary that makes readers curious."}</p>
                <span>
                  {words} words · {Math.max(1, Math.ceil(words / 220))} min read
                </span>
              </div>
            </div>
            <div>
              <label>
                Author byline (optional)
                <input
                  aria-label="Author byline"
                  value={byline}
                  maxLength={80}
                  disabled={busy}
                  placeholder={active?.authorName || "Your writer profile name"}
                  onChange={(e) => {
                    setByline(e.target.value);
                    edited();
                  }}
                />
                <small>
                  Credit for this article. Leave empty to use your writer
                  profile name. Your account keeps ownership.
                </small>
              </label>
              <label>
                Story preview summary
                <textarea
                  id="story-summary"
                  value={summary}
                  maxLength={320}
                  rows={4}
                  disabled={busy}
                  onChange={(e) => {
                    setSummary(e.target.value);
                    edited();
                  }}
                />
                <small>{summary.length}/320</small>
              </label>
              <label>
                Original article / canonical URL (optional)
                <input
                  type="url"
                  placeholder="https://your-site.example/original-article"
                  maxLength={2000}
                  value={canonicalUrl}
                  onChange={(e) => {
                    setCanonicalUrl(e.target.value);
                    edited();
                  }}
                />
                <small>
                  Use this when cross-posting an article you own. The public
                  page points search engines to that original URL.
                </small>
              </label>
              <label>
                Topics (up to five)
                <input
                  value={tags}
                  maxLength={180}
                  placeholder="Technology, learning, personal growth"
                  disabled={busy}
                  onChange={(e) => {
                    setTags(e.target.value);
                    edited();
                  }}
                />
              </label>
              <p className="writer-fine-print">
                Syaahi reviews submissions before publication. Your story and
                images stay private until an editor approves them. After
                submission, editing is paused during review.
              </p>
              <div
                style={{
                  padding: "12px 14px",
                  border: "1px solid var(--w-line)",
                  borderRadius: 8,
                  marginBottom: 14,
                  display: "grid",
                  gap: 8,
                }}
              >
                <span className="writer-kicker">PRE-SUBMISSION AI INK CHECK</span>
                {inkResult ? (
                  <>
                    <p className="writer-fine-print" style={{ margin: 0 }}>
                      Last scan:{" "}
                      <strong>
                        {inkResult.aiScore !== null
                          ? `${inkResult.aiScore}% AI`
                          : "N/A"}{" "}
                        ({formatWriterInkBand(inkResult.aiBand)})
                      </strong>{" "}
                      · <strong>{inkResult.similarity}% similarity</strong> ·{" "}
                      {inkResult.integrityFlags} integrity flag
                      {inkResult.integrityFlags === 1 ? "" : "s"}.
                    </p>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <a
                        className="btn light"
                        href={`/ink/report/${encodeURIComponent(inkResult.id)}`}
                      >
                        Open AI Ink report ↗
                      </a>
                      <button
                        type="button"
                        className="btn light"
                        disabled={inkBusy}
                        onClick={() => {
                          setDialog(null);
                          void runAiInkCheck();
                        }}
                      >
                        Re-run check
                      </button>
                    </div>
                  </>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <p className="writer-fine-print" style={{ margin: 0 }}>
                      Optional: run an AI Ink originality, AI signal, and
                      citation scan before submitting.
                    </p>
                    <button
                      type="button"
                      className="btn light"
                      disabled={inkBusy}
                      onClick={() => {
                        setDialog(null);
                        void runAiInkCheck();
                      }}
                    >
                      Run AI Ink Integrity Check
                    </button>
                  </div>
                )}
              </div>
              <label>
                Publish after review
                <input
                  type="datetime-local"
                  aria-label="Requested publication time"
                  value={publishTime}
                  min={new Date(
                    Date.now() +
                      120000 -
                      new Date().getTimezoneOffset() * 60000,
                  )
                    .toISOString()
                    .slice(0, 16)}
                  disabled={busy}
                  onChange={(e) => {
                    setPublishTime(e.target.value);
                    edited();
                  }}
                />
                <small>
                  Optional. Uses your device timezone. Leave empty to publish
                  after approval. A requested time requires editor approval and
                  a running publishing worker.
                </small>
              </label>
              {saveError && <p role="alert">{message}</p>}
              <button
                className="btn dark"
                disabled={
                  busy ||
                  title.trim().length < 5 ||
                  documentText(document).trim().length < 80
                }
              >
                {busy ? "Submitting…" : "Submit for publication"}
              </button>
              <p className="writer-fine-print">
                A title of at least 5 characters and a story of at least 80
                characters are required.
              </p>
            </div>
          </form>
        </Modal>
      )}
      {dialog === "image" && (
        <Modal
          title="Insert image"
          onClose={() => {
            if (!busy) setDialog(null);
          }}
        >
          <form
            className="writer-profile-form"
            onSubmit={(e) => {
              e.preventDefault();
              void insertImage();
            }}
          >
            <h2>A picture adds perspective.</h2>
            <label>
              Image (JPEG, PNG or WebP, up to 4 MB)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                required
              />
            </label>
            <label>
              Describe the image for readers
              <input
                value={alt}
                maxLength={300}
                disabled={busy}
                onChange={(e) => setAlt(e.target.value)}
                required
              />
            </label>
            <label>
              Caption (optional)
              <input
                value={caption}
                maxLength={300}
                disabled={busy}
                onChange={(e) => setCaption(e.target.value)}
              />
            </label>
            {saveError && <p role="alert">{message}</p>}
            <button
              className="btn dark"
              disabled={busy || !file || !alt.trim()}
            >
              {busy ? "Uploading…" : "Upload and insert"}
            </button>
          </form>
        </Modal>
      )}
      {dialog === "history" && (
        <Modal title="Revision history" onClose={() => setDialog(null)}>
          <h2>Revision history</h2>
          <p className="writer-fine-print">
            The last ten saved versions. Restoring creates an editable draft
            change; it saves automatically.
          </p>
          {!active?.versions?.length && (
            <p>No previous versions yet. Save a draft to get started.</p>
          )}
          <div className="writer-history">
            {active?.versions
              ?.slice()
              .reverse()
              .map((v, i) => (
                <div key={i}>
                  <span>
                    <strong>{v.title}</strong>
                    <small>{new Date(v.savedAt).toLocaleString("en-IN")}</small>
                  </span>
                  <button
                    className="btn light"
                    disabled={busy || locked}
                    onClick={() => {
                      if (
                        dirty &&
                        !window.confirm(
                          "Replace your current unsaved text with this revision?",
                        )
                      )
                        return;
                      setTitle(v.title);
                      setSummary(v.summary);
                      setByline(v.authorByline || "");
                      setTags(v.tags.join(", "));
                      const next = v.document || textDocument(v.body);
                      setDocument(next);
                      editor?.commands.setContent(next, { emitUpdate: false });
                      edited();
                      setDialog(null);
                    }}
                  >
                    Restore
                  </button>
                </div>
              ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
export default function WriterStudio() {
  return (
    <WriterShell editor>
      <StudioContent />
    </WriterShell>
  );
}
