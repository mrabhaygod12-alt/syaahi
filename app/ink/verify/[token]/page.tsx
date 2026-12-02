"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  FileCheck2,
  LoaderCircle,
  Printer,
  ShieldCheck,
} from "lucide-react";
import { verifyInkShare } from "../../client";
import type { AiBand, ShareVerificationRecord } from "../../types";

const BAND_LABELS: Record<AiBand, string> = {
  "human-likely": "Lower pattern signal (0–35)",
  uncertain: "Mixed / inconclusive (35–65)",
  "ai-likely": "Higher pattern signal (65–100)",
  insufficient: "Insufficient sample",
};

export default function InkVerifyPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === "string" ? params.token : "";

  const [record, setRecord] = useState<ShareVerificationRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedHash, setCopiedHash] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("Verification token is missing.");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    verifyInkShare(token, controller.signal)
      .then((res) => setRecord(res))
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(
            e instanceof Error
              ? e.message
              : "This verification link is invalid, expired, or has been revoked.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  async function copyText(val: string, kind: "hash" | "url") {
    try {
      await navigator.clipboard.writeText(val);
      if (kind === "hash") {
        setCopiedHash(true);
        setTimeout(() => setCopiedHash(false), 2200);
      } else {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2200);
      }
    } catch {
      // Clipboard blocked in restricted browser context
    }
  }

  return (
    <div className="ink-page">
      <div className="ink-lead" data-ink-reveal>
        <p className="ink-kicker">PUBLIC REPORT VERIFICATION</p>
        <h1>
          Cryptographic snapshot
          <br />
          <span>verification.</span>
        </h1>
        <p>
          Independently verify an AI Ink report hash, writing-pattern signal,
          and source comparison summary. The writing-pattern score is not proof
          of authorship or a calibrated probability.
        </p>
      </div>

      {loading ? (
        <div className="ink-empty" role="status" aria-live="polite">
          <LoaderCircle size={28} className="ink-spin" />
          <strong>Verifying report signature…</strong>
        </div>
      ) : error || !record || record.revoked ? (
        <div className="ink-verify-card" role="alert">
          <div className="ink-chip-row">
            <span className="ink-tag" data-tone="warn">
              <AlertTriangle size={14} /> Verification unavailable
            </span>
          </div>
          <h2 style={{ marginTop: 14 }}>
            {record?.revoked
              ? "This verification link was revoked"
              : "Verification link not found"}
          </h2>
          <p className="ink-note">
            {record?.revoked
              ? "The report owner revoked public access to this verification token."
              : error || "The token may be invalid or expired."}
          </p>
          <div className="ink-dialog-actions">
            <Link className="ink-btn ink-btn--ghost" href="/ai-ink">
              About AI Ink
            </Link>
            <Link className="ink-btn" href="/ink/benchmarks">
              View methodology &amp; benchmarks
            </Link>
          </div>
        </div>
      ) : (
        <article className="ink-verify-card">
          <div className="ink-banner" data-tone="good" role="status">
            <ShieldCheck size={18} /> Verified authentic Syaahii AI Ink snapshot
            · Method {record.methodVersion}
          </div>

          <div
            className="ink-review-actions"
            style={{ marginTop: 18, marginBottom: 12 }}
          >
            <div>
              <h2 style={{ margin: 0 }}>{record.title}</h2>
              <p className="ink-count" style={{ marginTop: 6 }}>
                Report generated{" "}
                {new Date(record.reportCreatedAt).toLocaleString()} · Link
                issued {new Date(record.createdAt).toLocaleString()}
              </p>
            </div>
            <div className="ink-chip-row">
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                onClick={() => copyText(window.location.href, "url")}
              >
                {copiedUrl ? <Check size={15} /> : <Copy size={15} />}
                {copiedUrl ? "Copied link" : "Copy link"}
              </button>
              <button
                type="button"
                className="ink-btn"
                onClick={() => window.print()}
              >
                <Printer size={15} /> Print badge
              </button>
            </div>
          </div>

          <div className="ink-batch-stats" style={{ marginTop: 18 }}>
            <div className="ink-batch-stat-card">
              <span>
                Writing-pattern signal
              </span>
              <strong>
                {record.ai && record.ai.band !== "insufficient"
                  ? `${Math.round(record.ai.overallScore)}/100`
                  : "Insufficient"}
              </strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>
                Source Similarity ({record.matchingSources}/
                {record.comparedSources} sources)
              </span>
              <strong>{Math.round(record.similarityCoverage)}%</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Citation Health</span>
              <strong>{record.citationsScore}%</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Words ({record.characters.toLocaleString()} chars)</span>
              <strong>{record.words.toLocaleString()}</strong>
            </div>
            <div className="ink-batch-stat-card">
              <span>Integrity Flags</span>
              <strong>{record.integrityFlagsCount}</strong>
            </div>
          </div>

          {record.ai && (
            <div
              className="ink-signal-row"
              style={{ marginTop: 18, marginBottom: 18 }}
            >
              <div className="ink-chip-row">
                <span className="ink-band-pill" data-band={record.ai.band}>
                  {BAND_LABELS[record.ai.band]}
                </span>
                <span className="ink-tag" data-tone="info">
                  Dialect: {record.ai.dialectDetected}
                </span>
                <span className="ink-tag">Tier: {record.ai.detectorTier}</span>
              </div>
              <h3 style={{ marginTop: 12, marginBottom: 4 }}>
                {record.ai.verdictLabel}
              </h3>
              <p className="ink-note">{record.ai.summary}</p>
            </div>
          )}

          <div className="ink-signal-row">
            <div className="ink-signal-row-head">
              <strong>
                <FileCheck2 size={15} style={{ verticalAlign: "-2px" }} />{" "}
                SHA-256 Content Fingerprint
              </strong>
              <button
                type="button"
                className="ink-btn ink-btn--ghost"
                onClick={() => copyText(record.textSha256, "hash")}
              >
                {copiedHash ? <Check size={14} /> : <Copy size={14} />}
                {copiedHash ? "Copied hash" : "Copy hash"}
              </button>
            </div>
            <code
              style={{
                display: "block",
                marginTop: 8,
                overflowWrap: "anywhere",
              }}
            >
              {record.textSha256}
            </code>
          </div>

          {record.includeExcerpt && record.excerpt && (
            <div className="ink-signal-row" style={{ marginTop: 14 }}>
              <strong>Sanitized Opening Excerpt</strong>
              <blockquote style={{ margin: "10px 0 0" }}>
                {record.excerpt}
              </blockquote>
            </div>
          )}

          <p className="ink-small-print" style={{ marginTop: 18 }}>
            {record.disclaimer}
          </p>
        </article>
      )}
    </div>
  );
}
