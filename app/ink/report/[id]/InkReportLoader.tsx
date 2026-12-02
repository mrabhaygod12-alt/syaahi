"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, LoaderCircle, RefreshCw } from "lucide-react";
import { getInkReport } from "../../client";
import type { InkReport } from "../../types";
import InkReportView from "./InkReportView";

export default function InkReportLoader({ id }: { id: string }) {
  const [report, setReport] = useState<InkReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      getInkReport(id, signal)
        .then((loaded) => {
          setReport(loaded);
        })
        .catch((e) => {
          if (!signal?.aborted) {
            setError(
              e instanceof Error ? e.message : "Could not load this report.",
            );
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [id],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (report) return <InkReportView report={report} />;

  return (
    <div className="ink-page">
      <div className="ink-review-actions">
        <Link className="ink-btn ink-btn--ghost" href="/ink/reports">
          <ArrowLeft size={15} /> All reports
        </Link>
      </div>
      {error ? (
        <div className="ink-empty" role="alert">
          <strong>Report unavailable</strong>
          <p>{error}</p>
          <div className="ink-dialog-actions">
            <button
              type="button"
              className="ink-btn ink-btn--ghost"
              onClick={() => load()}
            >
              <RefreshCw size={15} /> Retry
            </button>
            <Link className="ink-btn" href="/ink/reports">
              Back to reports
            </Link>
          </div>
        </div>
      ) : (
        <div className="ink-empty" role="status" aria-live="polite">
          <LoaderCircle
            size={28}
            className={loading ? "ink-spin" : undefined}
          />
          <strong>Loading your forensic report…</strong>
          <p>Preparing heatmap, detector calibration, and source evidence.</p>
        </div>
      )}
    </div>
  );
}
