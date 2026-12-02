import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { collection, useMongo } from "@/lib/storage/mongo";
import { db } from "@/lib/db";
import { eligibleProviders } from "@/lib/ai/providers";
import { breakerStatus } from "@/lib/ai/router";
import { gatewaySetup } from "@/lib/ai/gateway-config";
import { searchConfigured, searchProvider } from "@/lib/ink/search";
import { scopusConfigured } from "@/lib/ink/scholarly";

function validDetectorUrl(raw: string | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    if (u.username || u.password || u.search || u.hash) return false;
    const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    return u.protocol === "https:" || (u.protocol === "http:" && isLoopback);
  } catch {
    return false;
  }
}

export async function serviceStatus() {
  const states = ["queued", "reading", "assessing"];
  const queue = useMongo()
    ? await (
        await collection("workspace_records")
      ).countDocuments({
        kind: "video-ingestion",
        "payload.status": { $in: states },
      })
    : Number(
        db()
          .prepare(
            "SELECT COUNT(*) AS n FROM workspace_records WHERE kind='video-ingestion' AND json_extract(payload,'$.status') IN ('queued','reading','assessing')",
          )
          .get()?.n || 0,
      );
  const assignmentRows = useMongo()
    ? await (
        await collection("assignment_jobs")
      )
        .aggregate<{ _id: string; n: number }>([
          { $match: { status: { $in: ["queued", "working", "outline"] } } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ])
        .toArray()
    : (
        db()
          .prepare(
            "SELECT status AS _id, COUNT(*) AS n FROM assignment_jobs WHERE status IN ('queued','working','outline') GROUP BY status",
          )
          .all() as Array<{ _id: string; n: number }>
      );
  const assignmentCounts = { queued: 0, working: 0, outline: 0 };
  for (const row of assignmentRows) {
    if (row._id === "queued") assignmentCounts.queued = Number(row.n || 0);
    else if (row._id === "working")
      assignmentCounts.working = Number(row.n || 0);
    else if (row._id === "outline")
      assignmentCounts.outline = Number(row.n || 0);
  }
  const activeInkBatches = useMongo()
    ? await (
        await collection("workspace_records")
      ).countDocuments({
        kind: "ink-batch",
        "payload.status": { $in: ["queued", "processing"] },
      })
    : Number(
        db()
          .prepare(
            "SELECT COUNT(*) AS n FROM workspace_records WHERE kind='ink-batch' AND json_extract(payload,'$.status') IN ('queued','processing')",
          )
          .get()?.n || 0,
      );
  const heartbeat = useMongo()
    ? (
        await (
          await collection("system_state")
        ).findOne({ _id: "generation_worker" })
      )?.seenAt
    : null;
  const seen = heartbeat ? new Date(heartbeat).toISOString() : null;
  const breakers = breakerStatus();
  const microserviceConfigured = validDetectorUrl(process.env.INK_DETECTOR_URL);
  const hfConfigured = Boolean(process.env.HF_API_TOKEN?.trim());
  const webProvider = searchProvider();
  const webSearchConfigured = searchConfigured();
  const scopusReady = scopusConfigured();
  const latinFontPresent = existsSync(
    resolve(process.cwd(), "lib/ink/fonts/NotoSans.ttf"),
  );
  const devanagariFontPresent = existsSync(
    resolve(process.cwd(), "lib/ink/fonts/NotoSansDevanagari.ttf"),
  );

  return {
    gateways: gatewaySetup(),
    videoQueue: queue,
    assignmentQueue: {
      active:
        assignmentCounts.queued +
        assignmentCounts.working +
        assignmentCounts.outline,
      ...assignmentCounts,
    },
    worker: {
      mode: process.env.WORKER_MODE === "external" ? "external" : "embedded",
      lastSeenAt: seen,
      heartbeatFresh: Boolean(
        seen && Date.now() - Date.parse(seen) < 10 * 60_000,
      ),
    },
    providers: eligibleProviders().map((p) => ({
      id: p.id,
      type: p.type,
      model: p.model,
      status: breakers[p.type]?.cooldownMs > 0 ? "cooling down" : "configured",
      cooldownMs: breakers[p.type]?.cooldownMs || 0,
    })),
    videoReadingConfigured: Boolean(
      process.env.GEMINI_API_KEY &&
      process.env.ENABLE_YOUTUBE_VIDEO_FALLBACK !== "false",
    ),
    aiInk: {
      neuralDetector: {
        mode: microserviceConfigured
          ? "neural-microservice"
          : hfConfigured
            ? "huggingface-classifier"
            : "local-statistical-stylometry",
        label: microserviceConfigured
          ? "Neural microservice (INK_DETECTOR_URL)"
          : hfConfigured
            ? "HuggingFace + local statistical fallback"
            : "Local statistical + stylometry fallback",
        microserviceConfigured,
        hfConfigured,
        localFallbackReady: true,
      },
      webSearch: {
        provider: webProvider,
        configured: webSearchConfigured,
        label:
          webProvider === "tavily"
            ? "Tavily configured"
            : webProvider === "brave"
              ? "Brave Search configured"
              : "Not configured (manual/local sources only)",
      },
      scholarly: {
        crossref: "public-api",
        openAlex: "public-api",
        scopusConfigured: scopusReady,
        scopusKeyPresent: Boolean(process.env.SCOPUS_API_KEY?.trim()),
      },
      pdfExport: {
        ready: latinFontPresent && devanagariFontPresent,
        engine: "pdfkit + fontkit + qrcode",
        fontsPresent: {
          latin: latinFontPresent,
          devanagari: devanagariFontPresent,
        },
      },
      activeBatches: activeInkBatches,
    },
  };
}
