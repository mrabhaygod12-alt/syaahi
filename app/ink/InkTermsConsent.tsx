"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, LoaderCircle, ShieldCheck } from "lucide-react";
import {
  INK_TERMS_SECTIONS,
  INK_TERMS_UPDATED_AT,
  INK_TERMS_VERSION,
} from "@/lib/ink/terms-content";
import { acceptInkTerms, getInkTermsStatus, type InkTermsStatus } from "./client";
import { InkDialog } from "./InkUI";

export default function InkTermsConsent({
  onAcceptedChange,
  refreshKey = 0,
}: {
  onAcceptedChange: (accepted: boolean) => void;
  refreshKey?: number;
}) {
  const [status, setStatus] = useState<InkTermsStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError("");
    onAcceptedChange(false);
    try {
      const next = await getInkTermsStatus();
      setStatus(next);
      setChecked(false);
      onAcceptedChange(next.accepted === true);
    } catch (cause) {
      setStatus(null);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load the current terms. Retry before scanning.",
      );
    } finally {
      setLoading(false);
    }
  }, [onAcceptedChange]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshKey]);

  const accept = async () => {
    if (!status || !checked || saving) return;
    setSaving(true);
    setError("");
    try {
      const accepted = await acceptInkTerms({
        version: status.version,
        contentHash: status.contentHash,
      });
      setStatus(accepted);
      setChecked(false);
      onAcceptedChange(accepted.accepted === true);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Acceptance could not be saved. Retry before scanning.",
      );
      if ((cause as { code?: string }).code === "INK_TERMS_VERSION_CHANGED") {
        void loadStatus();
      }
    } finally {
      setSaving(false);
    }
  };

  const open = loading || !status?.accepted;

  return (
    <InkDialog
      open={open}
      onClose={() => {}}
      title="AI Ink terms of use"
      wide
      dismissible={false}
      className="ink-dialog--terms"
    >
      {loading ? (
        <div className="ink-terms-loading" role="status">
          <LoaderCircle className="ink-spin" size={19} />
          <span>Loading the current terms before enabling analysis…</span>
        </div>
      ) : (
        <>
          <div className="ink-terms-intro">
            <ShieldCheck size={20} aria-hidden="true" />
            <p>
              Read the terms below. AI Ink will record your account, the terms
              version, its exact text hash, and the server acceptance time. You
              must accept the current version before a scan or batch can start.
            </p>
          </div>
          <div className="ink-terms-scroll" tabIndex={0} aria-label="Full AI Ink terms">
            <p className="ink-terms-version">
              Version {status?.version || INK_TERMS_VERSION} · Updated {INK_TERMS_UPDATED_AT}
            </p>
            {INK_TERMS_SECTIONS.map((section, index) => (
              <section key={section.title}>
                <h3>
                  {index + 1}. {section.title}
                </h3>
                {section.paragraphs.map((paragraph, paragraphIndex) => (
                  <p key={`${section.title}-${paragraphIndex}`}>{paragraph}</p>
                ))}
              </section>
            ))}
            <p className="ink-terms-hash">
              Exact-text SHA-256: <code>{status?.contentHash || "Unavailable"}</code>
            </p>
          </div>
          <div className="ink-terms-footer">
            {error && (
              <p className="ink-banner" role="alert" data-tone="bad">
                {error}
              </p>
            )}
            <label className="ink-terms-accept">
              <input
                type="checkbox"
                checked={checked}
                onChange={(event) => setChecked(event.target.checked)}
                disabled={!status || saving}
              />
              <span>
                <strong>I have read and agree to the current AI Ink Terms.</strong>
                <small>
                  This acceptance applies to AI Ink analysis. Optional external
                  processing still requires the separate scan setting.
                </small>
              </span>
            </label>
            <div className="ink-terms-actions">
              <Link href="/ink/terms" target="_blank" rel="noreferrer">
                Open the terms in a separate page
              </Link>
              <button
                type="button"
                className="ink-btn"
                onClick={() => void accept()}
                disabled={!checked || !status || saving}
              >
                {saving ? (
                  <LoaderCircle className="ink-spin" size={16} />
                ) : (
                  <Check size={16} />
                )}
                {saving ? "Saving acceptance…" : "Accept and continue"}
              </button>
            </div>
            <p className="ink-terms-record-note">
              The consent record does not include a raw IP address or browser
              user-agent.
            </p>
          </div>
        </>
      )}
    </InkDialog>
  );
}
