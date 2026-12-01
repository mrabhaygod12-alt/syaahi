"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/http-client";
import { useAccount } from "@/components/WorkspaceProvider";

const scopes = [
  ["account_profile", "Account identity and status"],
  ["sessions", "Session timing and device class"],
  ["account_audit", "Account administration history"],
  ["alternate_contact", "Verified alternate contact"],
  ["security_evidence", "Selected flagged security incidents"],
] as const;
type SecurityData = { incidents: Array<any>; evidence: Array<any>; cases: Array<any>; needsMfa?: boolean; evidenceKeyConfigured?: boolean };
export default function AdminSecurityCases() {
  const account = useAccount();
  const [data, setData] = useState<SecurityData | null>(null);
  const [authority, setAuthority] = useState("");
  const [reference, setReference] = useState("");
  const [targetId, setTargetId] = useState("");
  const [notes, setNotes] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["account_profile"]);
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([]);
  const [hold, setHold] = useState(false);
  const [holdReason, setHoldReason] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  async function load() {
    const response = await requestJson<SecurityData & { error?: string }>("/api/admin/security");
    if (!response.response.ok) throw new Error(response.data.error || "Security queue could not be loaded.");
    setData(response.data);
  }
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);
  function toggleScope(scope: string) {
    setSelectedScopes((current) => current.includes(scope) ? current.filter((value) => value !== scope) : [...current, scope]);
  }
  function toggleEvidence(id: string) {
    setSelectedEvidence((current) => current.includes(id) ? current.filter((value) => value !== id) : current.length < 10 ? [...current, id] : current);
  }
  async function createCase(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setStatus("");
    try {
      const response = await requestJson("/api/admin/security/cases", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authority, reference, targetId: targetId.trim() || null, verificationNotes: notes, scopes: selectedScopes, evidenceIds: selectedEvidence, requestLegalHold: hold, legalHoldReason: holdReason }),
      });
      if (!response.response.ok) throw new Error(response.data.error || "Case could not be created.");
      setAuthority(""); setReference(""); setTargetId(""); setNotes(""); setSelectedScopes(["account_profile"]); setSelectedEvidence([]); setHold(false); setHoldReason("");
      setStatus("Case recorded. A different MFA-verified security administrator must approve it before export.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Case could not be created."); }
    finally { setBusy(false); }
  }
  async function approve(id: string) {
    setBusy(true); setError(""); setStatus("");
    try {
      const response = await requestJson(`/api/admin/security/cases/${encodeURIComponent(id)}/approve`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewerNote: reviewNotes[id] || "" }),
      });
      if (!response.response.ok) throw new Error(response.data.error || "Case could not be approved.");
      setReviewNotes((current) => ({ ...current, [id]: "" })); setStatus("Second-person approval recorded."); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Case could not be approved."); }
    finally { setBusy(false); }
  }
  async function exportCase(id: string, referenceValue: string) {
    setBusy(true); setError("");
    try {
      const response = await requestJson(`/api/admin/security/cases/${encodeURIComponent(id)}/export`, { method: "POST" });
      if (!response.response.ok) throw new Error(response.data.error || "Approved case export failed.");
      const blob = new Blob([JSON.stringify(response.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `syaahi-security-case-${referenceValue.replace(/[^a-z0-9-]/gi, "-").slice(0, 50)}.json`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
      setStatus("The scoped case export was downloaded and audit-logged."); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Approved case export failed."); }
    finally { setBusy(false); }
  }
  const listedIncidentIds = new Set((data?.incidents || []).map((incident) => incident.id));
  const evidenceRows = [
    ...(data?.incidents || []).map((incident) => {
      const evidence = data?.evidence.find((item) => item.id === incident.id);
      return { ...incident, expiresAt: evidence?.expiresAt || null, legalHold: evidence?.legalHold || false };
    }),
    ...(data?.evidence || []).filter((item) => !listedIncidentIds.has(item.id)).map((item) => ({
      id: item.id, kind: "Retained incident evidence", count: null, blockedUntil: 0,
      updatedAt: item.createdAt, expiresAt: item.expiresAt, legalHold: item.legalHold,
      evidenceAvailable: true, region: item.region, vpnProxy: item.vpnProxy,
    })),
  ];
  return (
    <section className="admin-panel security-case-panel" aria-labelledby="security-cases-heading">
      <div className="security-case-heading">
        <div><p className="eyebrow">CONTROLLED DISCLOSURE</p><h2 id="security-cases-heading">Security cases & incident evidence</h2><p>Every request needs a verified case record. Exports are limited to selected fields and need two distinct administrators with active MFA step-up.</p></div>
        <button className="btn light" type="button" disabled={busy} onClick={() => { setBusy(true); setError(""); load().catch((e) => setError(e.message)).finally(() => setBusy(false)); }}>Refresh</button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}{status && <p className="admin-status" role="status">{status}</p>}
      {data?.needsMfa ? <p role="status">Verify your authenticator to access case records.</p> : <>
        <div className={`security-key-state ${data?.evidenceKeyConfigured ? "is-ready" : "is-disabled"}`}>
          <strong>{data?.evidenceKeyConfigured ? "Encrypted incident evidence enabled" : "Raw IP evidence unavailable"}</strong>
          <span>{data?.evidenceKeyConfigured ? "Evidence is captured only after a flagged incident and expires after 90 days unless a reviewed hold is approved." : "Set SECURITY_EVIDENCE_KEY as a dedicated 32-byte base64 secret in the backend environment before collecting raw IP evidence."}</span>
        </div>
        <h3>Flagged incidents</h3>
        {evidenceRows.length ? <div className="security-incident-list">{evidenceRows.slice(0, 100).map((incident) => (
          <article key={incident.id}>
            <div><strong>{incident.kind}</strong><small>{incident.count === null ? "Flagged event evidence" : `${incident.count} flagged requests`} · {new Date(incident.updatedAt).toLocaleString()}</small><code>{incident.id}</code><span>Region: {incident.region?.label || "Unavailable"} · VPN/proxy: {incident.vpnProxy?.status || "unknown"} {incident.vpnProxy?.source ? `· ${incident.vpnProxy.source}` : ""}</span>{incident.legalHold ? <small>Held for case review</small> : incident.expiresAt ? <small>Retention ends {new Date(incident.expiresAt).toLocaleDateString()}</small> : null}</div>
            <label className="security-evidence-pick"><input type="checkbox" disabled={!incident.evidenceAvailable || !data?.evidenceKeyConfigured || selectedEvidence.length >= 10 && !selectedEvidence.includes(incident.id)} checked={selectedEvidence.includes(incident.id)} onChange={() => toggleEvidence(incident.id)} />{incident.evidenceAvailable ? "Include in case" : "No retained raw-IP evidence"}</label>
          </article>
        ))}</div> : <p>No flagged incidents are recorded.</p>}
        <form className="security-case-form" onSubmit={(event) => void createCase(event)}>
          <h3>Record a verified request</h3>
          <p>Record the authority and reference, verify the request manually, choose only the necessary fields, then ask another administrator to review.</p>
          <div className="security-case-fields">
            <label>Requesting authority<input required maxLength={180} value={authority} onChange={(e) => setAuthority(e.target.value)} placeholder="Agency or issuing authority" /></label>
            <label>Case reference<input required maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Official request reference" /></label>
            <label className="security-target-field">Syaahi account ID (required for account data)<input maxLength={100} value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="Opaque user ID" /></label>
          </div>
          <label>Manual verification notes<textarea required minLength={20} maxLength={1500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Record what was independently checked and who verified the request." /></label>
          <fieldset><legend>Approved export scope</legend>{scopes.map(([value, label]) => <label key={value}><input type="checkbox" checked={selectedScopes.includes(value)} onChange={() => toggleScope(value)} />{label}</label>)}</fieldset>
          {selectedEvidence.length > 0 && <p>{selectedEvidence.length} incident record(s) selected for the case.</p>}
          <label className="security-hold-check"><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} />Request a case-specific legal hold for selected incident evidence</label>
          {hold && <label>Reason for requested hold<textarea minLength={10} maxLength={500} required value={holdReason} onChange={(e) => setHoldReason(e.target.value)} placeholder="Explain why the selected evidence must be retained beyond 90 days." /></label>}
          <button className="btn dark" disabled={busy}>{busy ? "Recording case…" : "Record case for second-person review"}</button>
        </form>
        <h3>Case register</h3>
        {data?.cases.length ? <div className="security-case-list">{data.cases.map((item) => (
          <article key={item.id}>
            <div className="security-case-summary"><div><strong>{item.authority} · {item.reference}</strong><small>{item.targetId ? `Account ${item.targetId}` : "Incident-only case"} · opened {new Date(item.createdAt).toLocaleString()}</small><small>Scope: {item.scopes.join(", ")} · {item.evidenceIds.length} incident record(s)</small><small>Creator: {item.createdBy} · {item.approvals.length}/2 distinct administrators</small>{item.legalHold?.requested && <small>Legal hold: {item.legalHold.active ? "Active" : "Awaiting second approval"} · {item.legalHold.reason}</small>}</div><span className={`admin-status-chip ${item.status === "approved" ? "is-approved" : ""}`}>{item.status.replaceAll("_", " ")}</span></div>
            <details className="security-case-proof"><summary>Review request verification notes</summary><p>{item.verificationNotes}</p>{item.reviewerNote && <p><strong>Second reviewer:</strong> {item.reviewerNote}</p>}</details>
            {item.status === "pending_approval" && <div className="security-case-review"><label>Second reviewer note<textarea minLength={10} maxLength={500} value={reviewNotes[item.id] || ""} onChange={(e) => setReviewNotes((current) => ({ ...current, [item.id]: e.target.value }))} placeholder="Review the source request and confirm selected scope." /></label><button className="btn light" type="button" disabled={busy || item.createdBy === account.user?.id || !reviewNotes[item.id]?.trim()} onClick={() => void approve(item.id)}>{item.createdBy === account.user?.id ? "A different administrator must approve" : "Approve with MFA"}</button></div>}
            {item.status === "approved" && <button className="btn dark" type="button" disabled={busy} onClick={() => void exportCase(item.id, item.reference)}>Download scoped export</button>}
          </article>
        ))}</div> : <p>No security cases yet.</p>}
      </>}
    </section>
  );
}
