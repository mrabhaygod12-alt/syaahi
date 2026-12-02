"use client";
import { documentText, type RichNode } from "@/lib/writing/document";
import StoryDocument from "./StoryDocument";
import { requestJson, ServiceRequestError } from "@/lib/http-client";
import AdminPageHeader from "@/components/admin/AdminPageHeader";

import { useEffect, useState } from "react";

interface Story {
  status: string;
  id: string;
  title: string;
  summary: string;
  authorName: string;
  authorByline?: string;
  body: string;
  document?: RichNode;
  updatedAt: string;
  revisionOf?: string;
  requestedPublishAt?: string | null;
}
interface Report {
  id: string;
  storyId: string;
  storySlug: string;
  reason: string;
  details: string;
  status: "open" | "dismissed" | "actioned";
  createdAt: string;
  resolutionNote?: string | null;
}
interface ModerationEvent {
  storyId: string;
  title: string;
  action: string;
  at: string;
  actor: string | null;
  note: string | null;
}

interface EditorialSignals {
  words: number;
  sentences: number;
  avgSentenceWords: number;
  sentenceStdDev: number;
  uniqueWordPct: number;
  hiddenChars: number;
  links: number;
  repeatedPhrases: number;
}

function analyzeSubmissionSignals(story: Story): EditorialSignals {
  const docText = story.document ? documentText(story.document) : "";
  const text = (docText || story.body || "").trim();
  const wordsList = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const words = wordsList.length;
  const uniqueWordPct = words
    ? Math.round((new Set(wordsList).size / words) * 100)
    : 0;
  const sentencesList = text
    .split(/(?<=[.!?।])\s+|\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const sentenceLengths = sentencesList.map(
    (s) => s.split(/\s+/).filter(Boolean).length,
  );
  const sentences = sentenceLengths.length;
  const avgSentenceWords = sentences
    ? Math.round(
        (sentenceLengths.reduce((acc, n) => acc + n, 0) / sentences) * 10,
      ) / 10
    : 0;
  const variance = sentences
    ? sentenceLengths.reduce(
        (acc, n) => acc + (n - avgSentenceWords) ** 2,
        0,
      ) / sentences
    : 0;
  const sentenceStdDev = Math.round(Math.sqrt(variance) * 10) / 10;
  const hiddenChars = (
    text.match(/[\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g) || []
  ).length;

  let docLinks = 0;
  const countNodeLinks = (node?: RichNode) => {
    if (!node) return;
    if (Array.isArray(node.marks)) {
      docLinks += node.marks.filter((m) => m.type === "link").length;
    }
    if (Array.isArray(node.content)) node.content.forEach(countNodeLinks);
  };
  countNodeLinks(story.document);
  const urlMatches = (text.match(/https?:\/\/\S+/gi) || []).length;
  const links = Math.max(docLinks, urlMatches);

  const seen5Grams = new Set<string>();
  let repeatedPhrases = 0;
  for (let i = 0; i + 5 <= wordsList.length; i++) {
    const gram = wordsList.slice(i, i + 5).join(" ");
    if (seen5Grams.has(gram)) repeatedPhrases++;
    else seen5Grams.add(gram);
  }

  return {
    words,
    sentences,
    avgSentenceWords,
    sentenceStdDev,
    uniqueWordPct,
    hiddenChars,
    links,
    repeatedPhrases,
  };
}

export default function PublicationReview() {
  const [stories, setStories] = useState<Story[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [audit, setAudit] = useState<ModerationEvent[]>([]);
  const [reportFilter, setReportFilter] = useState("open");
  const [note, setNote] = useState<Record<string, string>>({});
  const [screenOpen, setScreenOpen] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    setMessage("");
    try {
      const [
        { response: reviewResponse, data: review },
        { response: moderationResponse, data: moderation },
      ] = await Promise.all([
        requestJson("/api/admin/stories"),
        requestJson("/api/admin/moderation"),
      ]);
      if (!reviewResponse.ok)
        throw new ServiceRequestError(
          review.error || "Could not load review queue.",
          reviewResponse.status,
          review.requestId,
        );
      if (!moderationResponse.ok)
        throw new ServiceRequestError(
          moderation.error || "Could not load moderation queue.",
          moderationResponse.status,
          moderation.requestId,
        );
      setStories(review.stories || []);
      setReports(moderation.reports || []);
      setAudit(moderation.audit || []);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not load review queue.",
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  async function decide(id: string, action: "publish" | "changes") {
    setBusy(id);
    setMessage("");
    try {
      const { response, data } = await requestJson("/api/admin/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          action,
          note: note[id] || "",
          expectedUpdatedAt: stories.find((s) => s.id === id)?.updatedAt,
        }),
      });
      if (!response.ok)
        throw new ServiceRequestError(
          data.error || "Review failed.",
          response.status,
          data.requestId,
        );
      setStories((old) => old.filter((story) => story.id !== id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review failed.");
    } finally {
      setBusy("");
    }
  }

  async function moderate(
    report: Report,
    action: "dismiss" | "takedown" | "restore",
  ) {
    setBusy(report.id);
    setMessage("");
    try {
      const body =
        action === "restore"
          ? {
              storyId: report.storyId,
              action,
              note: note[report.id] || "Restored after moderation review.",
            }
          : { reportId: report.id, action, note: note[report.id] || "" };
      const { response, data } = await requestJson("/api/admin/moderation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new ServiceRequestError(
          data.error || "Moderation action failed.",
          response.status,
          data.requestId,
        );
      await load();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Moderation action failed.",
      );
    } finally {
      setBusy("");
    }
  }

  const openReports = reports.filter((report) => report.status === "open");
  const filteredReports = reports.filter((report) =>
    reportFilter === "all" ? true : report.status === reportFilter,
  );

  function copyStoryText(story: Story) {
    const docText = story.document ? documentText(story.document) : "";
    const text = (docText || story.body || "").trim();
    if (!text) return;
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(story.id);
        setTimeout(() => {
          setCopiedId((cur) => (cur === story.id ? "" : cur));
        }, 2500);
      })
      .catch(() => {
        setMessage("Could not copy submission text to clipboard.");
      });
  }
  return (
    <main className="wrap feature-section publication-review">
      <AdminPageHeader
        eyebrow="EDITORIAL & SAFETY"
        title="Review before publication."
        description="Assess submitted stories, record editorial decisions, and respond to substantiated reports while preserving the public version until an approved replacement is ready."
        actions={
          <button
            className="btn light"
            type="button"
            disabled={loading || !!busy}
            onClick={() => void load()}
          >
            {loading ? "Refreshing…" : "Refresh queues"}
          </button>
        }
      />
      {message && (
        <p className="inline-error" role="alert">
          {message}
        </p>
      )}
      <section aria-labelledby="review-queue">
        <h2 id="review-queue">Editorial queue</h2>
        {loading && <p role="status">Loading editorial submissions…</p>}
        {stories.map((story) => (
          <article className="interactive-panel" key={story.id}>
            <p className="eyebrow">
              {story.status.toUpperCase()} ·{" "}
              {story.authorByline || story.authorName}
              {story.authorByline && (
                <small> · Writer account: {story.authorName}</small>
              )}
            </p>
            {story.revisionOf && (
              <p className="small">
                PRIVATE REVISION · Approval replaces the original article at its
                existing URL. The current reviewed version stays public until
                then.
              </p>
            )}
            {story.requestedPublishAt && (
              <p className="card">
                Requested publication:{" "}
                {new Date(story.requestedPublishAt).toLocaleString()}. Approval
                schedules this version; the worker publishes it when due.
              </p>
            )}
            <h3>{story.title}</h3>
            <p>{story.summary}</p>
            <StoryDocument document={story.document} fallback={story.body} />
            <div className="hero-actions" style={{ marginBottom: 12 }}>
              <button
                className="btn light"
                type="button"
                onClick={() =>
                  setScreenOpen((cur) => ({
                    ...cur,
                    [story.id]: !cur[story.id],
                  }))
                }
              >
                {screenOpen[story.id]
                  ? "Hide editorial pre-screen"
                  : "Editorial pre-screen"}
              </button>
              <button
                className="btn light"
                type="button"
                onClick={() => copyStoryText(story)}
              >
                {copiedId === story.id
                  ? "Copied draft text"
                  : "Copy draft text"}
              </button>
              <a
                className="btn light"
                href="/ink"
                target="_blank"
                rel="noreferrer"
              >
                Open AI Ink ↗
              </a>
            </div>
            {screenOpen[story.id] &&
              (() => {
                const signals = analyzeSubmissionSignals(story);
                return (
                  <div
                    className="card"
                    role="region"
                    aria-label={`Editorial pre-screen for ${story.title}`}
                    style={{ marginBottom: 12 }}
                  >
                    <p className="eyebrow">
                      READ-ONLY EDITORIAL PRE-SCREEN · LOCAL HEURISTIC
                    </p>
                    <p>
                      <strong>{signals.words}</strong> words ·{" "}
                      <strong>{signals.sentences}</strong> sentences · avg{" "}
                      <strong>{signals.avgSentenceWords}</strong> words/sentence
                      (σ {signals.sentenceStdDev}) ·{" "}
                      <strong>{signals.uniqueWordPct}%</strong> unique
                      vocabulary · <strong>{signals.links}</strong> source link
                      {signals.links === 1 ? "" : "s"} ·{" "}
                      <strong>{signals.repeatedPhrases}</strong> repeated
                      5-word phrase{signals.repeatedPhrases === 1 ? "" : "s"} ·{" "}
                      <strong>{signals.hiddenChars}</strong> hidden control char
                      {signals.hiddenChars === 1 ? "" : "s"}
                    </p>
                    <p className="small">
                      Computed locally in your browser from the submission in
                      view. Does not send private text externally or create an
                      AI Ink record; use Open AI Ink if you choose to run a
                      manual scan.
                    </p>
                  </div>
                );
              })()}
            <label>
              Editorial note
              <input
                value={note[story.id] || ""}
                maxLength={1000}
                placeholder="Explain the decision or requested changes"
                onChange={(event) =>
                  setNote((current) => ({
                    ...current,
                    [story.id]: event.target.value,
                  }))
                }
              />
            </label>
            <div className="hero-actions">
              <button
                className="btn dark"
                disabled={busy === story.id || story.status === "scheduled"}
                onClick={() => void decide(story.id, "publish")}
              >
                {story.requestedPublishAt
                  ? "Approve and schedule"
                  : story.revisionOf
                    ? "Approve revision"
                    : "Publish reviewed guide"}
              </button>
              <button
                className="btn light"
                disabled={busy === story.id}
                onClick={() => void decide(story.id, "changes")}
              >
                {story.status === "scheduled"
                  ? "Cancel schedule and request changes"
                  : "Request changes"}
              </button>
            </div>
          </article>
        ))}
        {!loading && !stories.length && (
          <p className="card">No submitted guides in the review queue.</p>
        )}
      </section>
      <section className="moderation-queue" aria-labelledby="report-queue">
        <p className="eyebrow">COMMUNITY REPORTS</p>
        <h2 id="report-queue">Open reports ({openReports.length})</h2>
        {loading && <p role="status">Loading community reports…</p>}
        <label className="small">
          Filter reports{" "}
          <select
            value={reportFilter}
            onChange={(event) => setReportFilter(event.target.value)}
          >
            <option value="open">Open</option>
            <option value="dismissed">Dismissed</option>
            <option value="actioned">Actioned</option>
            <option value="all">All reports</option>
          </select>
        </label>
        {filteredReports
          .filter((report) => report.status === "open")
          .map((report) => (
            <article className="interactive-panel" key={report.id}>
              <p className="eyebrow">
                {report.reason.toUpperCase()} ·{" "}
                {new Date(report.createdAt).toLocaleString()}
              </p>
              <h3>Guide: {report.storySlug}</h3>
              <p>{report.details}</p>
              <label>
                Moderation note <small>Required for a takedown</small>
                <input
                  value={note[report.id] || ""}
                  maxLength={1000}
                  placeholder="Record the evidence and decision"
                  onChange={(event) =>
                    setNote((current) => ({
                      ...current,
                      [report.id]: event.target.value,
                    }))
                  }
                />
              </label>
              <div className="hero-actions">
                <button
                  className="btn light"
                  disabled={busy === report.id}
                  onClick={() => void moderate(report, "dismiss")}
                >
                  Dismiss report
                </button>
                <button
                  className="btn danger"
                  disabled={busy === report.id}
                  onClick={() => void moderate(report, "takedown")}
                >
                  Take down guide
                </button>
              </div>
            </article>
          ))}
        {!openReports.length && (
          <p className="card">No open community reports.</p>
        )}
        <details className="card">
          <summary>
            Resolved reports ({reports.length - openReports.length})
          </summary>
          {reports
            .filter((report) => report.status !== "open")
            .map((report) => (
              <div className="resolved-report" key={report.id}>
                <b>{report.storySlug}</b> · {report.status}
                {report.resolutionNote ? ` : ${report.resolutionNote}` : ""}
                {report.status === "actioned" && (
                  <button
                    className="text-button"
                    disabled={busy === report.id}
                    onClick={() => void moderate(report, "restore")}
                  >
                    Restore guide
                  </button>
                )}
              </div>
            ))}
        </details>
        <details className="card moderation-audit">
          <summary>Formal moderation audit log ({audit.length})</summary>
          <p className="small">
            Records action, time, administrator ID, and the decision note. This
            log is retained with the guide record.
          </p>
          {audit.map((event) => (
            <div
              className="resolved-report"
              key={`${event.storyId}:${event.at}:${event.action}`}
            >
              <b>{event.action.replaceAll("_", " ")}</b> · {event.title} ·{" "}
              {new Date(event.at).toLocaleString()}
              {event.note ? ` : ${event.note}` : ""}
            </div>
          ))}
          {!audit.length && (
            <p className="small">No editorial or moderation events yet.</p>
          )}
        </details>
      </section>
    </main>
  );
}
