import { collection, useMongo, mongoTransaction } from "@/lib/storage/mongo";
import { db, transaction } from "@/lib/db";
import {
  assertQueryString,
  InputValidationError,
} from "@/lib/security/validation";
export interface WorkspaceRecord {
  id: string;
  owner: string;
  kind: string;
  updatedAt: string;
}
export interface RecordsQueryOptions {
  limit?: number;
  offset?: number;
  query?: string;
}

function normalizeRecordsOptions(options?: RecordsQueryOptions) {
  let limit = 80;
  let offset = 0;
  let query = "";
  if (options?.limit !== undefined) {
    if (
      typeof options.limit !== "number" ||
      !Number.isFinite(options.limit) ||
      options.limit < 1
    ) {
      throw new InputValidationError();
    }
    limit = Math.max(1, Math.min(1000, Math.floor(options.limit)));
  }
  if (options?.offset !== undefined) {
    if (
      typeof options.offset !== "number" ||
      !Number.isFinite(options.offset) ||
      options.offset < 0
    ) {
      throw new InputValidationError();
    }
    offset = Math.floor(options.offset);
  }
  if (options?.query !== undefined) {
    if (
      typeof options.query !== "string" ||
      options.query.length > 200 ||
      /[\u0000-\u001f]/.test(options.query)
    ) {
      throw new InputValidationError();
    }
    query = options.query.trim();
  }
  return { limit, offset, query };
}

function mongoQueryFilter(
  kind: string,
  owner: string | undefined,
  query: string,
): Record<string, unknown> {
  const filter: Record<string, unknown> = {
    kind,
    ...(owner ? { owner } : {}),
  };
  if (query) {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(escaped, "i");
    filter.$or = [
      { "payload.title": rx },
      { "payload.fileName": rx },
      { _id: rx },
    ];
  }
  return filter;
}

export async function record<T extends WorkspaceRecord>(
  id: string,
): Promise<T | null> {
  assertQueryString(id);
  if (useMongo())
    return ((await (await collection("workspace_records")).findOne({ _id: id }))
      ?.payload || null) as T | null;
  const row = db()
    .prepare("SELECT payload FROM workspace_records WHERE id=?")
    .get(id);
  return row ? JSON.parse(String(row.payload)) : null;
}

export async function records<T extends WorkspaceRecord>(
  kind: string,
  owner?: string,
  options?: RecordsQueryOptions,
): Promise<T[]> {
  assertQueryString(kind);
  if (owner !== undefined) assertQueryString(owner);
  const { limit, offset, query } = normalizeRecordsOptions(options);
  if (useMongo())
    return (
      await (
        await collection("workspace_records")
      )
        .find(mongoQueryFilter(kind, owner, query))
        .sort({ updatedAt: -1, _id: -1 })
        .skip(offset)
        .limit(limit)
        .toArray()
    ).map((row) => row.payload as T);

  const clauses = ["kind=?"];
  const params: Array<string | number> = [kind];
  if (owner) {
    clauses.push("owner=?");
    params.push(owner);
  }
  if (query) {
    const like = `%${query.replace(/[\\%_]/g, (m) => `\\${m}`).toLowerCase()}%`;
    clauses.push(
      "(LOWER(COALESCE(json_extract(payload, '$.title'), '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(json_extract(payload, '$.fileName'), '')) LIKE ? ESCAPE '\\' OR LOWER(id) LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  params.push(limit, offset);
  return db()
    .prepare(
      `SELECT payload FROM workspace_records WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params)
    .map((row) => JSON.parse(String(row.payload)));
}

export async function countRecords(
  kind: string,
  owner?: string,
  options?: Pick<RecordsQueryOptions, "query">,
): Promise<number> {
  assertQueryString(kind);
  if (owner !== undefined) assertQueryString(owner);
  const { query } = normalizeRecordsOptions(options);
  if (useMongo()) {
    return (await collection("workspace_records")).countDocuments(
      mongoQueryFilter(kind, owner, query),
    );
  }
  const clauses = ["kind=?"];
  const params: Array<string | number> = [kind];
  if (owner) {
    clauses.push("owner=?");
    params.push(owner);
  }
  if (query) {
    const like = `%${query.replace(/[\\%_]/g, (m) => `\\${m}`).toLowerCase()}%`;
    clauses.push(
      "(LOWER(COALESCE(json_extract(payload, '$.title'), '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(json_extract(payload, '$.fileName'), '')) LIKE ? ESCAPE '\\' OR LOWER(id) LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  const row = db()
    .prepare(
      `SELECT COUNT(*) AS count FROM workspace_records WHERE ${clauses.join(" AND ")}`,
    )
    .get(...params);
  return Number(row?.count ?? 0);
}

export async function findRecordByPayloadField<T extends WorkspaceRecord>(
  kind: string,
  field: string,
  value: string,
): Promise<T | null> {
  assertQueryString(kind);
  assertQueryString(value);
  if (!/^[a-zA-Z0-9_]+$/.test(field)) throw new InputValidationError();
  if (useMongo()) {
    const doc = await (
      await collection("workspace_records")
    ).findOne({
      kind,
      [`payload.${field}`]: value,
    });
    return (doc?.payload || null) as T | null;
  }
  const row = db()
    .prepare(
      "SELECT payload FROM workspace_records WHERE kind=? AND json_extract(payload, ?)=? LIMIT 1",
    )
    .get(kind, `$.${field}`, value);
  return row ? (JSON.parse(String(row.payload)) as T) : null;
}

export async function deleteRecord(
  kind: string,
  owner: string,
  id: string,
): Promise<boolean> {
  assertQueryString(kind);
  assertQueryString(owner);
  assertQueryString(id);
  if (useMongo()) {
    const res = await (
      await collection("workspace_records")
    ).deleteOne({ _id: id, owner, kind });
    return res.deletedCount > 0;
  }
  const res = db()
    .prepare("DELETE FROM workspace_records WHERE id=? AND owner=? AND kind=?")
    .run(id, owner, kind);
  return res.changes > 0;
}

export async function mutateRecord<T extends WorkspaceRecord>(
  id: string,
  change: (old: T | null) => T,
  credit?: { delta: number; event: string; reason?: string },
): Promise<T> {
  assertQueryString(id);
  const validate = (next: T) => {
    assertQueryString(next.id);
    assertQueryString(next.owner);
    assertQueryString(next.kind);
    if (next.id !== id) throw new InputValidationError();
    return next;
  };
  if (credit) {
    assertQueryString(credit.event);
    if (!Number.isSafeInteger(credit.delta)) throw new InputValidationError();
  }
  if (useMongo())
    return mongoTransaction(async (database, session) => {
      const c = database.collection<any>("workspace_records"),
        old = (await c.findOne({ _id: id }, { session }))?.payload || null;
      const next = validate(change(old));
      if (
        credit &&
        !(await database
          .collection<any>("ledger")
          .findOne({ _id: credit.event }, { session }))
      ) {
        const wallet = await database.collection<any>("wallets").updateOne(
          {
            _id: next.owner,
            ...(credit.delta < 0 ? { balance: { $gte: -credit.delta } } : {}),
          },
          { $inc: { balance: credit.delta } },
          { session },
        );
        if (!wallet.matchedCount) throw new Error("Insufficient credits.");
        await database.collection<any>("ledger").insertOne(
          {
            _id: credit.event,
            user: next.owner,
            delta: credit.delta,
            reason: credit.reason || "Presentation",
            createdAt: new Date(),
          },
          { session },
        );
      }
      await c.updateOne(
        { _id: id },
        {
          $set: {
            owner: next.owner,
            kind: next.kind,
            updatedAt: next.updatedAt,
            payload: next,
            ...(["presentation-source", "video-ingestion"].includes(next.kind)
              ? {
                  sourceCacheExpiresAt: new Date(
                    Date.now() +
                      (next.kind === "video-ingestion" ? 7 : 1) * 86400000,
                  ),
                }
              : {}),
          },
        },
        { upsert: true, session },
      );
      return next;
    });
  return transaction(() => {
    const row = db()
        .prepare("SELECT payload FROM workspace_records WHERE id=?")
        .get(id),
      next = validate(change(row ? JSON.parse(String(row.payload)) : null));
    if (
      credit &&
      !db().prepare("SELECT id FROM ledger WHERE id=?").get(credit.event)
    ) {
      const changed = db()
        .prepare(
          "UPDATE wallets SET balance=balance+? WHERE user_id=? AND balance>=?",
        )
        .run(credit.delta, next.owner, Math.max(0, -credit.delta));
      if (!changed.changes) throw new Error("Insufficient credits.");
      db()
        .prepare("INSERT INTO ledger VALUES (?,?,?,?,?)")
        .run(
          credit.event,
          next.owner,
          credit.delta,
          credit.reason || "Presentation",
          new Date().toISOString(),
        );
    }
    db()
      .prepare(
        "INSERT INTO workspace_records VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,kind=excluded.kind,updated_at=excluded.updated_at,payload=excluded.payload",
      )
      .run(id, next.owner, next.kind, next.updatedAt, JSON.stringify(next));
    return next;
  });
}
