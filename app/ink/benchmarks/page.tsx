"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  LoaderCircle,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import {
  getInkBenchmarks,
  type InkBenchmarksResponse,
  type InkCompetitorMatrixRow,
} from "../client";
import type {
  BenchmarkReliabilityBin,
  BenchmarkSubgroupMetrics,
  DetectorTier,
} from "../types";

const TIER_DESCRIPTIONS: Record<DetectorTier, string> = {
  "ensemble-neural-heuristic":
    "An external detector response plus local writing-pattern signals when a configured service returns them; not population-calibrated",
  "ensemble-neural-calibrated":
    "Legacy report identifier for a neural + local heuristic ensemble; not a calibration claim",
  "ensemble-statistical-llm":
    "Local statistical and writing-style indicators plus an optional qualitative model critique; integrity checks remain separate",
  "statistical-stylometry":
    "Local statistical and writing-style heuristics; Unicode integrity checks are reported separately",
};

const FALLBACK_COMPETITORS: InkCompetitorMatrixRow[] = [
  {
    capability: "What the AI-writing result means",
    aiInk: "0–100 weighted writing-pattern indicator. Local proxies are not a trained authorship model; external scores appear only when a configured detector responds.",
    gptZero: "Vendor publishes model-card and benchmark material; proprietary implementation details remain limited.",
    turnitin: "Separate AI-writing report and interactive passage breakdown; model implementation is proprietary.",
    originalityAi: "Versioned detector scores and passage highlights; model implementation is proprietary.",
    copyleaks: "Section-level classifications and AI Logic explanations through its API; model implementation is proprietary.",
    hive: "Product and model details depend on the configured API; no Syaahii head-to-head test is available.",
  },
  {
    capability: "Score interpretation and uncertainty",
    aiInk: "Not a probability or the percentage of AI-written words; no confidence interval is estimated.",
    gptZero: "Use the current model card and its input-specific limitations.",
    turnitin: "Vendor cautions against stand-alone use and suppresses low-range scores in its report.",
    originalityAi: "Vendor says results can be wrong and should be treated as a review signal.",
    copyleaks: "Vendor provides classifications and explanations; interpret according to current documentation.",
    hive: "Refer to the configured product documentation and supported input requirements.",
  },
  {
    capability: "Language and subgroup validation",
    aiInk: "A descriptive language/context profile is shown; no subgroup result is claimed without a measured evaluation.",
    gptZero: "Use the current model card’s language, domain, and length-specific results.",
    turnitin: "Language support and qualifying-text rules vary; see current file requirements.",
    originalityAi: "Language coverage and performance vary; consult current model notes.",
    copyleaks: "Language and explanation coverage differ; consult current API documentation.",
    hive: "Coverage depends on the model and service configured by the operator.",
  },
  {
    capability: "Passage-level report navigation",
    aiInk: "Sentence-level writing-pattern indicators and reason cues; these are associations, not causal proof.",
    gptZero: "See current report documentation for its interactive output.",
    turnitin: "Its AI Writing Report links detected passages to locations in the submission.",
    originalityAi: "Its current product documentation describes passage highlights.",
    copyleaks: "Its API documents section-level classifications and explanations.",
    hive: "Depends on the configured API response schema.",
  },
  {
    capability: "Text manipulation and source comparison",
    aiInk: "Separate Unicode/integrity checks plus matches against sources listed in the report; no claim to detect every humanizer.",
    gptZero: "Feature coverage depends on the current product and scan mode.",
    turnitin: "Current documentation describes AI paraphrase and bypasser categories.",
    originalityAi: "Consult current model notes for supported inputs and features.",
    copyleaks: "Its API documents manipulation alerts and source matching features.",
    hive: "Depends on the configured product and API.",
  },
  {
    capability: "Evaluation and source-access scope",
    aiInk: "Corpus-scoped detector tests plus independent source-match and reference checks; AI Ink has no Turnitin repository access.",
    gptZero: "Vendor-published evaluations are version and corpus specific; not measured by AI Ink.",
    turnitin: "Vendor guidance is not a shared benchmark with AI Ink.",
    originalityAi: "Vendor-published studies are not an apples-to-apples AI Ink comparison.",
    copyleaks: "Vendor-published evaluations are not a shared benchmark with AI Ink.",
    hive: "No directly comparable Syaahii evaluation is available.",
  },
];

function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

function num(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

function ScoreLabelDiagnostic({ bins }: { bins: BenchmarkReliabilityBin[] }) {
  const [activeBin, setActiveBin] = useState<BenchmarkReliabilityBin | null>(
    () => bins.find((b) => b.count > 0) || bins[0] || null,
  );

  useEffect(() => {
    setActiveBin(bins.find((b) => b.count > 0) || bins[0] || null);
  }, [bins]);

  const width = 440;
  const height = 300;
  const padL = 52;
  const padR = 24;
  const padT = 20;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (p: number) => padL + Math.max(0, Math.min(1, p)) * plotW;
  const toY = (p: number) => padT + (1 - Math.max(0, Math.min(1, p))) * plotH;

  const populated = bins
    .filter((b) => b.count > 0)
    .sort((a, b) => a.avgScore - b.avgScore);

  const polylinePoints = populated
    .map(
      (b) =>
        `${toX(b.avgScore).toFixed(1)},${toY(b.aiLabelShare).toFixed(1)}`,
    )
    .join(" ");

  return (
    <div className="ink-bench-grid">
      <div className="ink-bench-card">
        <svg
          className="ink-reliability-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Score-bin diagnostic comparing mean uncalibrated score with the positive-label share in this evaluation corpus"
        >
          {[0, 0.2, 0.4, 0.6, 0.8, 1].map((tick) => {
            const x = toX(tick);
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#e7ece5"
                  strokeWidth="1"
                />
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={height - padB}
                  stroke="#e7ece5"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="#5d665f"
                >
                  {Math.round(tick * 100)}%
                </text>
                <text
                  x={x}
                  y={height - padB + 16}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#5d665f"
                >
                  {Math.round(tick * 100)}%
                </text>
              </g>
            );
          })}

          {bins.map((b) => {
            if (b.count === 0) return null;
            const bw = plotW / Math.max(1, bins.length);
            const bx = padL + b.binIndex * bw + 3;
            const by = toY(b.aiLabelShare);
            const bh = height - padB - by;
            const isActive = activeBin?.binIndex === b.binIndex;
            return (
              <rect
                key={`bar-${b.binIndex}`}
                x={bx}
                y={by}
                width={Math.max(4, bw - 6)}
                height={Math.max(0, bh)}
                rx="3"
                fill={isActive ? "#245447" : "#9db8ad"}
                fillOpacity={isActive ? 0.36 : 0.24}
                onMouseEnter={() => setActiveBin(b)}
                onClick={() => setActiveBin(b)}
                style={{ cursor: "pointer" }}
              />
            );
          })}

          {populated.length >= 2 && (
            <polyline
              fill="none"
              stroke="#245447"
              strokeWidth="2.5"
              points={polylinePoints}
            />
          )}

          {populated.map((b) => {
            const cx = toX(b.avgScore);
            const cy = toY(b.aiLabelShare);
            const isActive = activeBin?.binIndex === b.binIndex;
            return (
              <circle
                key={`pt-${b.binIndex}`}
                cx={cx}
                cy={cy}
                r={isActive ? 7 : 5}
                fill={isActive ? "#245447" : "#fff"}
                stroke="#245447"
                strokeWidth="2.5"
                tabIndex={0}
                role="button"
                aria-label={`Bin ${b.binIndex + 1}: score ${Math.round(b.lower * 100)} to ${Math.round(b.upper * 100)} out of 100, ${b.count} samples, AI-labeled share ${pct(b.aiLabelShare)}`}
                onMouseEnter={() => setActiveBin(b)}
                onFocus={() => setActiveBin(b)}
                onClick={() => setActiveBin(b)}
                style={{ cursor: "pointer" }}
              />
            );
          })}

          <text
            x={padL + plotW / 2}
            y={height - 8}
            textAnchor="middle"
            fontSize="11"
            fill="#202d40"
            fontWeight="600"
          >
            Mean normalized score (0–100)
          </text>
          <text
            x={14}
            y={padT + plotH / 2}
            textAnchor="middle"
            fontSize="11"
            fill="#202d40"
            fontWeight="600"
            transform={`rotate(-90 14 ${padT + plotH / 2})`}
          >
            AI-labeled sample share
          </text>
        </svg>
      </div>

      <div className="ink-bench-card">
        <h3 style={{ marginTop: 0 }}>10-bin score/label diagnostic</h3>
        <p className="ink-note">
          This compares uncalibrated 0–100 scores with the share of AI-labeled
          samples in each bin. It is not a probability calibration curve and
          does not predict authorship for an individual document.
        </p>
        {activeBin ? (
          <div className="ink-batch-stats" style={{ marginTop: 14, marginBottom: 0 }}>
            <div className="ink-batch-stat-card">
              <span>Bin #{activeBin.binIndex + 1} range</span>
              <strong>
                {Math.round(activeBin.lower * 100)}–
                {Math.round(activeBin.upper * 100)} / 100
              </strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Samples in bin</span>
              <strong>{activeBin.count}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Mean score (/100)</span>
              <strong>{Math.round(activeBin.avgScore * 100)}/100</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>AI-labeled share</span>
              <strong>{pct(activeBin.aiLabelShare)}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Score-label gap</span>
              <strong>
                {(
                  Math.abs(
                    activeBin.aiLabelShare - activeBin.avgScore,
                  ) * 100
                ).toFixed(1)}{" "}
                pts
              </strong>
            </div>
          </div>
        ) : (
          <p className="ink-note">No score bins were recorded for this snapshot.</p>
        )}
      </div>
    </div>
  );
}

function SubgroupTable({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle: string;
  rows: BenchmarkSubgroupMetrics[];
}) {
  if (!rows.length) return null;
  return (
    <section style={{ marginTop: 34 }}>
      <h2>{title}</h2>
      <p className="ink-note">{subtitle}</p>
      <div className="ink-table-scroll" style={{ marginTop: 12 }}>
        <table className="ink-batch-table">
          <thead>
            <tr>
              <th>Slice</th>
              <th>Samples (H / AI)</th>
              <th>FPR</th>
              <th>F1</th>
              <th>Precision</th>
              <th>Recall</th>
              <th>AUROC</th>
              <th>TPR @ 1% FPR</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.groupType}-${r.slice}`}>
                <td>
                  <strong>{r.slice}</strong>
                </td>
                <td>
                  {r.total} ({r.humanCount} / {r.aiCount})
                </td>
                <td>
                  <span
                    className="ink-tag"
                    data-tone={r.fpr <= 0.05 ? "good" : "warn"}
                  >
                    {pct(r.fpr)}
                  </span>
                </td>
                <td>{pct(r.f1)}</td>
                <td>{pct(r.precision)}</td>
                <td>{pct(r.recall)}</td>
                <td>{num(r.auroc)}</td>
                <td>{pct(r.tprAt1Fpr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function InkBenchmarksPage() {
  const [data, setData] = useState<InkBenchmarksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getInkBenchmarks(controller.signal)
      .then((res) => setData(res))
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(
            e instanceof Error
              ? e.message
              : "Could not load benchmark snapshot.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const snapshot = data?.snapshot;
  const isMeasured = Boolean(
    data && (data.snapshotPresent || data.measured) && snapshot && snapshot.sampleCount > 0,
  );
  const competitors = data?.competitors?.length
    ? data.competitors
    : FALLBACK_COMPETITORS;

  return (
    <div className="ink-page ink-page--wide">
      <div className="ink-lead ink-composer-lead" data-ink-reveal>
        <div>
          <p className="ink-kicker">PUBLIC EVALUATION NOTES</p>
          <h1>
            Measured benchmarks.
            <br />
            <span>Zero black-box claims.</span>
          </h1>
          <p>
            Corpus-specific discrimination and error measurements. AI Ink has
            not been tested head-to-head against GPTZero, Turnitin,
            Originality.ai, or Copyleaks.
          </p>
        </div>
        <div className="ink-chip-row">
          <Link className="ink-btn ink-btn--ghost" href="/ink/how-it-works">
            Read methodology
          </Link>
          <Link className="ink-btn" href="/ink">
            Open Scan Studio <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="ink-empty" role="status">
          <LoaderCircle size={26} className="ink-spin" />
          <strong>Loading benchmark snapshot…</strong>
        </div>
      ) : error ? (
        <div className="ink-banner" data-tone="bad" role="alert">
          {error}
        </div>
      ) : snapshot ? (
        <>
          <div className="ink-signal-row" style={{ marginBottom: 24 }}>
            <div className="ink-chip-row">
              <span
                className="ink-tag"
                data-tone={isMeasured ? "good" : "warn"}
              >
                {isMeasured ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <ShieldAlert size={14} />
                )}
                {isMeasured
                ? `Corpus snapshot (${snapshot.sampleCount} samples: ${snapshot.humanCount} human / ${snapshot.aiCount} AI)`
                  : "Baseline Snapshot Pending Evaluation Run"}
              </span>
              <span className="ink-tag" data-tone="info">
                Tier: {snapshot.detectorTier}
              </span>
              {data?.corpusFilePresent && data.corpusSampleCount !== null && (
                <span className="ink-tag">
                  In-repo eval corpus: {data.corpusSampleCount} samples
                </span>
              )}
              <span className="ink-count">
                Corpus: {snapshot.corpusName} · Updated{" "}
                {new Date(snapshot.generatedAt).toLocaleString()}
              </span>
            </div>
            <p className="ink-note" style={{ marginTop: 8 }}>
              {TIER_DESCRIPTIONS[snapshot.detectorTier]}
              {data?.note ? ` — ${data.note}` : ""}
            </p>
            {isMeasured && (
              <p className="ink-small-print" style={{ marginTop: 8 }}>
                Metrics apply only to <strong>{snapshot.corpusName}</strong>,
                this detector tier and the recorded threshold. They do not
                predict performance on every language or assignment and are
                not a comparison with another vendor.
              </p>
            )}
          </div>

          {!isMeasured ? (
            <div className="ink-empty" style={{ marginBottom: 28 }}>
              <BarChart3 size={28} />
              <strong>No measured benchmark snapshot loaded yet</strong>
              <p>
                AI Ink never fabricates accuracy percentages. Run the evaluation
                harness against <code>data/ink-eval-corpus.jsonl</code> or
                external RAID / HC3 / MGT-Bench splits to populate{" "}
                <code>lib/ink/benchmark-snapshot.json</code>.
              </p>
            </div>
          ) : (
            <>
              <section aria-label="Headline benchmark metrics">
                <div className="ink-batch-stats">
                  <div className="ink-batch-stat-card">
                    <span>AUROC (ROC Area)</span>
                    <strong>{num(snapshot.overall.auroc)}</strong>
                  </div>
                  <div className="ink-batch-stat-card">
                    <span>Binary F1</span>
                    <strong>{pct(snapshot.overall.f1)}</strong>
                  </div>
                  <div className="ink-batch-stat-card">
                    <span>TPR @ 1% FPR</span>
                    <strong>{pct(snapshot.overall.tprAt1Fpr)}</strong>
                  </div>
                  <div className="ink-batch-stat-card">
                    <span>TPR @ 5% FPR</span>
                    <strong>{pct(snapshot.overall.tprAt5Fpr)}</strong>
                  </div>
                  <div className="ink-batch-stat-card">
                    <span>Mean score-label gap</span>
                    <strong>{num(snapshot.overall.scoreLabelGap * 100, 1)} pts</strong>
                  </div>
                </div>

                <div
                  className="ink-chip-row"
                  style={{ marginTop: 12, marginBottom: 24 }}
                >
                  <span className="ink-tag">
                    Accuracy: <strong>{pct(snapshot.overall.accuracy)}</strong>
                  </span>
                  <span className="ink-tag">
                    Precision: <strong>{pct(snapshot.overall.precision)}</strong>
                  </span>
                  <span className="ink-tag">
                    Recall: <strong>{pct(snapshot.overall.recall)}</strong>
                  </span>
                  <span className="ink-tag">
                    Overall FPR: <strong>{pct(snapshot.overall.fpr)}</strong>
                  </span>
                  <span className="ink-tag">
                    Score threshold:{" "}
                    <strong>{Math.round(snapshot.overall.threshold)}/100</strong>
                  </span>
                </div>
              </section>

              {snapshot.reliabilityBins.length > 0 && (
                <section style={{ marginTop: 28 }}>
                  <h2>Score-to-label diagnostic (10 bins)</h2>
                  <ScoreLabelDiagnostic bins={snapshot.reliabilityBins} />
                </section>
              )}

              {snapshot.fairnessSummary && (
                <section style={{ marginTop: 32 }}>
                  <h2>
                    <Scale size={20} style={{ verticalAlign: "-3px" }} />{" "}
                    Subgroup error rates in this corpus
                  </h2>
                  <div className="ink-batch-stats" style={{ marginTop: 12 }}>
                    <div className="ink-batch-stat-card">
                      <span>Native English FPR</span>
                      <strong>
                        {pct(snapshot.fairnessSummary.nativeFalsePositiveRate)}
                      </strong>
                    </div>
                    <div className="ink-batch-stat-card">
                      <span>Non-native / ESL FPR</span>
                      <strong>
                        {pct(snapshot.fairnessSummary.eslFalsePositiveRate)}
                      </strong>
                    </div>
                    <div className="ink-batch-stat-card">
                      <span>Hindi / Hinglish FPR</span>
                      <strong>
                        {pct(
                          snapshot.fairnessSummary.hinglishFalsePositiveRate,
                        )}
                      </strong>
                    </div>
                    <div className="ink-batch-stat-card">
                      <span>Max Dialect FPR Gap</span>
                      <strong>
                        {pct(snapshot.fairnessSummary.maxDialectFprGap)}
                      </strong>
                    </div>
                  </div>
                  {snapshot.fairnessSummary.notes.length > 0 && (
                    <ul
                      style={{
                        marginTop: 12,
                        paddingLeft: 20,
                        fontSize: 13,
                        lineHeight: 1.6,
                      }}
                    >
                      {snapshot.fairnessSummary.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              <SubgroupTable
                title="Dialect & Register Breakdown"
                subtitle="Evaluates false-positive resistance across Native English, Non-native / ESL, Hindi / Hinglish, Academic, Technical, and Casual prose."
                rows={snapshot.byDialect}
              />

              <SubgroupTable
                title="Adversarial Attack & Robustness Suite"
                subtitle="Compares recall and F1 on unmodified AI drafts versus paraphraser, humanizer, and Unicode homoglyph evasion attacks."
                rows={snapshot.byAttack}
              />

              <SubgroupTable
                title="Domain & Model-Family Breakdown"
                subtitle="Performance segmented across domains and source model families."
                rows={[
                  ...(snapshot.byDomain || []),
                  ...(snapshot.byModelFamily || []),
                ]}
              />
            </>
          )}

          {snapshot.limitations.length > 0 && (
            <section className="ink-signal-row" style={{ marginTop: 32 }}>
              <strong>
                <ShieldCheck size={17} style={{ verticalAlign: "-3px" }} />{" "}
                Scope &amp; Disclosed Limitations
              </strong>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: 20,
                  fontSize: 13,
                  lineHeight: 1.6,
                }}
              >
                {snapshot.limitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : null}

      {/* Capability & Transparency Matrix */}
      <section style={{ marginTop: 38 }}>
        <h2>Capability &amp; Transparency Matrix</h2>
        <p className="ink-note">
          Publicly described capabilities and result limits. These are not
          head-to-head performance tests against other vendors.
        </p>
        <div className="ink-table-scroll" style={{ marginTop: 14 }}>
          <table className="ink-batch-table">
            <thead>
              <tr>
                <th>Capability</th>
                <th>AI Ink 3.1</th>
                <th>GPTZero</th>
                <th>Turnitin</th>
                <th>Originality.ai</th>
                <th>Copyleaks</th>
                <th>Hive</th>
              </tr>
            </thead>
            <tbody>
              {competitors.map((row) => (
                <tr key={row.capability}>
                  <td>
                    <strong>{row.capability}</strong>
                  </td>
                  <td>{row.aiInk}</td>
                  <td>{row.gptZero || "—"}</td>
                  <td>{row.turnitin || "—"}</td>
                  <td>{row.originalityAi || row.originality || "—"}</td>
                  <td>{row.copyleaks || "—"}</td>
                  <td>{row.hive || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="ink-small-print" style={{ marginTop: 12 }}>
        Vendor feature summaries below are based on current public product
        documentation. They are not a head-to-head accuracy comparison;
        implementations and performance vary by version, language, and text type.
      </p>

      {/* Public Benchmark Harness */}
      <section className="ink-signal-row" style={{ marginTop: 34 }}>
        <div className="ink-chip-row">
          <Terminal size={17} />
          <h3 style={{ margin: 0 }}>
            Reproduce with Public Benchmarks (RAID, HC3, MGT-Bench)
          </h3>
        </div>
        <p className="ink-note" style={{ marginTop: 8 }}>
          Use our open-source converter{" "}
          <code>scripts/prepare-public-benchmarks.py</code> (with SHA-256
          anti-leakage deduplication) to benchmark against external public
          datasets without mixing curated slices:
        </p>

        {data?.externalBenchmarks?.length ? (
          <div style={{ display: "grid", gap: 12, marginTop: 10 }}>
            {data.externalBenchmarks.map((guide) => (
              <article
                key={guide.id}
                style={{
                  padding: 14,
                  background: "var(--canvas)",
                  border: "1px solid var(--line-soft)",
                  borderRadius: 10,
                }}
              >
                <strong>{guide.name}</strong>
                <p className="ink-small-print" style={{ marginTop: 4 }}>
                  {guide.citation} · {guide.notes}
                </p>
                <pre
                  style={{
                    marginTop: 8,
                    padding: 10,
                    background: "var(--panel)",
                    borderRadius: 8,
                    overflowX: "auto",
                    fontSize: 12,
                  }}
                >
                  {guide.command}
                </pre>
              </article>
            ))}
          </div>
        ) : (
          <pre
            style={{
              marginTop: 12,
              padding: 14,
              borderRadius: 10,
              background: "var(--canvas)",
              border: "1px solid var(--line-soft)",
              overflowX: "auto",
              fontSize: 12,
            }}
          >
            {`python scripts/prepare-public-benchmarks.py --dataset raid --input raid_train.csv --output data/public-raid-eval.jsonl --english-only --min-words 120 --exclude-jsonl data/ink-eval-corpus.jsonl --balance
python scripts/prepare-public-benchmarks.py --dataset hc3 --input hc3/all.jsonl --output data/public-hc3-eval.jsonl --english-only --min-words 80 --exclude-jsonl data/ink-eval-corpus.jsonl --balance
python scripts/prepare-public-benchmarks.py --dataset mgt-bench --input Essay_LLMs.json --output data/public-mgt-eval.jsonl --min-words 100 --exclude-jsonl data/ink-eval-corpus.jsonl --balance`}
          </pre>
        )}

        <div className="ink-chip-row" style={{ marginTop: 12 }}>
          <a
            className="ink-btn ink-btn--ghost"
            href="https://github.com/liamdugan/raid"
            target="_blank"
            rel="noreferrer"
          >
            RAID Benchmark (ACL 2024) ↗
          </a>
          <a
            className="ink-btn ink-btn--ghost"
            href="https://huggingface.co/datasets/Hello-SimpleAI/HC3"
            target="_blank"
            rel="noreferrer"
          >
            HC3 Corpus ↗
          </a>
          <a
            className="ink-btn ink-btn--ghost"
            href="https://github.com/xinleihe/MGTBench"
            target="_blank"
            rel="noreferrer"
          >
            MGT-Bench (CCS 2024) ↗
          </a>
        </div>
      </section>
    </div>
  );
}
