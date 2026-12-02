"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { InkDialog } from "../InkUI";
import {
  compareInkReports,
  deleteInkReport,
  listInkReports,
} from "../client";
import type { AiBand, CompareReportResult, InkSummary } from "../types";

type BandFilter = "all" | "ai-likely" | "uncertain" | "human-likely";
type SortMode = "recent" | "ai" | "matched";

const PAGE_SIZE = 12;

const BAND_FILTERS: Array<[BandFilter, string]> = [
  ["all", "All"],
  ["ai-likely", "Higher pattern signal"],
  ["uncertain", "Uncertain"],
  ["human-likely", "Lower pattern signal"],
];

const BAND_TEXT: Record<AiBand, string> = {
  "human-likely": "Lower pattern signal",
  uncertain: "Uncertain",
  "ai-likely": "Higher pattern signal",
  insufficient: "Insufficient",
};

const BAND_TONE: Record<AiBand, "good" | "warn" | "info" | undefined> = {
  "human-likely": "good",
  uncertain: "warn",
  "ai-likely": "warn",
  insufficient: undefined,
};

function formatDelta(delta: number | null, unit?: string): string {
  if (delta === null || !Number.isFinite(delta)) return "—";
  const sign = delta > 0 ? "+" : "";
  const rounded = Math.round(delta * 10) / 10;
  const suffix =
    unit === "%"
      ? "%"
      : unit === "score"
        ? " points"
        : unit
          ? ` ${unit}`
          : "";
  return `${sign}${rounded}${suffix}`;
}

export default function InkReportsPage() {
  const [reports, setReports] = useState<InkSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [bandFilter, setBandFilter] = useState<BandFilter>("all");
  const [sort, setSort] = useState<SortMode>("recent");
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareResult, setCompareResult] =
    useState<CompareReportResult | null>(null);
  const [compareError, setCompareError] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<InkSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, bandFilter, sort]);

  const loadReports = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const res = await listInkReports(
          {
            page,
            limit: PAGE_SIZE,
            band: bandFilter,
            q: debouncedQuery,
            sort,
          },
          signal,
        );
        setReports(res.reports);
        setTotal(res.total);
        setTotalPages(Math.max(1, res.totalPages));
      } catch (e) {
        if (!signal?.aborted) {
          setError(e instanceof Error ? e.message : "Could not load reports.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [page, bandFilter, debouncedQuery, sort],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadReports(controller.signal);
    return () => controller.abort();
  }, [loadReports]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  }

  async function runCompare(leftId: string, rightId: string) {
    setComparing(true);
    setCompareError("");
    setCompareOpen(true);
    setCompareResult(null);
    try {
      const payload = await compareInkReports(leftId, rightId);
      if (!payload || !payload.metrics) {
        throw Error("Comparison data was incomplete.");
      }
      setCompareResult(payload);
    } catch (e) {
      setCompareError(
        e instanceof Error ? e.message : "Could not compare selected reports.",
      );
    } finally {
      setComparing(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteInkReport(deleteTarget.id);
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await loadReports();
    } catch (e) {
      setDeleteError(
        e instanceof Error ? e.message : "Could not delete report.",
      );
    } finally {
      setDeleting(false);
    }
  }

  const safePage = Math.min(page, totalPages);

  return (
    <div className="ink-page ink-page--wide">
      <div className="ink-lead ink-composer-lead" data-ink-reveal>
        <div>
          <p className="ink-kicker">MY REPORTS &amp; COMPARE</p>
          <h1>
            Your work.
            <br />
            <span>A little clearer.</span>
          </h1>
          <p>
            Filter saved checks, track AI and similarity bands, and compare any
            two drafts side by side.
          </p>
        </div>
        <div className="ink-chip-row">
          <Link className="ink-btn ink-btn--ghost" href="/ink/batch">
            <Layers size={16} /> Batch queue
          </Link>
          <Link className="ink-btn" href="/ink">
            <Plus size={16} /> New check
          </Link>
        </div>
      </div>

      <div className="ink-library-toolbar">
        <label className="ink-search-field">
          <Search size={17} />
          <input
            aria-label="Search reports"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a document…"
          />
        </label>

        <div
          className="ink-chip-row"
          role="group"
          aria-label="Filter by AI band"
        >
          {BAND_FILTERS.map(([val, label]) => (
            <button
              key={val}
              type="button"
              className="ink-heatmap-chip"
              aria-pressed={bandFilter === val}
              onClick={() => setBandFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className="ink-sort-buttons"
          role="group"
          aria-label="Sort reports"
        >
          <button
            type="button"
            aria-pressed={sort === "recent"}
            onClick={() => setSort("recent")}
          >
            Newest
          </button>
          <button
            type="button"
            aria-pressed={sort === "ai"}
            onClick={() => setSort("ai")}
          >
            Highest AI %
          </button>
          <button
            type="button"
            aria-pressed={sort === "matched"}
            onClick={() => setSort("matched")}
          >
            Highest Similarity %
          </button>
        </div>
      </div>

      <div
        className="ink-library-toolbar"
        style={{ marginTop: -8, marginBottom: 20 }}
      >
        <span className="ink-count">
          {total.toLocaleString()} matching{" "}
          {total === 1 ? "report" : "reports"}
          {selectedIds.length > 0
            ? ` · ${selectedIds.length} selected for comparison`
            : " · Select any 2 reports to compare"}
        </span>
        <div className="ink-chip-row">
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="ink-btn ink-btn--ghost"
              onClick={() => setSelectedIds([])}
            >
              Clear selection
            </button>
          )}
          <button
            type="button"
            className="ink-btn"
            disabled={selectedIds.length !== 2 || comparing}
            onClick={() => runCompare(selectedIds[0], selectedIds[1])}
          >
            <ArrowLeftRight size={15} />
            Compare Selected ({selectedIds.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="ink-banner" data-tone="bad" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="ink-empty" role="status">
          Loading your reports…
        </div>
      ) : !reports.length ? (
        <div className="ink-empty">
          <FolderOpen size={32} />
          <strong>
            {debouncedQuery || bandFilter !== "all"
              ? "No documents found"
              : "A fresh page."}
          </strong>
          {debouncedQuery || bandFilter !== "all"
            ? "Try another title or clear the band filter."
            : "Your first document report belongs here."}
          <div style={{ marginTop: 24 }}>
            <Link className="ink-btn" href="/ink">
              Check a document <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="ink-recent-grid">
            {reports.map((r) => {
              const checked = selectedIds.includes(r.id);
              return (
                <article
                  className="ink-recent-card"
                  key={r.id}
                  data-selected={checked ? "true" : "false"}
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <label className="ink-checkbox-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={`Select ${r.title} for comparison`}
                        onChange={() => toggleSelect(r.id)}
                      />
                      <span className="ink-count">Compare</span>
                    </label>
                    <button
                      type="button"
                      className="ink-icon-btn"
                      style={{ minWidth: 44, minHeight: 44 }}
                      aria-label={`Delete ${r.title}`}
                      onClick={() => {
                        setDeleteError("");
                        setDeleteTarget(r);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  <Link
                    href={`/ink/report/${r.id}`}
                    style={{ textDecoration: "none", display: "block" }}
                  >
                    <span className="ink-file-symbol">
                      <FileText size={22} />
                    </span>
                    <h3>{r.title}</h3>
                    <span className="ink-count">
                      {r.words.toLocaleString()} words ·{" "}
                      {new Date(r.createdAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                    <div
                      className="ink-chip-row"
                      style={{
                        marginTop: 14,
                        justifyContent: "space-between",
                      }}
                    >
                      <div className="ink-chip-row">
                        {typeof r.aiScore === "number" && (
                          <span
                            className="ink-band-pill"
                            data-band={r.aiBand || "uncertain"}
                          >
                            {Math.round(r.aiScore)}/100 writing-pattern signal
                            {r.aiBand ? ` · ${BAND_TEXT[r.aiBand]}` : ""}
                          </span>
                        )}
                        <span
                          className="ink-tag"
                          data-tone={
                            r.matched > 15
                              ? "warn"
                              : BAND_TONE[r.aiBand || "insufficient"] || "info"
                          }
                        >
                          {r.sources
                            ? `${r.matched}% matched`
                            : "No matching sources"}
                        </span>
                      </div>
                      <ArrowRight size={17} />
                    </div>
                  </Link>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav
              className="ink-pagination"
              aria-label="Reports pagination"
            >
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={15} /> Previous
              </button>
              <span className="ink-count">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next <ChevronRight size={15} />
              </button>
            </nav>
          )}
        </>
      )}

      {/* Compare Two Reports Dialog */}
      <InkDialog
        title="Side-by-Side Report Comparison"
        open={compareOpen}
        onClose={() => {
          if (!comparing) setCompareOpen(false);
        }}
        wide
      >
        {comparing ? (
          <p role="status" className="ink-note">
            Computing AI deltas, similarity shifts, and passage diffs…
          </p>
        ) : compareError ? (
          <p className="ink-banner" data-tone="bad" role="alert">
            {compareError}
          </p>
        ) : compareResult ? (
          <div>
            <div className="ink-library-toolbar" style={{ marginBottom: 14 }}>
              <div>
                <strong>{compareResult.baseTitle}</strong>
                <span className="ink-count" style={{ margin: "0 8px" }}>
                  vs.
                </span>
                <strong>{compareResult.targetTitle}</strong>
              </div>
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                onClick={() =>
                  runCompare(
                    compareResult.targetReportId,
                    compareResult.baseReportId,
                  )
                }
              >
                <ArrowLeftRight size={14} /> Swap direction
              </button>
            </div>
            <p className="ink-note">{compareResult.summary}</p>

            <div className="ink-compare-grid" style={{ marginTop: 16 }}>
              {Object.values(compareResult.metrics).map((m) => (
                <article className="ink-signal-row" key={m.label}>
                  <span className="ink-count">{m.label}</span>
                  <div
                    className="ink-chip-row"
                    style={{
                      justifyContent: "space-between",
                      marginTop: 6,
                    }}
                  >
                    <strong>
                      {m.before ?? "—"}
                      {m.unit === "%" ? "%" : m.unit === "score" ? "/100" : ""}
                      {" → "}
                      {m.after ?? "—"}
                      {m.unit === "%" ? "%" : m.unit === "score" ? "/100" : ""}
                    </strong>
                    <span
                      className="ink-tag"
                      data-tone={
                        m.delta === null
                          ? undefined
                          : m.delta > 0
                            ? "warn"
                            : m.delta < 0
                              ? "good"
                              : "info"
                      }
                    >
                      {formatDelta(m.delta, m.unit)}
                    </span>
                  </div>
                </article>
              ))}
            </div>

            {compareResult.textOverlap && (
              <p className="ink-small-print" style={{ marginTop: 14 }}>
                Shared words:{" "}
                {compareResult.textOverlap.sharedWords.toLocaleString()} ·
                Jaccard overlap:{" "}
                {Math.round(compareResult.textOverlap.jaccardSimilarity * 100)}%
              </p>
            )}

            {compareResult.sentenceDiffs &&
              compareResult.sentenceDiffs.length > 0 && (
                <div style={{ marginTop: 18 }}>
                  <h3>Shifted Passages</h3>
                  <div
                    style={{
                      display: "grid",
                      gap: 10,
                      maxHeight: 280,
                      overflow: "auto",
                    }}
                  >
                    {compareResult.sentenceDiffs
                      .filter((d) => d.status !== "unchanged")
                      .slice(0, 20)
                      .map((d, idx) => (
                        <article key={idx} className="ink-diff-row">
                          <div className="ink-chip-row">
                            <span className="ink-tag" data-tone="info">
                              {d.status}
                            </span>
                            {(d.beforeAiScore !== undefined ||
                              d.afterAiScore !== undefined) && (
                              <span className="ink-count">
                                AI: {d.beforeAiScore ?? "—"}% →{" "}
                                {d.afterAiScore ?? "—"}%
                              </span>
                            )}
                          </div>
                          {d.beforeText && (
                            <p className="ink-small-print">
                              <strong>Base:</strong> {d.beforeText}
                            </p>
                          )}
                          {d.afterText && (
                            <p className="ink-small-print">
                              <strong>Target:</strong> {d.afterText}
                            </p>
                          )}
                        </article>
                      ))}
                  </div>
                </div>
              )}

            <div className="ink-dialog-actions">
              <div className="ink-chip-row">
                <Link
                  className="ink-btn ink-btn--ghost"
                  href={`/ink/report/${compareResult.baseReportId}`}
                >
                  Open base
                </Link>
                <Link
                  className="ink-btn ink-btn--ghost"
                  href={`/ink/report/${compareResult.targetReportId}`}
                >
                  Open target
                </Link>
              </div>
              <button
                type="button"
                className="ink-btn"
                onClick={() => setCompareOpen(false)}
              >
                Done
              </button>
            </div>
          </div>
        ) : null}
      </InkDialog>

      {/* Delete Report Confirmation */}
      <InkDialog
        title="Delete this report?"
        open={!!deleteTarget}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        dismissible={!deleting}
      >
        <p className="ink-note">
          Permanently delete “{deleteTarget?.title}”? Your private indexed
          sources remain untouched.
        </p>
        {deleteError && (
          <p className="ink-banner" data-tone="bad" role="alert">
            {deleteError}
          </p>
        )}
        <div className="ink-dialog-actions">
          <button
            type="button"
            className="ink-btn ink-btn--ghost"
            disabled={deleting}
            onClick={() => setDeleteTarget(null)}
          >
            Keep report
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--danger"
            disabled={deleting}
            onClick={confirmDelete}
          >
            {deleting ? "Deleting…" : "Delete report"}
          </button>
        </div>
      </InkDialog>
    </div>
  );
}
