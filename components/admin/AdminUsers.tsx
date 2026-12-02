"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/http-client";
import type { ManagedUser } from "@/lib/admin/accounts";
import { useAccount } from "@/components/WorkspaceProvider";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
export default function AdminUsers() {
  const account = useAccount();
  const [users, setUsers] = useState<ManagedUser[]>([]),
    [q, setQ] = useState(""),
    [filter, setFilter] = useState("all"),
    [workspace, setWorkspace] = useState("all"),
    [roleFilter, setRoleFilter] = useState("all"),
    [verifiedFilter, setVerifiedFilter] = useState("all"),
    [sort, setSort] = useState("created_desc"),
    [cursor, setCursor] = useState<string | null>(null),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [backCursors, setBackCursors] = useState<Array<string | null>>([]),
    [detail, setDetail] = useState<any>(null),
    [name, setName] = useState(""),
    [status, setStatus] = useState("active"),
    [role, setRole] = useState("none"),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [creditAmount, setCreditAmount] = useState(""),
    [creditReason, setCreditReason] = useState(""),
    [creditOperationId, setCreditOperationId] = useState(""),
    [creditSuccess, setCreditSuccess] = useState(""),
    [copiedId, setCopiedId] = useState(""),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false);
  async function load(
    term = q,
    statusFilter = filter,
    pageCursor: string | null = cursor,
    workspaceFilter = workspace,
    roleValue = roleFilter,
    verifiedValue = verifiedFilter,
    sortValue = sort,
  ) {
    setError("");
    const params = new URLSearchParams({ q: term, status: statusFilter, workspace: workspaceFilter, role: roleValue, verified: verifiedValue, sort: sortValue, limit: "25" });
    if (pageCursor) params.set("cursor", pageCursor);
    const r = await requestJson(`/api/admin/users?${params}`);
    if (!r.response.ok) throw new Error(r.data.error);
    setUsers(r.data.users);
    setNextCursor(r.data.nextCursor || null);
    setCursor(pageCursor);
    setLoaded(true);
  }
  useEffect(() => {
    const initialQuery =
      new URLSearchParams(location.search).get("q")?.slice(0, 120) || "";
    setQ(initialQuery);
    load(initialQuery).catch((e) => setError(e.message));
  }, []);
  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      const r = await requestJson(
        `/api/admin/users?id=${encodeURIComponent(id)}`,
      );
      if (!r.response.ok) throw new Error(r.data.error);
      setDetail(r.data);
      setName(r.data.user.name);
      setStatus(r.data.user.control.status);
      setRole(r.data.user.control.role || "none");
      setReason("");
      setCreditSuccess("");
      setCreditOperationId("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not inspect user.");
    } finally {
      setBusy(false);
    }
  }
  async function act(action: string) {
    setBusy(true);
    setError("");
    try {
      const r = await requestJson("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: detail.user.id,
          version: detail.user.control.version,
          action,
          name,
          role,
          status,
          reason,
        }),
      });
      if (!r.response.ok) throw new Error(r.data.error);
      await open(detail.user.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save change.");
    } finally {
      setBusy(false);
    }
  }
  async function grantCredits() {
    if (!detail) return;
    setBusy(true);
    setError("");
    setCreditSuccess("");
    const operationId = creditOperationId || globalThis.crypto.randomUUID();
    setCreditOperationId(operationId);
    try {
      const r = await requestJson("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "credit-grant",
          id: detail.user.id,
          credits: Number(creditAmount),
          reason: creditReason,
          operationId,
        }),
      });
      if (!r.response.ok) throw new Error(r.data.error);
      const replayed = Boolean(r.data.grant.replayed);
      setDetail((current: any) =>
        current
          ? {
              ...current,
              activity: {
                ...current.activity,
                credits: r.data.grant.balance,
                creditLedger: [
                  {
                    reference: r.data.grant.eventId,
                    delta: Number(creditAmount),
                    reason: `Admin grant: ${creditReason.trim()}`,
                    at: new Date().toISOString(),
                  },
                  ...(current.activity.creditLedger || []).filter(
                    (entry: any) => entry.reference !== r.data.grant.eventId,
                  ),
                ].slice(0, 10),
              },
            }
          : current,
      );
      setCreditSuccess(
        replayed
          ? "This grant was already recorded; the balance was not increased again."
          : `${Number(creditAmount).toLocaleString()} credits added. New balance: ${Number(r.data.grant.balance).toLocaleString()}.`,
      );
      setCreditAmount("");
      setCreditReason("");
      setCreditOperationId("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not grant credits.");
    } finally {
      setBusy(false);
    }
  }
  async function inspectSignedInAccount() {
    const email = account.user?.email?.trim();
    if (!email) {
      setError(
        "Your signed-in account could not be identified. Sign in again.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await requestJson(
        `/api/admin/users?q=${encodeURIComponent(email)}&status=all`,
      );
      if (!r.response.ok) throw new Error(r.data.error);
      const target = (r.data.users as ManagedUser[]).find(
        (user) => user.email.toLowerCase() === email.toLowerCase(),
      );
      setUsers(r.data.users);
      setQ(email);
      setLoaded(true);
      if (!target)
        throw new Error(
          "The signed-in account was not found in the user directory.",
        );
      await open(target.id);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not inspect this account.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="wrap feature-section admin-content">
      <AdminPageHeader
        eyebrow="PEOPLE & ACCESS"
        title="Inspect accounts with context."
        description="Review a person’s workspace, wallet, publishing activity, support history and administrator changes. Every access change is version-checked and audited."
        actions={
          <button
            className="btn light"
            type="button"
            disabled={busy || !account.user?.email}
            onClick={() => void inspectSignedInAccount()}
          >
            Inspect my account
          </button>
        }
      />
      <p className="admin-page-note">
        Role and access changes revoke every session for the affected account.
        Account removal is reversible; saved work and payment records remain.
      </p>
      {error && (
        <p role="alert" className="admin-error">
          {error}
        </p>
      )}
      <section className="admin-panel">
        <form
          className="admin-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setBackCursors([]);
            load(q, filter, null)
              .catch((e) => setError(e.message))
              .finally(() => setBusy(false));
          }}
        >
          <input
            aria-label="Search users"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={120}
            placeholder="Name, email or account ID"
          />
          <select
            aria-label="Account status filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {["all", "active", "suspended", "deleted"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select aria-label="Workspace filter" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
            <option value="all">All workspaces</option>
            <option value="student">Student</option>
            <option value="writer">Writer</option>
          </select>
          <select aria-label="Administrator role filter" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="all">All roles</option>
            {["admin", "editor", "support", "billing", "security", "none"].map((value) => <option key={value} value={value}>{value === "none" ? "No elevated role" : value}</option>)}
          </select>
          <select aria-label="Email verification filter" value={verifiedFilter} onChange={(e) => setVerifiedFilter(e.target.value)}>
            <option value="all">All verification states</option>
            <option value="verified">Verified</option>
            <option value="unverified">Unverified</option>
          </select>
          <select aria-label="Sort accounts" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="created_desc">Recently created</option>
            <option value="last_active_desc">Recently active</option>
            <option value="id_asc">Account ID A–Z</option>
            <option value="id_desc">Account ID Z–A</option>
          </select>
          <button className="btn dark" disabled={busy}>
            Search accounts
          </button>
        </form>
        {!loaded ? (
          <p role="status">Loading accounts…</p>
        ) : users.length === 0 ? (
          <p>No matching accounts.</p>
        ) : (
          <div className="admin-table-wrap admin-user-table-wrap">
            <table className="admin-table admin-user-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Recent activity</th>
                  <th>Workspace</th>
                  <th>Status</th>
                  <th>Role</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td data-label="Account">
                      <b>{u.name}</b>
                      <br />
                      {u.email}
                      <br />
                      <small>
                        {u.verified ? "Verified" : "Awaiting verification"}
                      </small>
                      <br />
                      <small className="admin-user-id">ID · {u.id}</small>
                      <button className="admin-copy-id" type="button" onClick={() => navigator.clipboard.writeText(u.id).then(() => setCopiedId(u.id)).catch(() => setError("Could not copy this account ID."))}>{copiedId === u.id ? "Copied" : "Copy ID"}</button>
                    </td>
                    <td data-label="Recent activity">{u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString() : "No session recorded"}</td>
                    <td data-label="Workspace">{u.workspace}</td>
                    <td data-label="Status">{u.control.status}</td>
                    <td data-label="Role">{u.control.role || "Configured permissions"}</td>
                    <td data-label="Details">
                      <button
                        className="btn light"
                        disabled={busy}
                        onClick={() => open(u.id)}
                      >
                        Inspect account
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="admin-pagination" aria-label="Account pages">
              <span>Showing {users.length} account{users.length === 1 ? "" : "s"} · stable cursor pages</span>
              <div>
                <button className="btn light" type="button" disabled={busy || backCursors.length === 0} onClick={() => {
                  const nextBack = [...backCursors];
                  const previous = nextBack.pop() ?? null;
                  setBackCursors(nextBack);
                  setBusy(true);
                  load(q, filter, previous).catch((e) => setError(e.message)).finally(() => setBusy(false));
                }}>Previous</button>
                <button className="btn light" type="button" disabled={busy || !nextCursor} onClick={() => {
                  if (!nextCursor) return;
                  setBackCursors((items) => [...items, cursor]);
                  setBusy(true);
                  load(q, filter, nextCursor).catch((e) => setError(e.message)).finally(() => setBusy(false));
                }}>Next</button>
              </div>
            </div>
          </div>
        )}
      </section>
      {detail && (
        <div className="admin-detail">
          <section className="admin-panel">
            <div className="admin-inspect-header">
              <div>
                <p className="eyebrow">ACCOUNT INSPECTION</p>
                <h2>{detail.user.name}</h2>
                <p>{detail.user.email}</p>
              </div>
              <button
                type="button"
                className="btn light"
                onClick={() => setDetail(null)}
              >
                Close inspection
              </button>
            </div>
            <dl className="admin-account-facts">
              <div>
                <dt>Workspace</dt>
                <dd>{detail.user.workspace}</dd>
              </div>
              <div>
                <dt>Email status</dt>
                <dd>
                  {detail.user.verified ? "Verified" : "Pending verification"}
                </dd>
              </div>
              <div>
                <dt>Account access</dt>
                <dd>{detail.user.control.status}</dd>
              </div>
              <div>
                <dt>Administrator role</dt>
                <dd>{detail.user.control.role || "No elevated role"}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{new Date(detail.user.createdAt).toLocaleDateString()}</dd>
              </div>
              <div>
                <dt>Control version</dt>
                <dd>{detail.user.control.version}</dd>
              </div>
              <div>
                <dt>Last activity</dt>
                <dd>{detail.user.lastActiveAt ? new Date(detail.user.lastActiveAt).toLocaleString() : "No session recorded"}</dd>
              </div>
              <div>
                <dt>Alternate contact</dt>
                <dd>{detail.user.alternateContactEmail ? `${detail.user.alternateContactEmail} · verified` : "Not provided"}</dd>
              </div>
            </dl>
            <p className="small admin-account-id">
              User ID · <code>{detail.user.id}</code>
            </p>
            <div className="admin-inspect-divider" />
            <label>
              Account name
              <input
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Access
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="deleted">Removed, recoverable</option>
              </select>
            </label>
            <label>
              Administrator role
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                {["none", "admin", "editor", "support", "billing", "security"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Reason for this change
              <textarea
                value={reason}
                minLength={5}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="admin-toolbar">
              {[
                ["Save name", "edit"],
                ["Apply access", "access"],
                ["Apply role", "role"],
              ].map(([label, action]) => (
                <button
                  className="btn light"
                  key={action}
                  disabled={busy || reason.trim().length < 5}
                  onClick={() => act(action)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section className="admin-panel">
            <h2>Account activity</h2>
            <p>
              {detail.activity.credits} credits ·{" "}
              {detail.activity.orders.length} recent orders ·{" "}
              {detail.activity.storyCount} stories (
              {detail.activity.publishedStoryCount} published) ·{" "}
              {detail.activity.privateStudyDocumentCount} private study
              documents · {detail.activity.tickets.length} support tickets
            </p>
            <dl className="admin-account-facts">
              <div>
                <dt>AI Ink entitlement</dt>
                <dd>
                  {detail.activity.inkEntitled
                    ? "Entitled (plan or credits)"
                    : "Not entitled"}
                </dd>
              </div>
              <div>
                <dt>AI Ink reports</dt>
                <dd>
                  {Number(detail.activity.inkReportCount ?? 0).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt>AI Ink batch jobs</dt>
                <dd>
                  {Number(detail.activity.inkBatchCount ?? 0).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt>AI Ink private index</dt>
                <dd>
                  {Number(
                    detail.activity.inkIndexSourceCount ?? 0,
                  ).toLocaleString()}{" "}
                  sources
                </dd>
              </div>
            </dl>
            <p className="small">
              AI Ink indicators show metadata counts only; private submission
              text and comparison sources are never displayed.
            </p>
            <div className="admin-credit-grant">
              <div className="admin-credit-heading">
                <div>
                  <p className="eyebrow">WALLET ADJUSTMENT</p>
                  <h3>Grant study credits</h3>
                </div>
                <strong aria-label="Current credit balance">
                  {Number(detail.activity.credits).toLocaleString()}
                  <span> current credits</span>
                </strong>
              </div>
              <p>
                Grants are posted to the wallet ledger and recorded with the
                administrator, recipient, and reason. Limit: 10,000 per grant.
              </p>
              {detail.user.id === account.user?.id && (
                <button
                  className="btn light"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCreditAmount("3000");
                    setCreditReason(
                      "Authorized 3,000-credit admin test balance",
                    );
                    setCreditSuccess("");
                  }}
                >
                  Prepare 3,000-credit test grant
                </button>
              )}
              <div className="admin-credit-fields">
                <label>
                  Credits to add
                  <input
                    aria-label="Credits to add"
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                    inputMode="numeric"
                    value={creditAmount}
                    onChange={(e) => {
                      setCreditAmount(e.target.value);
                      setCreditSuccess("");
                    }}
                  />
                </label>
                <label>
                  Reason for the grant
                  <input
                    aria-label="Reason for the credit grant"
                    minLength={5}
                    maxLength={300}
                    value={creditReason}
                    onChange={(e) => {
                      setCreditReason(e.target.value);
                      setCreditSuccess("");
                    }}
                    placeholder="For example: admin test balance"
                  />
                </label>
              </div>
              <button
                className="btn dark"
                disabled={
                  busy ||
                  !/^\d+$/.test(creditAmount) ||
                  Number(creditAmount) < 1 ||
                  Number(creditAmount) > 10000 ||
                  creditReason.trim().length < 5
                }
                onClick={grantCredits}
              >
                {busy ? "Recording grant…" : "Grant credits"}
              </button>
              {creditSuccess && (
                <p role="status" className="admin-status">
                  {creditSuccess}
                </p>
              )}
              <div className="admin-credit-ledger" aria-live="polite">
                <h4>Recent administrator grants</h4>
                {(detail.activity.creditLedger || []).length ? (
                  <ul>
                    {detail.activity.creditLedger.map((entry: any) => (
                      <li key={entry.reference}>
                        <span>
                          +{Number(entry.delta).toLocaleString()} credits
                        </span>
                        <small>{entry.reason}</small>
                        <time dateTime={new Date(entry.at).toISOString()}>
                          {new Date(entry.at).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No administrator grants have been recorded.</p>
                )}
              </div>
            </div>
            <h3>Subscription</h3>
            {detail.activity.subscription ? (
              <p>
                {detail.activity.subscription.tier} ·{" "}
                {detail.activity.subscription.status} · ₹
                {(detail.activity.subscription.amount / 100).toFixed(2)}/month
                {detail.activity.subscription.currentEnd > 0 && (
                  <>
                    {" "}
                    · current cycle ends{" "}
                    {new Date(
                      detail.activity.subscription.currentEnd * 1000,
                    ).toLocaleDateString()}
                  </>
                )}
                {detail.activity.subscription.cancelScheduled &&
                  " · cancellation scheduled"}
              </p>
            ) : (
              <p>No saved monthly subscription.</p>
            )}
            <h3>Recent payment orders</h3>
            {detail.activity.orders.map((o: any) => (
              <p key={o.id}>
                {o.pack} · {o.currency} {(o.amount / 100).toFixed(2)} ·{" "}
                {o.paid ? "Captured" : "Awaiting captured payment"}
              </p>
            ))}
            <h3>Writing</h3>
            {detail.activity.stories.map((s: any) => (
              <p key={s.id}>
                {s.title} · {s.status}
                {s.slug && (
                  <>
                    {" "}
                    · <a href={`/guides/${s.slug}`}>Read published story</a>
                  </>
                )}
              </p>
            ))}
            <h3>Support</h3>
            {detail.activity.tickets.map((t: any) => (
              <p key={t.id}>
                <a href={`/admin/support?ticket=${t.id}`}>{t.subject}</a> ·{" "}
                {t.status}
              </p>
            ))}
            <h3>Signed-in session summary</h3>
            <p className="small">Device class and session timing only. Session tokens and private study content are not shown in this view.</p>
            {(detail.activity.sessions || []).length ? (detail.activity.sessions as any[]).map((session, index) => (
              <p key={`${session.createdAt}-${index}`}>
                {session.device} · {session.method === "oauth" ? "Google sign-in" : "Email sign-in"} · created {session.createdAt ? new Date(session.createdAt).toLocaleString() : "unknown"} · last active {session.lastActiveAt ? new Date(session.lastActiveAt).toLocaleString() : "unknown"} · expires {session.expiresAt ? new Date(session.expiresAt).toLocaleString() : "unknown"}
              </p>
            )) : <p>No active sessions.</p>}
            <h3>Administrator audit trail</h3>
            {(detail.activity.adminEvents || []).length ? (
              <ol className="admin-account-audit">
                {detail.activity.adminEvents.map((event: any) => (
                  <li key={event.id}>
                    <div>
                      <strong>{event.action}</strong>
                      <small>{event.detail || "No reason recorded"}</small>
                    </div>
                    <time dateTime={event.at}>
                      {new Date(event.at).toLocaleString()}
                    </time>
                  </li>
                ))}
              </ol>
            ) : (
              <p>No account-level administrator actions recorded.</p>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
