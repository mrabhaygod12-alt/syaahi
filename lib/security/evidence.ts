import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { clientIp } from "@/lib/ratelimit";
import { db, transaction } from "@/lib/db";
import { collection, mongoTransaction, useMongo } from "@/lib/storage/mongo";
import ipaddr from "ipaddr.js";
import { audit } from "@/lib/admin/audit";

const RETENTION_MS = 90 * 86400000;
const runtime = globalThis as typeof globalThis & { syaahiEvidenceCleanup?: ReturnType<typeof setInterval> };
function isPublicAddress(address: string) {
  try { return ipaddr.process(address).range() === "unicast"; }
  catch { return false; }
}
function keyBytes() {
  const configured = process.env.SECURITY_EVIDENCE_KEY;
  if (!configured) return null;
  try {
    const key = Buffer.from(configured, "base64");
    return key.length === 32 ? key : null;
  } catch { return null; }
}
function setup() {
  db().exec(`CREATE TABLE IF NOT EXISTS security_evidence (
    id TEXT PRIMARY KEY, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, auth_tag TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at INTEGER NOT NULL, legal_hold INTEGER NOT NULL DEFAULT 0,
    hold_case TEXT, hold_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS security_evidence_expiry ON security_evidence(expires_at,legal_hold);`);
}
export function evidenceKeyConfigured() { return !!keyBytes(); }
export async function captureIncidentEvidence(req: Request, incidentId: string) {
  const ip = clientIp(req);
  const key = keyBytes();
  if (!key || !isPublicAddress(ip) || incidentId.length !== 64) return false;
  await expiredEvidenceBeforeDelete();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(ip, "utf8"), cipher.final()]);
  const record = {
    _id: incidentId,
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + RETENTION_MS),
    legalHold: false,
    region: null,
    vpnProxy: { status: "unknown", source: null, confidence: null },
  };
  if (!runtime.syaahiEvidenceCleanup) {
    runtime.syaahiEvidenceCleanup = setInterval(() => {
      void expiredEvidenceBeforeDelete().catch(() => {});
    }, 60 * 60_000);
    runtime.syaahiEvidenceCleanup.unref();
  }
  if (useMongo()) {
    const { _id: _ignored, ...insert } = record;
    void _ignored;
    await (await collection("security_evidence")).updateOne({ _id: incidentId }, { $setOnInsert: insert }, { upsert: true });
    return true;
  }
  setup();
  db().prepare("INSERT OR IGNORE INTO security_evidence(id,ciphertext,iv,auth_tag,created_at,expires_at,legal_hold) VALUES (?,?,?,?,?,?,0)")
    .run(incidentId, record.ciphertext, record.iv, record.authTag, record.createdAt.toISOString(), record.expiresAt.getTime());
  return true;
}
export async function listIncidentEvidence() {
  await expiredEvidenceBeforeDelete();
  const now = Date.now();
  if (useMongo()) {
    return (await (await collection("security_evidence")).find({ $or: [{ expiresAt: { $gt: new Date(now) } }, { legalHold: true }] }, { projection: { ciphertext: 0, iv: 0, authTag: 0 } }).sort({ createdAt: -1 }).limit(100).toArray()).map((row) => ({
      id: String(row._id), createdAt: new Date(row.createdAt).toISOString(), expiresAt: row.legalHold || !row.expiresAt ? null : new Date(row.expiresAt).toISOString(),
      legalHold: !!row.legalHold, region: row.region || null, vpnProxy: row.vpnProxy || { status: "unknown", source: null, confidence: null },
    }));
  }
  setup();
  return db().prepare("SELECT id,created_at,expires_at,legal_hold FROM security_evidence WHERE expires_at>? OR legal_hold=1 ORDER BY created_at DESC LIMIT 100").all(now).map((row) => ({
    id: String(row.id), createdAt: String(row.created_at), expiresAt: row.legal_hold ? null : new Date(Number(row.expires_at)).toISOString(),
    legalHold: !!row.legal_hold, region: null, vpnProxy: { status: "unknown", source: null, confidence: null },
  }));
}
export async function readIncidentEvidence(id: string) {
  const key = keyBytes();
  if (!key) return { available: false as const, reason: "Encryption key is not configured." };
  let row: any;
  if (useMongo()) row = await (await collection("security_evidence")).findOne({ _id: id, $or: [{ expiresAt: { $gt: new Date() } }, { legalHold: true }] });
  else {
    setup();
    row = db().prepare("SELECT * FROM security_evidence WHERE id=? AND (expires_at>? OR legal_hold=1)").get(id, Date.now());
  }
  if (!row) return { available: false as const, reason: "Evidence has expired or is unavailable." };
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.iv, "base64"));
    decipher.setAuthTag(Buffer.from(row.authTag || row.auth_tag, "base64"));
    const ip = Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8");
    if (!isPublicAddress(ip)) return { available: false as const, reason: "Stored evidence failed address validation." };
    return { available: true as const, ip };
  } catch {
    return { available: false as const, reason: "Evidence could not be decrypted with the configured key." };
  }
}
export async function placeEvidenceHold(ids: string[], caseId: string, reason: string) {
  if (!ids.length) throw new Error("A legal hold needs selected evidence records.");
  if (useMongo()) {
    await mongoTransaction(async (database, session) => {
      const evidence = database.collection<any>("security_evidence");
      const available = await evidence.countDocuments({ _id: { $in: ids }, expiresAt: { $gt: new Date() }, legalHold: { $ne: true } }, { session });
      if (available !== ids.length) throw new Error("One or more incident records expired or already have a legal hold.");
      await evidence.updateMany({ _id: { $in: ids }, expiresAt: { $gt: new Date() }, legalHold: { $ne: true } }, { $set: { legalHold: true, expiresAt: null, holdCase: caseId, holdReason: reason.slice(0, 500) } }, { session });
    });
    return;
  }
  setup();
  transaction(() => {
    const placeholders = ids.map(() => "?").join(",");
    const count = Number(db().prepare(`SELECT COUNT(*) AS count FROM security_evidence WHERE expires_at>? AND legal_hold=0 AND id IN (${placeholders})`).get(Date.now(), ...ids)?.count || 0);
    if (count !== ids.length) throw new Error("One or more incident records expired or already have a legal hold.");
    const update = db().prepare("UPDATE security_evidence SET legal_hold=1,expires_at=0,hold_case=?,hold_reason=? WHERE id=? AND legal_hold=0");
    for (const id of ids) update.run(caseId, reason.slice(0, 500), id);
  });
}
export async function expiredEvidenceBeforeDelete() {
  if (useMongo()) {
    const evidence = await collection("security_evidence");
    const rows = await evidence.find({ expiresAt: { $type: "date", $lte: new Date() }, legalHold: { $ne: true } }, { projection: { _id: 1 } }).sort({ expiresAt: 1 }).limit(1000).toArray();
    if (!rows.length) return 0;
    for (const row of rows) await audit("system", String(row._id), "security.evidence.expire", "90-day incident evidence retention expired.");
    const result = await evidence.deleteMany({ _id: { $in: rows.map((row) => row._id) }, expiresAt: { $type: "date", $lte: new Date() }, legalHold: { $ne: true } });
    return result.deletedCount;
  }
  setup();
  const expired = db().prepare("SELECT id FROM security_evidence WHERE expires_at<? AND legal_hold=0 LIMIT 1000").all(Date.now()).map((row) => String(row.id));
  for (const id of expired) await audit("system", id, "security.evidence.expire", "90-day incident evidence retention expired.");
  if (!expired.length) return 0;
  return db().prepare(`DELETE FROM security_evidence WHERE legal_hold=0 AND id IN (${expired.map(() => "?").join(",")})`).run(...expired).changes;
}
