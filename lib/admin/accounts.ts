import { createHash, randomUUID } from "node:crypto";
import { db, transaction } from "@/lib/db";
import { collection, mongoTransaction, useMongo } from "@/lib/storage/mongo";
import { readState } from "@/lib/study/state";
import {
  DEFAULT_CONTROL,
  type AccountControl,
  type AdminRole,
} from "@/lib/auth/session-security";
import { adminEligibility } from "@/lib/auth/admin";
import type { Account } from "@/lib/auth/server";
import { auditSetup, type AdminEvent } from "./audit";
export class AdminInputError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export const ROLES: AdminRole[] = [
  "none",
  "admin",
  "editor",
  "support",
  "billing",
  "security",
];
export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  lastActiveAt: string;
  workspace: "student" | "writer";
  verified: boolean;
  control: AccountControl;
}
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function ensureSessionDeviceTable() {
  db().exec("CREATE TABLE IF NOT EXISTS session_devices (id TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE, payload TEXT NOT NULL)");
}
export type UserSort = "id_asc" | "id_desc" | "created_desc" | "last_active_desc";
export interface ManagedUserQuery {
  q?: string;
  status?: string;
  workspace?: string;
  role?: string;
  verified?: string;
  sort?: UserSort;
  cursor?: string;
  limit?: number;
}
function decodeCursor(cursor: string | undefined, sort: UserSort, filterKey: string) {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      value?.sort !== sort ||
      value?.filterKey !== filterKey ||
      typeof value.key !== "string" ||
      typeof value.id !== "string" ||
      value.key.length > 200 ||
      value.id.length > 100
    ) throw new Error();
    return value as { sort: UserSort; key: string; id: string; filterKey: string };
  } catch {
    throw new AdminInputError("This page link expired. Refresh the account list.");
  }
}
export async function managedUsers(query: ManagedUserQuery = {}) {
  const q = (query.q || "").trim();
  const status = query.status || "all";
  const workspace = query.workspace || "all";
  const role = query.role || "all";
  const verified = query.verified || "all";
  const sort = query.sort || "created_desc";
  const limit = Math.max(1, Math.min(100, Math.floor(query.limit || 25)));
  const filterKey = createHash("sha256").update(JSON.stringify({ q, status, workspace, role, verified, sort })).digest("hex");
  const cursor = decodeCursor(query.cursor, sort, filterKey);
  if (
    q.length > 120 ||
    !["all", "active", "suspended", "deleted"].includes(status) ||
    !["all", "student", "writer"].includes(workspace) ||
    !["all", "none", "admin", "editor", "support", "billing", "security"].includes(role) ||
    !["all", "verified", "unverified"].includes(verified) ||
    !["id_asc", "id_desc", "created_desc", "last_active_desc"].includes(sort)
  ) throw new AdminInputError("Invalid user filter.");
  let rows: any[];
  if (useMongo()) {
    const now = new Date();
    const order = sort === "id_asc" ? { _id: 1 } : sort === "id_desc" ? { _id: -1 } : sort === "created_desc" ? { createdAt: -1, _id: 1 } : { lastActiveAt: -1, _id: 1 };
    const match: any = q
      ? { $or: ["email", "name", "_id"].map((k) => ({ [k]: { $regex: literal(q), $options: "i" } })) }
      : {};
    rows = await (
      await collection("users")
    )
      .aggregate([
        { $match: match },
        {
          $lookup: {
            from: "study_state",
            let: { key: { $concat: ["$_id", ":account-control"] } },
            pipeline: [
              { $match: { $expr: { $eq: ["$_id", "$$key"] } } },
              { $project: { payload: 1 } },
            ],
            as: "access",
          },
        },
        {
          $set: {
            control: {
              $ifNull: [
                { $arrayElemAt: ["$access.payload", 0] },
                DEFAULT_CONTROL,
              ],
            },
          },
        },
        ...(status === "all" ? [] : [{ $match: { "control.status": status } }]),
        ...(workspace === "all" ? [] : [{ $match: { workspace } }]),
        ...(role === "all" ? [] : [{ $match: role === "none" ? { "control.role": null } : { "control.role": role } }]),
        {
          $lookup: {
            from: "verified_accounts",
            localField: "_id",
            foreignField: "_id",
            as: "verification",
          },
        },
        ...(verified === "all" ? [] : [{ $match: { $expr: verified === "verified" ? { $or: [{ $eq: ["$verified", true] }, { $gt: [{ $size: "$verification" }, 0] }, { $gt: ["$verifiedAt", null] }] } : { $and: [{ $ne: ["$verified", true] }, { $eq: [{ $size: "$verification" }, 0] }, { $eq: ["$verifiedAt", null] }] } } }]),
        {
          $lookup: {
            from: "sessions",
            let: { owner: "$_id" },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ["$user", "$$owner"] }, { $gt: ["$expiresAt", now] }] } } },
              { $project: { _id: 0, lastActiveAt: { $ifNull: ["$device.lastActiveAt", "$device.createdAt"] } } },
              { $sort: { lastActiveAt: -1 } },
              { $limit: 1 },
            ],
            as: "recentSession",
          },
        },
        { $set: { lastActiveAt: { $ifNull: [{ $arrayElemAt: ["$recentSession.lastActiveAt", 0] }, "$createdAt"] } } },
        ...(cursor ? [{ $match: sort === "id_asc" ? { _id: { $gt: cursor.key } } : sort === "id_desc" ? { _id: { $lt: cursor.key } } : { $or: [{ [sort === "created_desc" ? "createdAt" : "lastActiveAt"]: { $lt: cursor.key } }, { [sort === "created_desc" ? "createdAt" : "lastActiveAt"]: cursor.key, _id: { $gt: cursor.id } }] } }] : []),
        { $sort: order },
        { $limit: limit + 1 },
        {
          $project: {
            _id: 1,
            email: 1,
            name: 1,
            createdAt: 1,
            lastActiveAt: 1,
            workspace: 1,
            control: 1,
            verified: {
              $or: [
                { $eq: ["$verified", true] },
                { $gt: [{ $size: "$verification" }, 0] },
                { $gt: ["$verifiedAt", null] },
              ],
            },
          },
        },
      ])
      .toArray();
  } else {
    await readState("@admin", "setup", null);
    ensureSessionDeviceTable();
    const term = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
    const orderBy = sort === "id_asc" ? "id ASC" : sort === "id_desc" ? "id DESC" : sort === "created_desc" ? "created_at DESC,id ASC" : "last_active_at DESC,id ASC";
    const where = ["(email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\')"];
    const args: any[] = [term, term, term];
    if (status !== "all") { where.push("COALESCE(json_extract(payload,'$.status'),'active')=?"); args.push(status); }
    if (workspace !== "all") { where.push("workspace=?"); args.push(workspace); }
    if (role === "none") where.push("json_extract(payload,'$.role') IS NULL");
    else if (role !== "all") { where.push("json_extract(payload,'$.role')=?"); args.push(role); }
    if (verified === "verified") where.push("verified=1");
    else if (verified === "unverified") where.push("verified=0");
    const cursorColumn = sort === "created_desc" ? "created_at" : "last_active_at";
    if (cursor) {
      if (sort === "id_asc") { where.push("id > ?"); args.push(cursor.key); }
      else if (sort === "id_desc") { where.push("id < ?"); args.push(cursor.key); }
      else { where.push(`(${cursorColumn} < ? OR (${cursorColumn} = ? AND id > ?))`); args.push(cursor.key, cursor.key, cursor.id); }
    }
    rows = db().prepare(`WITH account_rows AS (
      SELECT u.id,u.email,u.name,u.created_at,u.workspace,
      COALESCE(a.payload,'{}') AS payload,
      EXISTS(SELECT 1 FROM verified_accounts v WHERE v.user_id=u.id) AS verified,
      COALESCE((SELECT MAX(COALESCE(json_extract(d.payload,'$.lastActiveAt'),json_extract(d.payload,'$.createdAt'))) FROM sessions s LEFT JOIN session_devices d ON d.id=s.token_hash WHERE s.user_id=u.id AND s.expires>?),u.created_at) AS last_active_at
      FROM users u LEFT JOIN study_state a ON a.id=u.id||':account-control'
    ) SELECT * FROM account_rows WHERE ${where.join(" AND ")} ORDER BY ${orderBy} LIMIT ?`).all(Date.now(), ...args, limit + 1).map((r) => ({
      _id: r.id, ...r, createdAt: r.created_at, lastActiveAt: r.last_active_at,
      control: r.payload ? JSON.parse(String(r.payload)) : DEFAULT_CONTROL,
    }));
  }
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const users = pageRows.map((r) => ({
    id: String(r._id),
    email: String(r.email),
    name: String(r.name),
    createdAt: String(r.createdAt),
    lastActiveAt: String(r.lastActiveAt || r.createdAt),
    workspace: r.workspace === "writer" ? "writer" : "student",
    verified: !!r.verified,
    control: { ...DEFAULT_CONTROL, ...r.control },
  }));
  const last = users.at(-1);
  const key = last ? sort === "id_asc" || sort === "id_desc" ? last.id : sort === "created_desc" ? last.createdAt : last.lastActiveAt : "";
  return { users, nextCursor: hasMore && last ? Buffer.from(JSON.stringify({ sort, key, id: last.id, filterKey })).toString("base64url") : null, limit };
}
export async function managedUserById(id: string): Promise<ManagedUser | null> {
  if (!id || id.length > 100) return null;
  let row: any;
  if (useMongo()) {
    const users = await collection("users");
    const u = await users.findOne({ _id: id });
    if (!u) return null;
    const [controlState, verification, session] = await Promise.all([
      collection("study_state").then((c) => c.findOne({ _id: `${id}:account-control` })),
      collection("verified_accounts").then((c) => c.findOne({ _id: id })),
      collection("sessions").then((c) => c.find({ user: id, expiresAt: { $gt: new Date() } }).sort({ "device.lastActiveAt": -1 }).limit(1).next()),
    ]);
    row = {
      _id: id,
      email: u.email,
      name: u.name,
      workspace: u.workspace,
      createdAt: u.createdAt,
      lastActiveAt: session?.device?.lastActiveAt || session?.device?.createdAt || u.createdAt,
      verified: u.verified === true || !!verification || !!u.verifiedAt,
      control: controlState?.payload || DEFAULT_CONTROL,
    };
  } else {
    await readState("@admin", "setup", null);
    ensureSessionDeviceTable();
    row = db().prepare(`SELECT u.id AS _id,u.email,u.name,u.created_at AS createdAt,u.workspace,
      COALESCE(json_extract(a.payload,'$.lastActiveAt'),json_extract(a.payload,'$.createdAt'),u.created_at) AS lastActiveAt,
      EXISTS(SELECT 1 FROM verified_accounts v WHERE v.user_id=u.id) AS verified,
      c.payload AS controlPayload
      FROM users u LEFT JOIN study_state c ON c.id=u.id||':account-control'
      LEFT JOIN session_devices a ON a.id=(SELECT s.token_hash FROM sessions s WHERE s.user_id=u.id AND s.expires>? ORDER BY s.expires DESC LIMIT 1)
      WHERE u.id=?`).get(Date.now(), id);
    if (row) row.control = row.controlPayload ? JSON.parse(String(row.controlPayload)) : DEFAULT_CONTROL;
  }
  return row ? {
    id: String(row._id), email: String(row.email), name: String(row.name),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    lastActiveAt: row.lastActiveAt instanceof Date ? row.lastActiveAt.toISOString() : String(row.lastActiveAt || row.createdAt),
    workspace: row.workspace === "writer" ? "writer" : "student", verified: !!row.verified,
    control: { ...DEFAULT_CONTROL, ...row.control },
  } : null;
}
export async function privateStudyDocumentCount(owner: string) {
  if (useMongo()) return (await collection("study_documents")).countDocuments({ owner, deletedAt: { $exists: false } });
  db().exec("CREATE TABLE IF NOT EXISTS study_documents (id TEXT PRIMARY KEY, owner TEXT NOT NULL, payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS study_documents_owner ON study_documents(owner)");
  return Number(db().prepare("SELECT COUNT(*) AS count FROM study_documents WHERE owner=?").get(owner)?.count || 0);
}
export async function supportAgents() {
  const ids = (process.env.SUPPORT_ADMIN_IDS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const emails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (useMongo())
    return (
      await (
        await collection("users")
      )
        .aggregate([
          {
            $lookup: {
              from: "study_state",
              let: { key: { $concat: ["$_id", ":account-control"] } },
              pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$key"] } } }],
              as: "access",
            },
          },
          {
            $set: {
              c: {
                $ifNull: [
                  { $arrayElemAt: ["$access.payload", 0] },
                  DEFAULT_CONTROL,
                ],
              },
            },
          },
          {
            $match: {
              "c.status": "active",
              $or: [
                { "c.role": { $in: ["admin", "support"] } },
                {
                  "c.role": null,
                  $or: [{ _id: { $in: ids } }, { email: { $in: emails } }],
                },
              ],
            },
          },
          { $sort: { name: 1, _id: 1 } },
          { $limit: 100 },
          { $project: { _id: 1, name: 1 } },
        ])
        .toArray()
    ).map((r) => ({ id: String(r._id), name: String(r.name) }));
  await readState("@admin", "setup", null);
  const clause = (values: string[]) =>
    values.length ? values.map(() => "?").join(",") : "NULL";
  return db()
    .prepare(
      `SELECT u.id,u.name FROM users u LEFT JOIN study_state a ON a.id=u.id||':account-control' WHERE COALESCE(json_extract(a.payload,'$.status'),'active')='active' AND (json_extract(a.payload,'$.role') IN ('admin','support') OR (json_extract(a.payload,'$.role') IS NULL AND (u.id IN (${clause(ids)}) OR lower(u.email) IN (${clause(emails)})))) ORDER BY u.name,u.id LIMIT 100`,
    )
    .all(...ids, ...emails)
    .map((r) => ({ id: String(r.id), name: String(r.name) }));
}
export async function changeManagedUser(actor: Account, input: any) {
  if (
    !adminEligibility(actor).users ||
    (!actor.adminAuthenticated &&
      (process.env.NODE_ENV === "production" ||
        process.env.ADMIN_MFA_ENFORCE === "1" ||
        actor.adminMfaEnrolled))
  )
    throw new AdminInputError(
      "Verified user-administrator access required.",
      403,
    );
  if (
    !input ||
    typeof input.id !== "string" ||
    input.id.length > 80 ||
    !Number.isInteger(input.version) ||
    input.version < 0 ||
    typeof input.reason !== "string" ||
    input.reason.trim().length < 5 ||
    input.reason.length > 500 ||
    !["edit", "access", "role"].includes(input.action)
  )
    throw new AdminInputError(
      "Include a valid user, current version, action and reason (5–500 characters).",
    );
  if (
    (input.action === "access" &&
      !["active", "suspended", "deleted"].includes(input.status)) ||
    (input.action === "role" && !ROLES.includes(input.role))
  )
    throw new AdminInputError("Invalid account status or role.");
  if (
    input.action === "edit" &&
    (typeof input.name !== "string" ||
      input.name.trim().length < 2 ||
      input.name.trim().length > 80)
  )
    throw new AdminInputError("Use a name of 2–80 characters.");
  if (input.id === actor.id && input.action !== "edit")
    throw new AdminInputError(
      "Another verified administrator must change your own role or access.",
    );
  const event: AdminEvent = {
    id: randomUUID(),
    actor: actor.id,
    target: input.id,
    action: "account." + input.action,
    at: new Date().toISOString(),
    detail: input.reason.trim(),
  };
  const compute = (old: AccountControl) => {
    if (old.version !== input.version)
      throw new AdminInputError(
        "This account changed. Reload before applying another change.",
        409,
      );
    return {
      ...old,
      ...(input.action === "role"
        ? { role: input.role }
        : input.action === "access"
          ? { status: input.status }
          : {}),
      version: old.version + 1,
      updatedAt: event.at,
      reason: event.detail,
    };
  };
  const emailRoots = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (useMongo())
    return mongoTransaction(async (d, session) => {
      await d
        .collection<any>("admin_guard")
        .updateOne(
          { _id: "roles" },
          { $inc: { revision: 1 } },
          { upsert: true, session },
        );
      const users = d.collection<any>("users"),
        state = d.collection<any>("study_state"),
        u = await users.findOne({ _id: input.id }, { session });
      if (!u) throw new AdminInputError("User not found.", 404);
      const id = input.id + ":account-control",
        old =
          (await state.findOne({ _id: id }, { session }))?.payload ||
          DEFAULT_CONTROL,
        next = compute(old);
      const wasRoot =
        old.status === "active" &&
        (old.role === "admin" ||
          (old.role === null && emailRoots.includes(u.email.toLowerCase())));
      const remainsRoot =
        next.status === "active" &&
        (next.role === "admin" ||
          (next.role === null && emailRoots.includes(u.email.toLowerCase())));
      if (wasRoot && !remainsRoot) {
        const roots = await users
          .aggregate(
            [
              {
                $lookup: {
                  from: "study_state",
                  let: { key: { $concat: ["$_id", ":account-control"] } },
                  pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$key"] } } }],
                  as: "access",
                },
              },
              {
                $set: {
                  c: {
                    $ifNull: [
                      { $arrayElemAt: ["$access.payload", 0] },
                      DEFAULT_CONTROL,
                    ],
                  },
                },
              },
              {
                $match: {
                  "c.status": "active",
                  $or: [
                    { "c.role": "admin" },
                    { "c.role": null, email: { $in: emailRoots } },
                  ],
                },
              },
              { $count: "n" },
            ],
            { session },
          )
          .toArray();
        if (Number(roots[0]?.n || 0) <= 1)
          throw new AdminInputError(
            "Keep at least one active user administrator.",
          );
      }
      await state.updateOne(
        { _id: id },
        { $set: { owner: input.id, payload: next } },
        { upsert: true, session },
      );
      if (input.action === "edit")
        await users.updateOne(
          { _id: input.id },
          { $set: { name: input.name.trim() } },
          { session },
        );
      else
        await d
          .collection("sessions")
          .deleteMany({ user: input.id }, { session });
      await d
        .collection<any>("admin_audit")
        .insertOne(
          {
            _id: event.id,
            ...event,
            expiresAt: new Date(Date.now() + 180 * 86400000),
          },
          { session },
        );
      return next;
    });
  await readState("@admin", "setup", null);
  auditSetup();
  return transaction(() => {
    const u = db()
      .prepare("SELECT id,email FROM users WHERE id=?")
      .get(input.id);
    if (!u) throw new AdminInputError("User not found.", 404);
    const key = input.id + ":account-control",
      row = db().prepare("SELECT payload FROM study_state WHERE id=?").get(key),
      old = row ? JSON.parse(String(row.payload)) : DEFAULT_CONTROL,
      next = compute(old);
    if (
      old.status === "active" &&
      (old.role === "admin" ||
        (old.role === null &&
          emailRoots.includes(String(u.email).toLowerCase()))) &&
      !(
        next.status === "active" &&
        (next.role === "admin" ||
          (next.role === null &&
            emailRoots.includes(String(u.email).toLowerCase())))
      )
    ) {
      const roots = db()
        .prepare(
          "SELECT u.email,a.payload FROM users u LEFT JOIN study_state a ON a.id=u.id||':account-control'",
        )
        .all()
        .filter((r) => {
          const c = r.payload ? JSON.parse(String(r.payload)) : DEFAULT_CONTROL;
          return (
            c.status === "active" &&
            (c.role === "admin" ||
              (c.role === null &&
                emailRoots.includes(String(r.email).toLowerCase())))
          );
        });
      if (roots.length <= 1)
        throw new AdminInputError(
          "Keep at least one active user administrator.",
        );
    }
    db()
      .prepare(
        "INSERT INTO study_state VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(key, input.id, JSON.stringify(next));
    if (input.action === "edit")
      db()
        .prepare("UPDATE users SET name=? WHERE id=?")
        .run(input.name.trim(), input.id);
    else db().prepare("DELETE FROM sessions WHERE user_id=?").run(input.id);
    db()
      .prepare("INSERT INTO admin_audit VALUES (?,?,?)")
      .run(event.id, event.at, JSON.stringify(event));
    return next;
  });
}
