import { createHash, randomBytes } from "node:crypto";
import { db, transaction } from "@/lib/db";
import { collection, useMongo } from "@/lib/storage/mongo";

export class AlternateEmailError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const normalized = (value: string) => value.trim().toLowerCase();
function setup() {
  db().exec(`CREATE TABLE IF NOT EXISTS alternate_emails (
    user_id TEXT PRIMARY KEY, email TEXT NOT NULL, email_lower TEXT NOT NULL UNIQUE,
    verified_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alternate_email_tokens (
    user_id TEXT PRIMARY KEY, email TEXT NOT NULL, email_lower TEXT NOT NULL UNIQUE,
    token_hash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
  );`);
}
export function maskContactEmail(email: string | null | undefined) {
  if (!email) return null;
  const [name, domain] = email.split("@");
  if (!domain) return "••••";
  const visible = name.length > 2 ? `${name.slice(0, 1)}•••${name.slice(-1)}` : `${name.slice(0, 1)}•`;
  return `${visible}@${domain}`;
}
export async function getAlternateEmail(owner: string) {
  if (useMongo()) {
    const row = await (await collection("alternate_emails")).findOne({ user: owner });
    return row ? { email: String(row.email), verifiedAt: String(row.verifiedAt) } : null;
  }
  setup();
  const row = db().prepare("SELECT email,verified_at FROM alternate_emails WHERE user_id=?").get(owner);
  return row ? { email: String(row.email), verifiedAt: String(row.verified_at) } : null;
}
export async function requestAlternateEmail(owner: string, primaryEmail: string, rawEmail: unknown) {
  if (typeof rawEmail !== "string" || rawEmail.length > 254) throw new AlternateEmailError("Enter a valid contact email.");
  const email = rawEmail.trim();
  const emailLower = normalized(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || emailLower === normalized(primaryEmail))
    throw new AlternateEmailError("Use a different, valid email address.");
  const token = randomBytes(32).toString("hex");
  const tokenHash = digest(token);
  const expires = Date.now() + 60 * 60 * 1000;
  if (useMongo()) {
    const [users, verified, tokens] = await Promise.all([
      collection("users"), collection("alternate_emails"), collection("alternate_email_tokens"),
    ]);
    if (await users.findOne({ email: emailLower }, { projection: { _id: 1 } }))
      throw new AlternateEmailError("That address is already used by an account.", 409);
    if (await verified.findOne({ emailLower }, { projection: { _id: 1 } }))
      throw new AlternateEmailError("That address is already used as a contact email.", 409);
    try {
      await tokens.updateOne({ user: owner }, { $set: { email, emailLower, tokenHash, expiresAt: new Date(expires) } }, { upsert: true });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) throw new AlternateEmailError("That address is already pending verification.", 409);
      throw error;
    }
  } else {
    setup();
    const used = db().prepare("SELECT 1 FROM users WHERE lower(email)=? UNION SELECT 1 FROM alternate_emails WHERE email_lower=? LIMIT 1").get(emailLower, emailLower);
    if (used) throw new AlternateEmailError("That address is already used by an account.", 409);
    try {
      db().prepare("INSERT INTO alternate_email_tokens VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,email_lower=excluded.email_lower,token_hash=excluded.token_hash,expires=excluded.expires").run(owner, email, emailLower, tokenHash, expires);
    } catch { throw new AlternateEmailError("That address is already pending verification.", 409); }
  }
  return { token, email, expiresAt: new Date(expires).toISOString() };
}
export async function verifyAlternateEmail(owner: string, token: unknown) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    throw new AlternateEmailError("Verification link is invalid or expired.");
  const tokenHash = digest(token);
  if (useMongo()) {
    const tokens = await collection("alternate_email_tokens");
    const pending = await tokens.findOne({ user: owner, tokenHash, expiresAt: { $gt: new Date() } });
    if (!pending) throw new AlternateEmailError("Verification link is invalid or expired.");
    if (await (await collection("users")).findOne({ email: pending.emailLower }, { projection: { _id: 1 } }))
      throw new AlternateEmailError("That address is now used by an account and cannot be added as a contact email.", 409);
    try {
      await (await collection("alternate_emails")).updateOne(
        { user: owner },
        { $set: { user: owner, email: pending.email, emailLower: pending.emailLower, verifiedAt: new Date().toISOString() } },
        { upsert: true },
      );
    } catch { throw new AlternateEmailError("That address is already in use.", 409); }
    await tokens.deleteOne({ _id: pending._id, tokenHash });
  } else {
    setup();
    const pending = db().prepare("SELECT email,email_lower FROM alternate_email_tokens WHERE user_id=? AND token_hash=? AND expires>?").get(owner, tokenHash, Date.now());
    if (!pending) throw new AlternateEmailError("Verification link is invalid or expired.");
    if (db().prepare("SELECT 1 FROM users WHERE lower(email)=? LIMIT 1").get(pending.email_lower))
      throw new AlternateEmailError("That address is now used by an account and cannot be added as a contact email.", 409);
    try {
      transaction(() => {
      db().prepare("INSERT INTO alternate_emails VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,email_lower=excluded.email_lower,verified_at=excluded.verified_at").run(owner, pending.email, pending.email_lower, new Date().toISOString());
      db().prepare("DELETE FROM alternate_email_tokens WHERE user_id=? AND token_hash=?").run(owner, tokenHash);
      });
    } catch {
      throw new AlternateEmailError("That address is already in use.", 409);
    }
  }
  return getAlternateEmail(owner);
}
export async function removeAlternateEmail(owner: string) {
  if (useMongo()) {
    await Promise.all([
      collection("alternate_emails").then((c) => c.deleteOne({ user: owner })),
      collection("alternate_email_tokens").then((c) => c.deleteOne({ user: owner })),
    ]);
    return;
  }
  setup();
  db().prepare("DELETE FROM alternate_email_tokens WHERE user_id=?").run(owner);
  db().prepare("DELETE FROM alternate_emails WHERE user_id=?").run(owner);
}
export async function cancelAlternateEmailRequest(owner: string) {
  if (useMongo()) {
    await (await collection("alternate_email_tokens")).deleteOne({ user: owner });
    return;
  }
  setup();
  db().prepare("DELETE FROM alternate_email_tokens WHERE user_id=?").run(owner);
}
