import { createHash, randomUUID } from "node:crypto";
import { db, transaction } from "@/lib/db";
import { collection, useMongo } from "@/lib/storage/mongo";
import { adminEligibility } from "@/lib/auth/admin";
import type { Account } from "@/lib/auth/server";
import { activeSessions } from "@/lib/auth/session-security";
import { managedUserById } from "@/lib/admin/accounts";
import { audit, auditForTarget } from "@/lib/admin/audit";
import { getAlternateEmail, maskContactEmail } from "@/lib/auth/alternate-email";
import { listIncidentEvidence, placeEvidenceHold, readIncidentEvidence } from "./evidence";

export const SECURITY_EXPORT_SCOPES = ["account_profile", "sessions", "account_audit", "security_evidence", "alternate_contact"] as const;
export type SecurityExportScope = (typeof SECURITY_EXPORT_SCOPES)[number];
type Approval = { actor: string; approvedAt: string; mfaVerifiedAt: string; session: string | null };
export interface SecurityCase {
  id: string;
  targetId: string | null;
  authority: string;
  reference: string;
  verificationNotes: string;
  scopes: SecurityExportScope[];
  evidenceIds: string[];
  legalHold: { requested: boolean; reason: string | null; active: boolean; appliedAt: string | null };
  status: "pending_approval" | "approved" | "approval_error";
  createdBy: string;
  createdAt: string;
  creatorMfaVerifiedAt: string;
  approvals: Approval[];
  approvedAt: string | null;
}
export class SecurityCaseError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
function assertSecurityActor(actor: Account) {
  if (!adminEligibility(actor).security || actor.adminAuthenticated !== true || !actor.adminMfaEnrolled)
    throw new SecurityCaseError("Fresh MFA-verified security administrator access is required.", 403);
}
function setup() {
  db().exec(`CREATE TABLE IF NOT EXISTS security_cases(id TEXT PRIMARY KEY,target_id TEXT,created_at TEXT NOT NULL,payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS security_cases_created ON security_cases(created_at DESC);`);
}
function allowedScopes(value: unknown): SecurityExportScope[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > SECURITY_EXPORT_SCOPES.length)
    throw new SecurityCaseError("Choose at least one allowed evidence scope.");
  const scopes = [...new Set(value)];
  if (scopes.some((scope) => !SECURITY_EXPORT_SCOPES.includes(scope))) throw new SecurityCaseError("The requested evidence scope is not supported.");
  return scopes as SecurityExportScope[];
}
function parseCase(payload: any): SecurityCase {
  return { ...payload, id: String(payload.id), approvals: Array.isArray(payload.approvals) ? payload.approvals : [] };
}
export async function listSecurityCases(actor: Account) {
  assertSecurityActor(actor);
  await audit(actor.id, "security-cases", "security.case.list", "Viewed the case register.");
  if (useMongo()) return (await (await collection("security_cases")).find({}).sort({ createdAt: -1 }).limit(100).toArray()).map((row) => parseCase(row));
  setup();
  return db().prepare("SELECT payload FROM security_cases ORDER BY created_at DESC LIMIT 100").all().map((row) => parseCase(JSON.parse(String(row.payload))));
}
export async function createSecurityCase(actor: Account, input: any) {
  assertSecurityActor(actor);
  const authority = typeof input?.authority === "string" ? input.authority.trim() : "";
  const reference = typeof input?.reference === "string" ? input.reference.trim() : "";
  const verificationNotes = typeof input?.verificationNotes === "string" ? input.verificationNotes.trim() : "";
  const targetId: string | null = input?.targetId === "" || input?.targetId == null ? null : typeof input.targetId === "string" ? input.targetId.trim() : null;
  if (!authority || authority.length > 180 || !reference || reference.length > 120 || verificationNotes.length < 20 || verificationNotes.length > 1500)
    throw new SecurityCaseError("Record the requesting authority, case reference, and at least 20 characters of manual verification notes.");
  if (targetId && !await managedUserById(targetId)) throw new SecurityCaseError("The requested account could not be found.", 404);
  const scopes = allowedScopes(input.scopes);
  if (scopes.some((scope) => scope !== "security_evidence") && !targetId)
    throw new SecurityCaseError("Account data scopes require a specific account ID.");
  const evidenceIds: string[] = Array.isArray(input.evidenceIds)
    ? Array.from(new Set<string>((input.evidenceIds as unknown[]).filter((id): id is string => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))).slice(0, 10)
    : [];
  if (scopes.includes("security_evidence")) {
    if (!evidenceIds.length) throw new SecurityCaseError("Select one or more flagged incident records for the security evidence scope.");
    const available = new Set((await listIncidentEvidence()).map((item) => item.id));
    if (evidenceIds.some((id) => !available.has(id))) throw new SecurityCaseError("An incident evidence record is unavailable or expired.", 409);
  }
  const holdRequested = input?.requestLegalHold === true;
  const holdReason = typeof input?.legalHoldReason === "string" ? input.legalHoldReason.trim() : "";
  if (holdRequested && (!holdReason || holdReason.length < 10 || holdReason.length > 500))
    throw new SecurityCaseError("A legal hold needs a case-specific reason of 10–500 characters.");
  if (holdRequested && (!scopes.includes("security_evidence") || !evidenceIds.length))
    throw new SecurityCaseError("A legal hold must name the selected incident evidence records.");
  const now = new Date().toISOString();
  const value: SecurityCase = {
    id: randomUUID(), targetId, authority, reference, verificationNotes, scopes, evidenceIds,
    legalHold: { requested: holdRequested, reason: holdRequested ? holdReason : null, active: false, appliedAt: null },
    status: "pending_approval", createdBy: actor.id, createdAt: now,
    creatorMfaVerifiedAt: now, approvals: [{ actor: actor.id, approvedAt: now, mfaVerifiedAt: now, session: actor.sessionId || null }], approvedAt: null,
  };
  if (useMongo()) await (await collection("security_cases")).insertOne({ _id: value.id, ...value });
  else { setup(); db().prepare("INSERT INTO security_cases VALUES (?,?,?,?)").run(value.id, value.targetId, value.createdAt, JSON.stringify(value)); }
  await audit(actor.id, value.targetId || value.id, "security.case.create", `Case ${value.reference}; scopes ${value.scopes.join(",")}; evidence count ${value.evidenceIds.length}`);
  return value;
}
async function getCase(id: string): Promise<SecurityCase | null> {
  if (useMongo()) {
    const row = await (await collection("security_cases")).findOne({ _id: id });
    return row ? parseCase(row) : null;
  }
  setup();
  const row = db().prepare("SELECT payload FROM security_cases WHERE id=?").get(id);
  return row ? parseCase(JSON.parse(String(row.payload))) : null;
}
export async function approveSecurityCase(actor: Account, id: string, reason: string) {
  assertSecurityActor(actor);
  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (trimmedReason.length < 10 || trimmedReason.length > 500) throw new SecurityCaseError("Add a separate reviewer note of 10–500 characters.");
  const now = new Date().toISOString();
  const approval: Approval = { actor: actor.id, approvedAt: now, mfaVerifiedAt: now, session: actor.sessionId || null };
  let updated: SecurityCase | null = null;
  if (useMongo()) {
    const cases = await collection("security_cases");
    const current = await cases.findOne({ _id: id, status: "pending_approval", createdBy: { $ne: actor.id }, "approvals.actor": { $ne: actor.id } });
    if (!current) throw new SecurityCaseError("A second, distinct MFA-verified administrator must review a pending case.", 409);
    const raw = await (cases as any).findOneAndUpdate(
      { _id: id, status: "pending_approval", createdBy: { $ne: actor.id }, "approvals.actor": { $ne: actor.id } },
      { $push: { approvals: approval }, $set: { status: "approved", approvedAt: now, reviewerNote: trimmedReason } },
      { returnDocument: "after" },
    );
    if (!raw) throw new SecurityCaseError("This case was reviewed by another administrator. Reload the list.", 409);
    updated = parseCase(raw);
  } else {
    setup();
    updated = transaction(() => {
      const row = db().prepare("SELECT payload FROM security_cases WHERE id=?").get(id);
      if (!row) throw new SecurityCaseError("Case not found.", 404);
      const current = parseCase(JSON.parse(String(row.payload)));
      if (current.status !== "pending_approval" || current.createdBy === actor.id || current.approvals.some((item) => item.actor === actor.id))
        throw new SecurityCaseError("A second, distinct MFA-verified administrator must review a pending case.", 409);
      const next = { ...current, status: "approved" as const, approvedAt: now, approvals: [...current.approvals, approval], reviewerNote: trimmedReason } as SecurityCase;
      db().prepare("UPDATE security_cases SET payload=? WHERE id=? AND created_at=?").run(JSON.stringify(next), id, current.createdAt);
      return next;
    });
  }
  if (updated.legalHold.requested) {
    try {
      await placeEvidenceHold(updated.evidenceIds, updated.id, updated.legalHold.reason || trimmedReason);
      updated = { ...updated, legalHold: { ...updated.legalHold, active: true, appliedAt: now } };
      if (useMongo()) await (await collection("security_cases")).updateOne({ _id: id, status: "approved" }, { $set: { legalHold: updated.legalHold } });
      else db().prepare("UPDATE security_cases SET payload=? WHERE id=?").run(JSON.stringify(updated), id);
    } catch {
      if (useMongo()) await (await collection("security_cases") as any).updateOne({ _id: id, status: "approved" }, { $set: { status: "approval_error" }, $unset: { approvedAt: "", reviewerNote: "" }, $pull: { approvals: { actor: actor.id } } });
      else db().prepare("UPDATE security_cases SET payload=? WHERE id=?").run(JSON.stringify({ ...updated, status: "approval_error", approvedAt: null, approvals: updated.approvals.filter((item) => item.actor !== actor.id) }), id);
      throw new SecurityCaseError("The approval could not place the requested evidence hold. Case export is disabled; investigate storage health.", 503);
    }
  }
  await audit(actor.id, updated.targetId || updated.id, "security.case.approve", `Case ${updated.reference}; second-person approval`);
  if (updated.legalHold.active) await audit(actor.id, updated.id, "security.evidence.hold", `Case ${updated.reference}; ${updated.evidenceIds.length} record(s)`);
  return updated;
}
export async function exportSecurityCase(actor: Account, id: string) {
  assertSecurityActor(actor);
  const record = await getCase(id);
  if (!record) throw new SecurityCaseError("Case not found.", 404);
  if (record.status !== "approved" || new Set(record.approvals.map((item) => item.actor)).size < 2)
    throw new SecurityCaseError("The case needs two distinct MFA-verified administrators before export.", 403);
  await audit(actor.id, record.targetId || record.id, "security.case.export.request", `Case ${record.reference}; selected scopes ${record.scopes.join(",")}`);
  const data: Record<string, unknown> = {};
  const user = record.targetId ? await managedUserById(record.targetId) : null;
  if (record.scopes.includes("account_profile") && user) {
    data.account = { id: user.id, displayName: user.name, primaryEmail: user.email, primaryEmailVerified: user.verified, workspace: user.workspace, accessStatus: user.control.status, administratorRole: user.control.role, createdAt: user.createdAt };
  }
  if (record.scopes.includes("sessions") && record.targetId)
    data.sessions = (await activeSessions(record.targetId, null)).map(({ device, method, createdAt, lastActiveAt, expiresAt }) => ({ device, method, createdAt, lastActiveAt, expiresAt }));
  if (record.scopes.includes("account_audit") && record.targetId) data.accountAudit = await auditForTarget(record.targetId);
  if (record.scopes.includes("alternate_contact") && record.targetId) {
    const contact = await getAlternateEmail(record.targetId);
    data.alternateContact = contact ? { email: contact.email, verifiedAt: contact.verifiedAt } : null;
    if (contact) await audit(actor.id, record.targetId, "security.alternate_contact.export", `Case ${record.reference}`);
  }
  if (record.scopes.includes("security_evidence")) {
    const evidence = [];
    for (const evidenceId of record.evidenceIds) {
      const metadata = (await listIncidentEvidence()).find((item) => item.id === evidenceId);
      if (!metadata) continue;
      await audit(actor.id, record.id, "security.evidence.read", `Case ${record.reference}; incident ${evidenceId}`);
      const raw = await readIncidentEvidence(evidenceId);
      evidence.push({ ...metadata, publicIp: raw.available ? raw.ip : null, rawIpStatus: raw.available ? "decrypted-for-approved-case" : raw.reason });
    }
    data.securityEvidence = evidence;
  }
  const payload = { case: { id: record.id, authority: record.authority, reference: record.reference, verificationNotes: record.verificationNotes, scopes: record.scopes, createdAt: record.createdAt, createdBy: record.createdBy, approvals: record.approvals.map(({ actor: approver, approvedAt, mfaVerifiedAt }) => ({ administratorId: approver, approvedAt, mfaVerifiedAt })), legalHold: record.legalHold }, data };
  const canonical = JSON.stringify(payload);
  const checksum = createHash("sha256").update(canonical).digest("hex");
  await audit(actor.id, record.targetId || record.id, "security.case.export", `Case ${record.reference}; SHA-256 ${checksum}`);
  return { ...payload, checksum: { algorithm: "SHA-256", value: checksum }, exportedAt: new Date().toISOString() };
}
export function maskSecurityContact(email: string | null | undefined) { return maskContactEmail(email); }
