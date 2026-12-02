"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/http-client";
import ProviderCatalog from "./ProviderCatalog";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
export default function AdminOverview() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [updatedAt, setUpdatedAt] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    try {
      const r = await requestJson("/api/admin/overview", {
        cache: "no-store",
      });
      if (!r.response.ok) throw new Error(r.data.error);
      setData(r.data);
      setUpdatedAt(new Date().toISOString());
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not refresh the control room.",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <main className="wrap feature-section admin-content">
      <AdminPageHeader
        eyebrow="SYAAHI ADMINISTRATION"
        title="A clear view of your platform."
        description="Review queues, resolve issues, manage access and check service health through protected, audited controls."
        actions={
          <button
            className="btn light"
            type="button"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? "Refreshing…" : "Refresh overview"}
          </button>
        }
      />
      {updatedAt && (
        <p className="admin-page-note" role="status">
          Updated {new Date(updatedAt).toLocaleTimeString()} · refreshes every
          30 seconds
        </p>
      )}
      {error && (
        <p role="alert" className="admin-error">
          {error}
        </p>
      )}
      {!data ? (
        <p role="status" aria-busy={loading}>
          Loading control room…
        </p>
      ) : (
        <>
          <div className="admin-stat-grid">
            {[
              ["Waiting for review", data.reviewQueue],
              ["Open content reports", data.openReports],
              ["Active support tickets", data.activeTickets],
              ["Feedback to review", data.pendingReviews],
              ...(data.scopes.security ? [["Flagged security incidents", data.flaggedSecurityIncidents], ["Cases awaiting second review", data.pendingSecurityCases]] : []),
            ].map(([name, n]) => (
              <section key={name} className="admin-panel">
                <strong>{Number(n || 0).toLocaleString("en-IN")}</strong>
                <p>{name}</p>
                <small>Bounded operational queue; not an all-time total</small>
              </section>
            ))}
          </div>
          <div className="admin-card-grid">
            {[
              [
                "People & access",
                "/admin/users",
                "Search accounts, inspect activity and manage roles.",
                data.scopes.users,
              ],
              [
                "Editorial desk",
                "/admin/publications",
                "Review submissions and reported published content.",
                data.scopes.editorial,
              ],
              [
                "Payment operations",
                "/admin/payments",
                "Inspect orders, verified payments and subscriptions.",
                data.scopes.payments,
              ],
              [
                "Support inbox",
                "/admin/support",
                "Assign, reply, prioritize and resolve tickets.",
                data.scopes.support,
              ],
              [
                "Consent-based growth",
                "/admin/growth",
                "View aggregate funnel and retention measurements.",
                data.scopes.editorial,
              ],
              [
                "Verified reviews",
                "/admin/reviews",
                "Review eligible user feedback before it appears publicly.",
                data.scopes.editorial,
              ],
              [
                "Security & sessions",
                "/admin/security",
                "Review flagged incidents and case-scoped security evidence.",
                data.scopes.security,
              ],
              [
                "Campus applications",
                "/admin/campus",
                "Review campus and institution applications.",
                data.scopes.editorial,
              ],
            ]
              .filter((x) => x[3])
              .map(([name, href, text]) => (
                <a
                  className="admin-panel"
                  href={href as string}
                  key={href as string}
                >
                  <h2>{name}</h2>
                  <span>{text}</span>
                </a>
              ))}
          </div>
          {data.services && (
            <div className="admin-card-grid">
              <section className="admin-panel">
                <h2>Processing service</h2>
                <div className="admin-service-row">
                  <span>Video jobs waiting / active</span>
                  <strong>{data.services.videoQueue}</strong>
                </div>
                <div className="admin-service-row">
                  <span>
                    Assignment Studio queue
                    {data.services.assignmentQueue && (
                      <>
                        <br />
                        <small>
                          {data.services.assignmentQueue.queued} queued ·{" "}
                          {data.services.assignmentQueue.working} writing ·{" "}
                          {data.services.assignmentQueue.outline} awaiting
                          outline
                        </small>
                      </>
                    )}
                  </span>
                  <strong>{data.services.assignmentQueue?.active ?? 0}</strong>
                </div>
                <div className="admin-service-row">
                  <span>Worker mode</span>
                  <span className="admin-status-chip">
                    {data.services.worker.mode}
                  </span>
                </div>
                <p>
                  {data.services.worker.mode === "external"
                    ? data.services.worker.heartbeatFresh
                      ? "A worker heartbeat was seen within the last 10 minutes."
                      : "No recent worker heartbeat. Check the worker before expecting queued work to progress."
                    : "Embedded processing runs while the web service is awake. A dedicated worker is recommended for reliable long-running work."}
                </p>
                <div className="admin-service-row">
                  <span>No-caption video fallback</span>
                  <b>
                    {data.services.videoReadingConfigured
                      ? "Configured"
                      : "Needs Gemini key"}
                  </b>
                </div>
              </section>
              <section className="admin-panel">
                <h2>AI routing</h2>
                <p>
                  Configuration is not a live model health check. Rate limits
                  and account access still apply.
                </p>
                {data.services.providers.length ? (
                  data.services.providers.map((p: any) => (
                    <div className="admin-service-row" key={p.id}>
                      <span>
                        <b>{p.type}</b>
                        <br />
                        <small>{p.model}</small>
                      </span>
                      <span className="admin-status-chip">{p.status}</span>
                    </div>
                  ))
                ) : (
                  <p>No eligible AI provider configured.</p>
                )}
              </section>
              {data.services.aiInk && (
                <section className="admin-panel">
                  <h2>AI Ink 3.0 health</h2>
                  <p>
                    Readiness indicators for authorship detection, search,
                    scholarly verification, batch queue, and PDF export.
                  </p>
                  <div className="admin-service-row">
                    <span>
                      <b>Authorship detector</b>
                      <br />
                      <small>{data.services.aiInk.neuralDetector.label}</small>
                    </span>
                    <span className="admin-status-chip">
                      {data.services.aiInk.neuralDetector.microserviceConfigured
                        ? "Neural service"
                        : data.services.aiInk.neuralDetector.hfConfigured
                          ? "HF + fallback"
                          : "Local fallback"}
                    </span>
                  </div>
                  <div className="admin-service-row">
                    <span>
                      <b>Web search</b>
                      <br />
                      <small>{data.services.aiInk.webSearch.label}</small>
                    </span>
                    <span className="admin-status-chip">
                      {data.services.aiInk.webSearch.configured
                        ? data.services.aiInk.webSearch.provider
                        : "Unconfigured"}
                    </span>
                  </div>
                  <div className="admin-service-row">
                    <span>
                      <b>Scholarly & DOIs</b>
                      <br />
                      <small>
                        Crossref & OpenAlex public APIs · Scopus{" "}
                        {data.services.aiInk.scholarly.scopusConfigured
                          ? "configured"
                          : data.services.aiInk.scholarly.scopusKeyPresent
                            ? "key present (needs commercial flag)"
                            : "not configured"}
                      </small>
                    </span>
                    <span className="admin-status-chip">
                      {data.services.aiInk.scholarly.scopusConfigured
                        ? "Crossref + Scopus"
                        : "Crossref + OpenAlex"}
                    </span>
                  </div>
                  <div className="admin-service-row">
                    <span>
                      <b>Forensic PDF export</b>
                      <br />
                      <small>{data.services.aiInk.pdfExport.engine}</small>
                    </span>
                    <span className="admin-status-chip">
                      {data.services.aiInk.pdfExport.ready
                        ? "Ready"
                        : "Missing fonts"}
                    </span>
                  </div>
                  <div className="admin-service-row">
                    <span>Active AI Ink batch jobs</span>
                    <strong>{data.services.aiInk.activeBatches ?? 0}</strong>
                  </div>
                </section>
              )}
            </div>
          )}
          {data.services?.gateways && (
            <ProviderCatalog providers={data.services.gateways} />
          )}
          {data.scopes.users && (
            <section className="admin-panel">
              <h2>Recent administration activity</h2>
              {data.audit.length === 0 ? (
                <p>No administration events recorded yet.</p>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Action</th>
                        <th>Actor / target</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.audit.map((e: any) => (
                        <tr key={e.id}>
                          <td>{new Date(e.at).toLocaleString()}</td>
                          <td>{e.action}</td>
                          <td>
                            {e.actor.slice(0, 8)} / {e.target.slice(0, 8)}
                          </td>
                          <td>{e.detail || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}
