import { boundedSetting } from "../jobs/capacity";
import { MongoClient, type ClientSession, type Db } from "mongodb";
const state = globalThis as unknown as {
  mongoClient?: Promise<MongoClient>;
  mongoReady?: Promise<void>;
};
export const useMongo = () =>
  process.env.DATA_BACKEND === "mongo" || !!process.env.MONGODB_URI;
export async function mongo() {
  if (!process.env.MONGODB_URI)
    throw new Error("MongoDB Atlas is not configured.");
  if (
    process.env.NODE_ENV === "production" &&
    /(?:[?&])(?:tlsInsecure|tlsAllowInvalidCertificates|tlsAllowInvalidHostnames)=true|(?:[?&])(?:tls|ssl)=false/i.test(
      process.env.MONGODB_URI,
    )
  )
    throw new Error(
      "Insecure database TLS options are not permitted in production.",
    );
  if (!state.mongoClient)
    state.mongoClient = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: boundedSetting("MONGO_POOL_SIZE", 20, 5, 100),
      waitQueueTimeoutMS: 5000,
      maxConnecting: 2,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 10000,
      maxIdleTimeMS: 60000,
    })
      .connect()
      .catch((e) => {
        state.mongoClient = undefined;
        throw e;
      });
  const client = await state.mongoClient;
  const database = client.db(process.env.MONGODB_DATABASE || "syaahi");
  if (!state.mongoReady)
    state.mongoReady = indexes(database).catch((e) => {
      console.warn(
        "MongoDB index creation warning:",
        e instanceof Error ? e.name : "unknown",
      );
    });
  await state.mongoReady;
  return { client, database };
}
async function indexes(d: Db) {
  await Promise.all([
    d
      .collection("admin_audit")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection("sessions").createIndex({ user: 1, expiresAt: -1 }),
    d.collection("alternate_emails").createIndex({ emailLower: 1 }, { unique: true, sparse: true }),
    d.collection("alternate_email_tokens").createIndex({ user: 1 }, { unique: true }),
    d.collection("alternate_email_tokens").createIndex({ tokenHash: 1 }, { unique: true }),
    d.collection("alternate_email_tokens").createIndex({ emailLower: 1 }, { unique: true, sparse: true }),
    d.collection("alternate_email_tokens").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d
      .collection("password_resets")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d
      .collection("password_resets")
      .createIndex({ tokenHash: 1 }, { unique: true }),
    d
      .collection("security_incidents")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d
      .collection("security_evidence")
      .createIndex({ expiresAt: 1 }),
    d.collection("security_cases").createIndex({ createdAt: -1 }),
    d.collection("security_cases").createIndex({ targetId: 1, createdAt: -1 }),
    d
      .collection("workspace_records")
      .createIndex({ kind: 1, owner: 1, updatedAt: -1 }),
    d.collection("workspace_records").createIndex({
      kind: 1,
      owner: 1,
      "payload.active": 1,
      updatedAt: -1,
      _id: -1,
    }),
    d.collection("workspace_records").createIndex({
      kind: 1,
      "payload.creator": 1,
      "payload.active": 1,
      updatedAt: -1,
      _id: -1,
    }),
    d.collection("writing_images").createIndex({ owner: 1 }),
    d
      .collection("workspace_records")
      .createIndex({ kind: 1, "payload.creator": 1, "payload.active": 1 }),
    d
      .collection("workspace_records")
      .createIndex({ kind: 1, "payload.creator": 1, "payload.qualified": 1 }),
    d.collection("workspace_records").createIndex({
      kind: 1,
      "payload.storyId": 1,
      "payload.hidden": 1,
      updatedAt: -1,
    }),
    d
      .collection("workspace_records")
      .createIndex({ kind: 1, "payload.status": 1, updatedAt: 1 }),
    d
      .collection("workspace_records")
      .createIndex({ kind: 1, "payload.fingerprint": 1 }),
    d.collection("workspace_records").createIndex(
      { sourceCacheExpiresAt: 1 },
      {
        name: "presentation_source_cache_expiry",
        expireAfterSeconds: 0,
        partialFilterExpression: { kind: "presentation-source" },
      },
    ),
    d
      .collection("workspace_records")
      .createIndex(
        { sourceCacheExpiresAt: 1 },
        {
          name: "video_source_cache_expiry",
          expireAfterSeconds: 0,
          partialFilterExpression: { kind: "video-ingestion" },
        },
      ),
    d.collection("workspace_records").createIndex({
      kind: 1,
      "payload.status": 1,
      "payload.leaseUntil": 1,
      "payload.createdAt": 1,
    }),
    d.collection("support_index").createIndex({ user: 1, createdAt: -1 }),
    d.collection("referral_codes").createIndex({ code: 1 }, { unique: true }),
    d.collection("referrals").createIndex({ inviter: 1, rewardedAt: 1 }),
    d.collection("users").createIndex({ email: 1 }, { unique: true }),
    d
      .collection("sessions")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection("jobs").createIndex({ user: 1, createdAt: -1 }),
    d.collection("jobs").createIndex({ user: 1, status: 1 }),
    d.collection("jobs").createIndex({ status: 1, leaseUntil: 1 }),
    d.collection("assignment_jobs").createIndex({ user: 1, createdAt: -1 }),
    d
      .collection("assignment_jobs")
      .createIndex({ status: 1, leaseUntil: 1, createdAt: 1 }),
    d.collection("stories").createIndex({ user: 1, updatedAt: -1 }),
    d.collection("stories").createIndex({ status: 1, id: 1 }),
    d
      .collection("stories")
      .createIndex({ user: 1, status: 1, publishedAt: -1, _id: -1 }),
    d.collection("study_documents").createIndex({ owner: 1, createdAt: -1 }),
    d.collection("stories").createIndex({ status: 1, submittedAt: 1 }),
    d.collection("stories").createIndex({ status: 1, scheduledFor: 1 }),
    d.collection("content_reports").createIndex({ status: 1, createdAt: -1 }),
    d.collection("story_engagement").createIndex({ storyId: 1, upvoted: 1 }),
    d.collection("story_engagement").createIndex({ storyId: 1, bookmarked: 1 }),
    d
      .collection("content_reports")
      .createIndex({ storyId: 1, reporter: 1, status: 1 }),
    d.collection("orders").createIndex({ user: 1, createdAt: -1 }),
    d.collection("orders").createIndex(
      { paymentId: 1 },
      {
        unique: true,
        partialFilterExpression: { paymentId: { $type: "string" } },
      },
    ),
    d
      .collection("limits")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection("referrals").createIndex({ referred: 1 }, { unique: true }),
  ]);
}
export async function collection(name: string) {
  return (await mongo()).database.collection<any>(name);
}
export async function mongoTransaction<T>(
  work: (d: Db, session: ClientSession) => Promise<T>,
): Promise<T> {
  const { client, database } = await mongo();
  const session = client.startSession();
  try {
    return (await session.withTransaction(() => work(database, session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      maxCommitTimeMS: 10000,
    })) as T;
  } finally {
    await session.endSession();
  }
}
