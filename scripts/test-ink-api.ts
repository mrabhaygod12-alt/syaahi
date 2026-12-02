import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { fixtureDocx, fixtureOfficePart } from "./fixtures/docx";
import { fixturePdf } from "./fixtures/pdf";

Object.assign(process.env, {
  DATA_DIR: mkdtempSync(join(tmpdir(), "syaahi-ink-")),
  DATA_BACKEND: "sqlite",
  MONGODB_URI: "",
  APP_ROLE: "all",
  NEXT_PUBLIC_APP_URL: "https://www.syaahii.in",
  TAVILY_API_KEY: "",
  BRAVE_SEARCH_API_KEY: "",
});

const origin = process.env.NEXT_PUBLIC_APP_URL!;

async function main() {
  let replica: any;
  if (process.argv.includes("--mongo")) {
    replica = await (
      await import("mongodb-memory-server")
    ).MongoMemoryReplSet.create({ replSet: { count: 1 } });
    process.env.MONGODB_URI = replica.getUri();
    process.env.DATA_BACKEND = "mongo";
  }

  try {
    const { register, startSession } = await import("../lib/auth/server");
    const { markEmailVerified } = await import("../lib/billing/rewards");
    const { saveOrder } = await import("../lib/billing/orders");
    const { SIGNUP_CREDITS } = await import("../lib/billing/allowance");
    const { balance, spend } = await import("../lib/credits/store");
    const { db } = await import("../lib/db");
    const { collection, mongo } = await import("../lib/storage/mongo");
    const { mutateRecord } = await import("../lib/workspace-records");

    const api = await import("../app/api/ink/route");
    const rewrite = await import("../app/api/ink/rewrite/route");
    const importer = await import("../app/api/ink/import/route");
    const exporter = await import("../app/api/ink/export/route");
    const indexApi = await import("../app/api/ink/sources/route");
    const batchApi = await import("../app/api/ink/batch/route");
    const compareApi = await import("../app/api/ink/compare/route");
    const shareApi = await import("../app/api/ink/share/route");
    const verifyApi = await import("../app/api/ink/verify/route");
    const benchmarksApi = await import("../app/api/ink/benchmarks/route");
    const termsApi = await import("../app/api/ink/terms/route");

    const { officeText } = await import("../lib/intake/office");
    await assert.rejects(
      officeText(
        fixtureOfficePart(
          Buffer.from("<w:document>" + "<w:tab ".repeat(50000)),
        ),
        "docx",
      ),
      /Malformed/,
    );

    const { analyse } = await import("../lib/ink/analyse");
    const { getReport } = await import("../lib/ink/store");
    const { INK_SCAN_COST, INK_BATCH_ITEM_COST } = await import(
      "../lib/ink/access"
    );

    // 5 fixture accounts:
    // 0: paid order (student)
    // 1: paid order (later converted to writer workspace to verify cross-workspace)
    // 2: 0-credit unpaid user
    // 3: wallet-credit user (4 credits, no paid order/subscription)
    // 4: active subscription user
    const cookies: string[] = [];
    const users: Awaited<ReturnType<typeof register>>[] = [];
    for (let i = 0; i < 5; i++) {
      const user = await register(
        `Ink learner ${i}`,
        `ink${i}@example.test`,
        "fixture-password-long",
      );
      users.push(user);
      await markEmailVerified(user.id);
      cookies.push(
        (await startSession(user, new Request(origin))).headers
          .get("set-cookie")!
          .split(";")[0],
      );
    }

    // Drain user[2] to 0 credits (unpaid 0-credit user) and set user[3] to 4 credits
    await spend(users[2].id, SIGNUP_CREDITS);
    assert.equal(await balance(users[2].id), 0);
    await spend(users[3].id, SIGNUP_CREDITS - 4);
    assert.equal(await balance(users[3].id), 4);

    // Paid orders for users[0] and users[1]
    for (let i = 0; i < 2; i++) {
      await saveOrder(`ink-paid-${i}`, users[i].id, "try", 900, 3);
      if (replica) {
        await (
          await collection("orders")
        ).updateOne(
          { _id: `ink-paid-${i}` },
          { $set: { paid: true, paymentId: `pay_fixture_${i}` } },
        );
      } else {
        db()
          .prepare("UPDATE orders SET paid=1,payment_id=? WHERE id=?")
          .run(`pay_fixture_${i}`, `ink-paid-${i}`);
      }
    }

    // Active subscription for users[4]
    const subId = `sub_fixture_${users[4].id}`;
    await mutateRecord(`subscription-account:${users[4].id}`, () => ({
      id: `subscription-account:${users[4].id}`,
      owner: users[4].id,
      kind: "subscription-slot",
      subscriptionId: subId,
      creatingUntil: 0,
      updatedAt: new Date().toISOString(),
    }));
    await mutateRecord(subId, () => ({
      id: subId,
      owner: users[4].id,
      kind: "subscription",
      tier: "pro",
      providerPlan: "plan_fixture",
      status: "active",
      amount: 39900,
      credits: 100,
      currency: "INR",
      currentEnd: Math.floor(Date.now() / 1000) + 86400,
      lastPayment: "pay_sub_fixture",
      cancelScheduled: false,
      createdAt: new Date().toISOString(),
      mode: "live",
      updatedAt: new Date().toISOString(),
    }));

    const req = (
      cookie: string,
      data?: unknown,
      subpath = "",
      method?: string,
    ) =>
      new NextRequest(origin + "/api/ink" + subpath, {
        method: method || (data === undefined ? "GET" : "POST"),
        headers: {
          origin,
          ...(cookie ? { cookie } : {}),
          "Content-Type": "application/json",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });

    // --------------------------------------------------------- 1. Auth & 0-credit 402 gates
    assert.equal((await api.GET(req(""))).status, 401);
    assert.equal((await termsApi.GET(req("", undefined, "/terms"))).status, 401);
    assert.equal((await batchApi.GET(req("", undefined, "/batch"))).status, 401);
    assert.equal((await batchApi.POST(req("", { items: [] }, "/batch"))).status, 401);
    assert.equal((await compareApi.POST(req("", { leftId: "a", rightId: "b" }, "/compare"))).status, 401);
    assert.equal((await shareApi.POST(req("", { reportId: "a" }, "/share"))).status, 401);
    assert.equal((await shareApi.DELETE(req("", undefined, "/share?reportId=a", "DELETE"))).status, 401);

    const termsBefore = await termsApi.GET(req(cookies[0], undefined, "/terms"));
    assert.equal(termsBefore.status, 200);
    const currentTerms = await termsBefore.json();
    assert.equal(currentTerms.accepted, false);
    assert.match(currentTerms.contentHash, /^[a-f0-9]{64}$/);
    assert.equal(
      (
        await api.POST(
          req(cookies[0], {
            text: "x".repeat(300),
            requestId: "blocked-before-terms",
          }),
        )
      ).status,
      428,
      "single scan must be blocked before current terms are accepted",
    );
    assert.equal(
      (
        await batchApi.POST(
          req(
            cookies[0],
            { items: [{ title: "Blocked", text: "x".repeat(300) }] },
            "/batch",
          ),
        )
      ).status,
      428,
      "batch analysis must be blocked before terms are accepted",
    );
    assert.equal(
      (
        await termsApi.POST(
          req(
            cookies[0],
            {
              accept: true,
              version: "outdated-version",
              contentHash: currentTerms.contentHash,
            },
            "/terms",
          ),
        )
      ).status,
      409,
      "stale terms version must not be accepted",
    );
    for (const cookie of cookies) {
      const accepted = await termsApi.POST(
        req(
          cookie,
          {
            accept: true,
            version: currentTerms.version,
            contentHash: currentTerms.contentHash,
          },
          "/terms",
        ),
      );
      assert.equal(accepted.status, 200, await accepted.clone().text());
      const record = await accepted.json();
      assert.equal(record.accepted, true);
      assert.ok(Date.parse(record.acceptedAt));
    }

    const zeroPost = await api.POST(req(cookies[2], { text: "not paid" }));
    assert.equal(zeroPost.status, 402);
    assert.equal((await zeroPost.json()).code, "INK_PLAN_REQUIRED");

    const accessZero = await (
      await api.GET(req(cookies[2], undefined, "?access=1"))
    ).json();
    assert.equal(accessZero.entitled, false);
    assert.equal(accessZero.planAccess, false);
    assert.equal(accessZero.credits, 0);
    assert.equal(accessZero.scanCost, INK_SCAN_COST);
    assert.equal(accessZero.batchCostPerFile, INK_BATCH_ITEM_COST);

    const text =
      "Machine learning models require substantial amounts of labelled training data to generalise well. When the training set is small or biased the resulting model tends to reproduce those biases at inference time. Researchers have therefore explored semi supervised approaches that combine a small labelled set with a much larger unlabelled corpus.";

    // --------------------------------------------------------- 2. Import route & DOCX/PDF/TXT validation
    const upload = (cookie: string, bytes: Buffer, name = "chapter.docx") => {
      const form = new FormData();
      form.set("file", new File([new Uint8Array(bytes)], name));
      return new NextRequest(origin + "/api/ink/import", {
        method: "POST",
        headers: { origin, ...(cookie ? { cookie } : {}) },
        body: form,
      });
    };

    assert.equal(
      (await importer.POST(upload("", fixtureDocx(text)))).status,
      401,
    );
    const zeroImport = await importer.POST(upload(cookies[2], fixtureDocx(text)));
    assert.equal(zeroImport.status, 402);
    assert.equal((await zeroImport.json()).code, "INK_PLAN_REQUIRED");

    const docxResponse = await importer.POST(
      upload(
        cookies[0],
        fixtureDocx(text + "\nप्रमाण और संदर्भ सुरक्षित रहते हैं।"),
      ),
    );
    assert.equal(docxResponse.status, 200, await docxResponse.clone().text());
    const docxBody = await docxResponse.json();
    assert.match(docxBody.text, /Machine learning/);
    assert.match(docxBody.text, /प्रमाण/);
    assert.equal(docxBody.meta.fileType, "docx");
    assert.ok(docxBody.meta.scriptProfile.devanagariRatio > 0);
    assert.equal(docxBody.meta.scriptProfile.hasNonAscii, true);

    assert.equal(
      (await importer.POST(upload(cookies[0], Buffer.from("not a zip")))).status,
      422,
    );
    assert.equal(
      (
        await importer.POST(
          upload(cookies[0], fixtureDocx(text, "other/document.xml")),
        )
      ).status,
      422,
      "missing Word part is not a document",
    );
    assert.equal(
      (await importer.POST(upload(cookies[0], fixtureDocx("x".repeat(120001)))))
        .status,
      422,
      "complete document must not be silently truncated",
    );
    assert.equal(
      (
        await importer.POST(
          upload(cookies[0], fixtureDocx(text), "chapter.doc"),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await importer.POST(
          upload(cookies[0], Buffer.alloc(10 * 1024 * 1024 + 1)),
        )
      ).status,
      413,
    );

    // UTF-8 BOM & UTF-16LE BOM plain text import (using cookies[4] to stay under 6/hr per-user import limit)
    const utf8BomBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(text, "utf8"),
    ]);
    const txtUtf8Res = await importer.POST(upload(cookies[4], utf8BomBytes, "notes.txt"));
    assert.equal(txtUtf8Res.status, 200);
    const txtUtf8Body = await txtUtf8Res.json();
    assert.equal(txtUtf8Body.meta.fileType, "txt");
    assert.equal(txtUtf8Body.meta.encoding, "utf-8-bom");

    const utf16BomBytes = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(text, "utf16le"),
    ]);
    const txtUtf16Res = await importer.POST(upload(cookies[4], utf16BomBytes, "notes.md"));
    assert.equal(txtUtf16Res.status, 200);
    const txtUtf16Body = await txtUtf16Res.json();
    assert.equal(txtUtf16Body.meta.fileType, "md");
    assert.equal(txtUtf16Body.meta.encoding, "utf-16le");

    // --------------------------------------------------------- 3. Private source index boundaries
    const body = {
      text,
      referenceText: text,
      allowWeb: false,
      useLlmForensic: false,
      requestId: "fixture-report",
      title: "Private thesis",
    };

    assert.equal(
      (await indexApi.GET(req("", undefined, "/sources"))).status,
      401,
    );
    assert.equal(
      (await indexApi.GET(req(cookies[2], undefined, "/sources"))).status,
      402,
    );

    const added = await indexApi.POST(
      req(
        cookies[0],
        { action: "add", title: "Private source", text },
        "/sources",
      ),
    );
    assert.equal(added.status, 200, await added.clone().text());
    const indexedId = (await added.json()).id;
    const list = await (
      await indexApi.GET(req(cookies[0], undefined, "/sources"))
    ).json();
    assert.equal(list.sources.length, 1);
    assert.equal(
      list.sources[0].text,
      undefined,
      "source bodies never leak in summaries",
    );
    assert.equal(
      list.sources[0].fingerprints,
      undefined,
      "fingerprints never leak in summaries",
    );

    for (const data of [
      { action: "delete", id: { $ne: null } },
      { action: "add", text, title: { $gt: "" } },
      { action: "add", text: "a ".repeat(12001), title: "Too many words" },
    ]) {
      assert.equal(
        (await indexApi.POST(req(cookies[0], data, "/sources"))).status,
        400,
      );
    }

    const privateIndex = await import("../lib/ink/source-index");
    for (let i = 0; i < 20; i++) {
      await privateIndex.addIndexSource(
        "index-bounds-fixture",
        `Source ${i}`,
        text + ` Unique ending ${i}.`,
      );
    }
    await assert.rejects(
      privateIndex.addIndexSource(
        "index-bounds-fixture",
        "Overflow",
        text + " Additional unique ending.",
      ),
      /up to 20/,
    );
    const capped = await privateIndex.querySourceIndex(
      "index-bounds-fixture",
      text,
      2,
    );
    assert.equal(capped.trace.compared, 2);
    assert.equal(capped.trace.candidates, 20);
    assert.equal(capped.trace.limited, true);

    assert.equal(
      (
        await (
          await indexApi.GET(req(cookies[1], undefined, "/sources"))
        ).json()
      ).sources.length,
      0,
    );
    assert.equal(
      (
        await indexApi.POST(
          req(cookies[1], { action: "delete", id: indexedId }, "/sources"),
        )
      ).status,
      400,
      "foreign source cannot be deleted",
    );

    const replayIndex = await indexApi.POST(
      req(cookies[0], { action: "add", title: "Duplicate", text }, "/sources"),
    );
    assert.equal(
      (await replayIndex.json()).id,
      indexedId,
      "content duplicate must reuse source",
    );

    const fromIndex = await api.POST(
      req(cookies[0], {
        ...body,
        referenceText: "",
        useIndex: true,
        requestId: "private-index-report",
      }),
    );
    assert.equal(fromIndex.status, 200, await fromIndex.clone().text());
    const indexJson = await fromIndex.json();
    const indexReport = indexJson.report;
    assert.equal(indexJson.creditsCharged, 0, "paid order does not spend wallet credits");
    assert.equal(await balance(users[0].id), SIGNUP_CREDITS);
    assert.equal(indexReport.match.coverage, 1);
    assert.equal(indexReport.index.indexed, 1);
    assert.equal(indexReport.index.compared, 1);

    assert.equal(
      (
        await indexApi.POST(
          req(
            cookies[0],
            { action: "add", title: "Too long", text: "x".repeat(60001) },
            "/sources",
          ),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await indexApi.POST(
          req(cookies[0], { action: "delete", id: indexedId }, "/sources"),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await (
          await indexApi.GET(req(cookies[0], undefined, "/sources"))
        ).json()
      ).sources.length,
      0,
    );

    // --------------------------------------------------------- 4. Paid scan, idempotency, ownership, export, SSRF
    const response = await api.POST(req(cookies[0], body));
    assert.equal(response.status, 200, await response.clone().text());
    const { report } = await response.json();
    assert.equal(report.methodVersion, "ink-evidence-3");
    assert.ok(report.ai && typeof report.ai.overallScore === "number");
    assert.equal(report.comparedSources, 1);
    assert.equal(report.match.coverage, 1);
    assert.equal(report.search.status, "skipped");
    assert.equal(
      report.match.sources[0].source.text,
      "",
      "full source body not retained",
    );
    assert.equal(
      (await api.POST(req(cookies[0], body)).then((r) => r.json())).report.id,
      report.id,
    );
    assert.equal(
      (await api.GET(req(cookies[1], undefined, `?id=${report.id}`))).status,
      404,
    );
    assert.equal(
      (await api.POST(req(cookies[1], { action: "delete", id: report.id })))
        .status,
      404,
    );
    assert.equal(
      (
        await api.POST(
          req(cookies[0], {
            ...body,
            requestId: "oversized-text-check",
            text: "x".repeat(120001),
          }),
        )
      ).status,
      400,
    );
    assert.equal((await api.POST(req(cookies[0], null))).status, 400);
    assert.equal((await rewrite.POST(req(cookies[0], { text }))).status, 410);
    assert.equal((await rewrite.POST(req("", { text }))).status, 401);

    assert.equal((await exporter.POST(req("", { id: report.id }))).status, 401);
    assert.equal(
      (await exporter.POST(req(cookies[2], { id: report.id }))).status,
      402,
    );
    assert.equal(
      (await exporter.POST(req(cookies[1], { id: report.id }))).status,
      404,
    );
    assert.equal(
      (
        await exporter.POST(
          req(cookies[0], { id: report.id, filters: { minWords: -10 } }),
        )
      ).status,
      400,
    );

    const pdfResponse = await exporter.POST(req(cookies[0], { id: report.id }));
    assert.equal(pdfResponse.status, 200);
    assert.equal(pdfResponse.headers.get("content-type"), "application/pdf");
    const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
    assert.ok(
      pdfBytes.includes("/Subtype /Image"),
      "forensic PDF must embed verification QR PNG",
    );

    assert.equal(
      (
        await indexApi.POST(
          req(cookies[0], {
            action: "import-url",
            url: "https://scholar.google.com/scholar?q=example",
          }),
        )
      ).status,
      422,
    );
    assert.equal(
      (
        await indexApi.POST(
          req(cookies[0], {
            action: "import-url",
            url: "https://127.0.0.1/secret",
          }),
        )
      ).status,
      422,
    );

    const noSources = await analyse({ text, allowWeb: false, useLlmForensic: false });
    assert.equal(noSources.comparedSources, 0);
    assert.equal(report.evidence.length, 1);
    assert.equal(report.evidence[0].scope, "supplied-text");
    assert.equal(report.evidence[0].sha256.length, 64);

    // --------------------------------------------------------- 5. Wallet-credit user & active subscription entitlement
    const accessWallet = await (
      await api.GET(req(cookies[3], undefined, "?access=1"))
    ).json();
    assert.equal(accessWallet.entitled, true);
    assert.equal(accessWallet.planAccess, false);
    assert.equal(accessWallet.credits, 4);

    const walletScan = await api.POST(
      req(cookies[3], {
        text,
        allowWeb: false,
        useLlmForensic: false,
        requestId: "wallet-scan-1",
        title: "Wallet metered scan",
      }),
    );
    assert.equal(walletScan.status, 200, await walletScan.clone().text());
    const walletJson = await walletScan.json();
    assert.equal(walletJson.creditsCharged, INK_SCAN_COST);
    assert.equal(walletJson.creditsRemaining, 2);
    assert.equal(await balance(users[3].id), 2);

    // Idempotent replay must NOT double-charge
    const walletReplay = await api.POST(
      req(cookies[3], {
        text,
        allowWeb: false,
        useLlmForensic: false,
        requestId: "wallet-scan-1",
      }),
    );
    assert.equal(walletReplay.status, 200);
    assert.equal((await walletReplay.json()).replayed, true);
    assert.equal(await balance(users[3].id), 2);

    // Batch item deducts INK_BATCH_ITEM_COST = 1 (balance 2 -> 1)
    const walletBatch = await batchApi.POST(
      req(
        cookies[3],
        {
          title: "Wallet batch",
          useLlmForensic: false,
          items: [{ title: "Item 1", text }],
        },
        "/batch?wait=1",
      ),
    );
    assert.equal(walletBatch.status, 200, await walletBatch.clone().text());
    assert.equal((await walletBatch.json()).creditsCharged, INK_BATCH_ITEM_COST);
    assert.equal(await balance(users[3].id), 1);

    // Insufficient credits (1 < 2) for single scan -> 402
    const walletInsufficientScan = await api.POST(
      req(cookies[3], {
        text,
        allowWeb: false,
        useLlmForensic: false,
        requestId: "wallet-scan-2",
      }),
    );
    assert.equal(walletInsufficientScan.status, 402);
    assert.equal((await walletInsufficientScan.json()).code, "INK_PLAN_REQUIRED");

    // Insufficient credits (1 < 2) for 2-item batch -> 402
    const walletInsufficientBatch = await batchApi.POST(
      req(
        cookies[3],
        {
          useLlmForensic: false,
          items: [
            { title: "A", text },
            { title: "B", text },
          ],
        },
        "/batch?wait=1",
      ),
    );
    assert.equal(walletInsufficientBatch.status, 402);

    // Failed batch item refunds its deducted credit (1 -> 0 -> refunded back to 1)
    const refundBatch = await batchApi.POST(
      req(
        cookies[3],
        {
          useLlmForensic: false,
          items: [{ title: "Too short item", text: "short text" }],
        },
        "/batch?wait=1",
      ),
    );
    assert.equal(refundBatch.status, 200);
    assert.equal((await refundBatch.json()).batch.status, "failed");
    assert.equal(await balance(users[3].id), 1);

    // Active subscription grants access without credit deduction
    const subAccess = await (
      await api.GET(req(cookies[4], undefined, "?access=1"))
    ).json();
    assert.equal(subAccess.entitled, true);
    assert.equal(subAccess.planAccess, true);

    const subScan = await api.POST(
      req(cookies[4], {
        text,
        allowWeb: false,
        useLlmForensic: false,
        requestId: "sub-scan-1",
      }),
    );
    assert.equal(subScan.status, 200);
    assert.equal((await subScan.json()).creditsCharged, 0);
    assert.equal(await balance(users[4].id), SIGNUP_CREDITS);

    // --------------------------------------------------------- 6. Cross-workspace writer access (200)
    if (replica) {
      await (
        await collection("users")
      ).updateOne({ _id: users[1].id }, { $set: { workspace: "writer" } });
    } else {
      db()
        .prepare("UPDATE users SET workspace='writer' WHERE id=?")
        .run(users[1].id);
    }

    const writerAccess = await (
      await api.GET(req(cookies[1], undefined, "?access=1"))
    ).json();
    assert.equal(writerAccess.workspace, "writer");
    assert.equal(writerAccess.entitled, true);

    const writerScan = await api.POST(
      req(cookies[1], {
        ...body,
        requestId: "writer-workspace-report",
        title: "Writer workspace manuscript",
      }),
    );
    assert.equal(
      writerScan.status,
      200,
      "writer workspace must be allowed to use AI Ink",
    );

    // --------------------------------------------------------- 7. Multi-file PDF/DOCX/TXT batch queue
    assert.equal(
      (await batchApi.GET(req(cookies[2], undefined, "/batch"))).status,
      402,
    );
    assert.equal(
      (
        await batchApi.POST(
          req(cookies[2], { items: [{ title: "T", text }] }, "/batch"),
        )
      ).status,
      402,
    );

    const alteredText =
      "It is important to note that artificial intelligence plays a crucial role in modern classrooms. In today's fast-paced digital age, educators navigate the complexities of adaptive tools and personalized instruction. Furthermore, these innovative frameworks facilitate a comprehensive understanding of multifaceted concepts across diverse learning environments. Moreover, automated assessment systems leverage cutting-edge analytics to enhance student engagement and optimize pedagogical outcomes. In conclusion, integrating intelligent tutoring systems serves as a testament to the ever-evolving landscape of education.";
    const batchForm = new FormData();
    batchForm.set("title", "Mixed format cohort");
    batchForm.set("dialect", "academic");
    batchForm.set("useLlmForensic", "false");
    batchForm.append(
      "files",
      new File([new Uint8Array(fixturePdf(text))], "student-a.pdf", {
        type: "application/pdf",
      }),
    );
    batchForm.append(
      "files",
      new File([new Uint8Array(fixtureDocx(alteredText))], "student-b.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    batchForm.append(
      "files",
      new File([Buffer.from(text, "utf8")], "student-c.txt", {
        type: "text/plain",
      }),
    );

    const multiBatchRes = await batchApi.POST(
      new NextRequest(origin + "/api/ink/batch?wait=1", {
        method: "POST",
        headers: { origin, cookie: cookies[0] },
        body: batchForm,
      }),
    );
    assert.equal(multiBatchRes.status, 200, await multiBatchRes.clone().text());
    const multiBatch = (await multiBatchRes.json()).batch;
    assert.equal(multiBatch.status, "completed");
    assert.equal(multiBatch.items.length, 3);
    assert.equal(multiBatch.summary.completed, 3);
    assert.equal(multiBatch.summary.failed, 0);
    assert.ok(typeof multiBatch.summary.avgAiScore === "number");
    assert.deepEqual(
      multiBatch.items.map((x: any) => x.fileType),
      ["pdf", "docx", "txt"],
    );
    assert.ok(
      multiBatch.crossSubmissionOverlaps.length >= 1,
      "identical PDF and TXT submissions must register cross-submission overlap",
    );

    const batchListRes = await batchApi.GET(req(cookies[0], undefined, "/batch"));
    assert.equal(batchListRes.status, 200);
    assert.ok((await batchListRes.json()).batches.some((b: any) => b.id === multiBatch.id));

    const batchGetRes = await batchApi.GET(
      req(cookies[0], undefined, `/batch?id=${multiBatch.id}`),
    );
    assert.equal(batchGetRes.status, 200);
    assert.equal(
      (
        await batchApi.GET(
          req(cookies[1], undefined, `/batch?id=${multiBatch.id}`),
        )
      ).status,
      404,
      "foreign user cannot read batch",
    );

    // --------------------------------------------------------- 8. Compare, Share, Verify, Benchmarks, Paginated List
    const docReportId = multiBatch.items[1].reportId as string;
    const comparePost = await compareApi.POST(
      req(
        cookies[0],
        { leftId: report.id, rightId: docReportId },
        "/compare",
      ),
    );
    assert.equal(comparePost.status, 200, await comparePost.clone().text());
    const { comparison } = await comparePost.json();
    assert.equal(comparison.baseReportId, report.id);
    assert.equal(comparison.targetReportId, docReportId);
    assert.ok(comparison.signalDeltas.length > 0);
    assert.ok(
      comparison.sentenceDiffs.some((d: any) => d.status !== "unchanged"),
    );

    const compareGet = await compareApi.GET(
      req(
        cookies[0],
        undefined,
        `/compare?leftId=${report.id}&rightId=${docReportId}`,
      ),
    );
    assert.equal(compareGet.status, 200);
    assert.equal(
      (
        await compareApi.POST(
          req(cookies[1], { leftId: report.id, rightId: docReportId }, "/compare"),
        )
      ).status,
      404,
    );
    assert.equal(
      (await compareApi.POST(req(cookies[0], { leftId: report.id }, "/compare")))
        .status,
      400,
    );

    // Share & Public Verify (with email PII redaction check)
    const piiText = `${alteredText} Contact alice@example.edu or +1 555-234-5678 for details.`;
    const piiRes = await api.POST(
      req(cookies[0], {
        text: piiText,
        allowWeb: false,
        useLlmForensic: false,
        requestId: "pii-share-report",
        title: "PII share check",
      }),
    );
    assert.equal(piiRes.status, 200);
    const piiReport = (await piiRes.json()).report;

    assert.equal(
      (
        await shareApi.POST(
          req(cookies[1], { reportId: piiReport.id }, "/share"),
        )
      ).status,
      404,
    );
    const shareRes = await shareApi.POST(
      req(cookies[0], { reportId: piiReport.id, includeExcerpt: true }, "/share"),
    );
    assert.equal(shareRes.status, 200, await shareRes.clone().text());
    const sharePayload = await shareRes.json();
    assert.ok(sharePayload.share.shareToken);
    assert.equal(sharePayload.share.owner, undefined);
    assert.equal(sharePayload.share.textSha256.length, 64);
    assert.ok(sharePayload.share.ai);
    assert.ok(
      !String(sharePayload.share.excerpt || "").includes("alice@example.edu"),
      "email PII must be redacted from public share excerpt",
    );

    const verifyBad = await verifyApi.GET(req("", undefined, "/verify?token=short"));
    assert.equal(verifyBad.status, 400);
    const verifyMissing = await verifyApi.GET(
      req("", undefined, "/verify?token=nonexistent_token_123456"),
    );
    assert.equal(verifyMissing.status, 404);

    const verifyOk = await verifyApi.GET(
      req("", undefined, `/verify?token=${encodeURIComponent(sharePayload.share.shareToken)}`),
    );
    assert.equal(verifyOk.status, 200);
    const verifiedBody = await verifyOk.json();
    assert.equal(verifiedBody.verified, true);
    assert.equal(verifiedBody.verification.owner, undefined);
    assert.equal(
      verifiedBody.verification.textSha256,
      sharePayload.share.textSha256,
    );

    const reportWithToken = await getReport(users[0].id, piiReport.id);
    assert.equal(reportWithToken?.shareToken, sharePayload.share.shareToken);

    const revokeRes = await shareApi.DELETE(
      req(
        cookies[0],
        undefined,
        `/share?reportId=${encodeURIComponent(piiReport.id)}`,
        "DELETE",
      ),
    );
    assert.equal(revokeRes.status, 200);
    assert.equal(
      (
        await verifyApi.GET(
          req("", undefined, `/verify?token=${encodeURIComponent(sharePayload.share.shareToken)}`),
        )
      ).status,
      404,
    );
    assert.equal(
      (await getReport(users[0].id, piiReport.id))?.shareToken,
      undefined,
    );

    // Public Benchmarks endpoint
    const benchRes = await benchmarksApi.GET(req("", undefined, "/benchmarks"));
    assert.equal(benchRes.status, 200);
    const benchBody = await benchRes.json();
    assert.equal(benchBody.measured, true);
    assert.equal(benchBody.snapshotPresent, true);
    assert.equal(benchBody.snapshot.sampleCount, 120);
    assert.equal(benchBody.snapshot.reliabilityBins.length, 10);
    assert.ok(benchBody.competitors.length >= 6);
    assert.ok(benchBody.externalBenchmarks.length >= 3);

    // Paginated & filtered GET /api/ink
    const pagedRes = await api.GET(
      req(cookies[0], undefined, "?page=1&limit=2&sort=ai"),
    );
    assert.equal(pagedRes.status, 200);
    const pagedBody = await pagedRes.json();
    assert.equal(pagedBody.page, 1);
    assert.ok(pagedBody.total >= 4);
    assert.ok(pagedBody.totalPages >= 2);
    assert.equal(pagedBody.reports.length, 2);
    assert.ok(typeof pagedBody.reports[0].aiScore === "number");

    const searchFilteredRes = await api.GET(
      req(cookies[0], undefined, "?q=PII%20share%20check"),
    );
    assert.equal(searchFilteredRes.status, 200);
    const searchFilteredBody = await searchFilteredRes.json();
    assert.equal(searchFilteredBody.total, 1);
    assert.equal(searchFilteredBody.reports[0].id, piiReport.id);

    const bandFilteredRes = await api.GET(
      req(cookies[0], undefined, "?band=ai-likely"),
    );
    assert.equal(bandFilteredRes.status, 200);
    const bandFilteredBody = await bandFilteredRes.json();
    assert.ok(bandFilteredBody.reports.length >= 1);
    for (const row of bandFilteredBody.reports) {
      assert.equal(row.aiBand, "ai-likely");
    }

    // Cleanup deletion
    assert.equal(
      (await api.POST(req(cookies[0], { action: "delete", id: report.id })))
        .status,
      200,
    );
    assert.equal(await getReport(users[0].id, report.id), null);

    if (replica) await (await mongo()).client.close();
    console.log(
      `PASS AI Ink API ${replica ? "Mongo" : "SQLite"}: zero-credit 402, wallet deduction + refund + replay, active subscription, cross-workspace writer 200, multi-file PDF/DOCX/TXT batch, compare, share/verify + revocation, public benchmarks, paginated list, forensic QR PDF, and all security boundaries.`,
    );
  } finally {
    await replica?.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
