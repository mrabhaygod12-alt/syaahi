import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { fixturePdf } from "./fixtures/pdf";
import { fixtureDocx } from "./fixtures/docx";
import { normalise, wordCount } from "../lib/ink/text";

const origin = "http://localhost:3217";
Object.assign(process.env, {
  DATA_DIR: mkdtempSync(join(tmpdir(), "syaahi-ink-browser-")),
  DATA_BACKEND: "sqlite",
  MONGODB_URI: "",
  APP_ROLE: "all",
  WORKER_MODE: "external",
  BACKEND_URL: "",
  NEXT_DIST_DIR: ".next-validation",
  NEXT_PUBLIC_APP_URL: origin,
  TAVILY_API_KEY: "",
  BRAVE_SEARCH_API_KEY: "",
});

async function main() {
  const auth = await import("../lib/auth/server"),
    { markEmailVerified } = await import("../lib/billing/rewards"),
    { saveOrder } = await import("../lib/billing/orders"),
    { SIGNUP_CREDITS } = await import("../lib/billing/allowance"),
    { spend } = await import("../lib/credits/store"),
    { db } = await import("../lib/db");

  const user = await auth.register(
    "Ink student",
    "ink-browser@example.test",
    "fixture-password-long",
  );
  await markEmailVerified(user.id);
  await saveOrder("ink-browser-paid", user.id, "try", 900, 3);
  db()
    .prepare(
      "UPDATE orders SET paid=1,payment_id='pay_browser_fixture' WHERE id='ink-browser-paid'",
    )
    .run();

  const free = await auth.register(
    "Free student",
    "ink-free@example.test",
    "fixture-password-long",
  );
  await markEmailVerified(free.id);
  // Drain signup credits so this account tests the 0-credit unpaid gate
  await spend(free.id, SIGNUP_CREDITS);

  const writer = await auth.register(
    "Ink writer",
    "ink-writer@example.test",
    "fixture-password-long",
  );
  await markEmailVerified(writer.id);
  db()
    .prepare("UPDATE users SET workspace='writer' WHERE id=?")
    .run(writer.id);

  const cookie = async (u: typeof user) =>
    (await auth.startSession(u, new Request(origin))).headers
      .get("set-cookie")!
      .split(";")[0]
      .split("=")[1];

  const paidCookie = await cookie(user),
    freeCookie = await cookie(free),
    writerCookie = await cookie(writer);

  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--port", "3217"],
    { env: process.env, windowsHide: true, stdio: "ignore" },
  );
  const browser = await chromium.launch({ headless: true });

  try {
    let healthy = false;
    for (let i = 0; i < 150; i++) {
      try {
        if ((await fetch(origin + "/api/health")).ok) {
          healthy = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert(healthy, "test server did not start");

    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies([
      { name: "syaahi-session", value: paidCookie, url: origin },
    ]);

    const page = await context.newPage(),
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    const text =
      "Machine learning models require substantial amounts of labelled training data to generalise well. When the training set is small or biased the resulting model tends to reproduce those biases at inference time. Researchers have therefore explored semi supervised approaches that combine a small labelled set with a much larger unlabelled corpus.";
    const aiSampleText =
      "It is important to note that artificial intelligence plays a crucial role in modern classrooms. In today's fast-paced digital age, educators navigate the complexities of adaptive tools and personalized instruction. Furthermore, these innovative frameworks facilitate a comprehensive understanding of multifaceted concepts across diverse learning environments. Moreover, automated assessment systems leverage cutting-edge analytics to enhance student engagement and optimize pedagogical outcomes.";

    const out = "output/ink-research";
    mkdirSync(out, { recursive: true });

    const assertLayoutClean = async (label: string) => {
      const stats = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        nestedMains: document.querySelectorAll("main main").length,
        mainCount: document.querySelectorAll("main").length,
      }));
      assert(
        stats.scrollWidth <= stats.innerWidth + 1,
        `${label} overflows horizontally (${stats.scrollWidth} > ${stats.innerWidth})`,
      );
      assert.equal(
        stats.nestedMains,
        0,
        `${label} must not contain nested <main> landmarks`,
      );
      assert(
        stats.mainCount <= 1,
        `${label} should have at most 1 <main> landmark, got ${stats.mainCount}`,
      );
    };

    // --------------------------------------------------------- 1. /ink/sources
    await page.goto(origin + "/ink/sources");
    if (
      await page
        .getByRole("button", { name: "Essential only", exact: true })
        .isVisible()
    ) {
      await page
        .getByRole("button", { name: "Essential only", exact: true })
        .click();
    }
    await page.getByRole("button", { name: "Add source", exact: true }).click();
    const indexDialog = page.getByRole("dialog", {
      name: "Add a private source",
    });
    await indexDialog.getByLabel("Import index source").setInputFiles({
      name: "research-reference.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: fixtureDocx(text),
    });
    await indexDialog
      .getByLabel("Source title")
      .fill("Private research reference");
    await indexDialog
      .getByRole("button", { name: "Index source", exact: true })
      .click();
    await indexDialog.waitFor({ state: "hidden" });
    await page
      .getByRole("heading", { name: "Private research reference", exact: true })
      .waitFor();
    await page
      .getByLabel("Search indexed sources")
      .fill("missing source title");
    await page.getByText("No sources found.", { exact: true }).waitFor();
    await page.getByLabel("Search indexed sources").fill("");

    // --------------------------------------------------------- 2. /ink Scan Studio
    await page.goto(origin + "/ink");
    await page
      .getByRole("button", { name: "Upload document", exact: true })
      .waitFor();
    if (
      await page
        .getByRole("button", { name: "Essential only", exact: true })
        .isVisible()
    ) {
      await page
        .getByRole("button", { name: "Essential only", exact: true })
        .click();
    }
    await page.screenshot({
      path: out + "/desktop-upload.png",
      fullPage: true,
      animations: "disabled",
    });

    await page.getByRole("button", { name: /Or paste your text/ }).click();
    const paste = page.getByRole("dialog", { name: "Paste your draft" });
    await paste
      .getByLabel("Title", { exact: true })
      .fill("Research chapter — integrity review");
    await paste.getByLabel("Your text", { exact: true }).fill(text);
    await page.screenshot({ path: out + "/paste-dialog.png" });
    await paste.getByRole("button", { name: "Use this draft" }).click();
    assert.equal(await page.locator("#ink-text").inputValue(), text);

    // Cancel replacing a populated draft; then exercise real PDF and DOCX import through the UI.
    await page.locator("#ink-file").setInputFiles({
      name: "chapter.pdf",
      mimeType: "application/pdf",
      buffer: fixturePdf(text),
    });
    const replace = page.getByRole("dialog", {
      name: "Replace your current draft?",
    });
    await replace.getByRole("button", { name: "Keep current draft" }).click();
    assert.equal(await page.locator("#ink-text").inputValue(), text);

    await page.locator("#ink-file").setInputFiles({
      name: "chapter.pdf",
      mimeType: "application/pdf",
      buffer: fixturePdf(text),
    });
    await replace
      .getByRole("button", { name: "Replace draft", exact: true })
      .click();
    await page.getByText("chapter.pdf", { exact: true }).waitFor();

    await page.locator("#ink-file").setInputFiles({
      name: "chapter.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: fixtureDocx(text),
    });
    await replace
      .getByRole("button", { name: "Replace draft", exact: true })
      .click();
    await page.getByText("chapter.docx", { exact: true }).waitFor();
    assert.equal((await page.locator("#ink-text").inputValue()).trim(), text);

    await page.locator("#ink-file").setInputFiles({
      name: "broken.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("not a zip"),
    });
    await replace
      .getByRole("button", { name: "Replace draft", exact: true })
      .click();
    await page.getByRole("alert").waitFor();
    assert.equal(
      (await page.locator("#ink-text").inputValue()).trim(),
      text,
      "failed upload replaced good draft",
    );

    const countingText = text + " doi:10.1234/example.";
    await page.locator("#ink-text").fill(countingText);
    await page
      .getByRole("region", { name: "Submit a draft", exact: true })
      .getByText(`${wordCount(normalise(countingText))} words`, { exact: true })
      .waitFor();
    await page.locator("#ink-text").fill(text);
    await page
      .getByText(
        "Your private index will be checked. The report shows which sources were compared.",
        { exact: true },
      )
      .waitFor();
    await page
      .getByLabel("Compare private source index", { exact: true })
      .uncheck();
    await page
      .getByText(
        "Add a source to compare overlap. Without one, only AI authorship, integrity, and citation checks run.",
        { exact: true },
      )
      .waitFor();
    await page
      .getByLabel("Compare private source index", { exact: true })
      .check();

    await page.locator("#ink-dialect").selectOption("academic");
    assert.equal(await page.locator("#ink-dialect").inputValue(), "academic");
    await page.locator("#ink-dialect").selectOption("auto");

    await page.getByRole("button", { name: "Add comparison sources" }).click();
    const sources = page.getByRole("dialog", { name: "Comparison sources" });
    await sources.getByLabel("Reference text to compare (optional)").fill(text);
    await page.keyboard.press("Escape");
    assert.equal(await sources.isVisible(), false);
    assert.equal(
      await page
        .getByRole("button", { name: "Add comparison sources" })
        .evaluate((e) => e === document.activeElement),
      true,
      "dialog did not restore focus",
    );

    await page
      .locator("#ink-title")
      .fill("Research chapter — integrity review");
    await page.screenshot({
      path: out + "/desktop-composer.png",
      fullPage: true,
      animations: "disabled",
    });

    await page
      .getByRole("button", { name: "Check this draft", exact: true })
      .click();
    await page.waitForURL(/\/ink\/report\//);
    await page
      .getByRole("heading", {
        name: "Research chapter — integrity review",
        exact: true,
      })
      .waitFor();

    // --------------------------------------------------------- 3. /ink/report/[id] AI Ink 3.0 interactions
    await page
      .getByRole("region", { name: "Dual-axis forensic verdict", exact: true })
      .waitFor();
    assert((await page.locator(".ink-gauge-ring").count()) === 1);
    assert((await page.locator("mark[data-kind=plag]").count()) > 0);
    const id = page.url().split("/").pop()!;

    await page
      .getByText(/Private index: 1 indexed, 1 candidates, 1 compared/)
      .waitFor();

    // Heatmap layer chips & threshold slider
    await page.getByRole("button", { name: "AI Heatmap", exact: true }).click();
    assert.equal(
      await page
        .getByRole("button", { name: "AI Heatmap", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await page
      .getByRole("button", { name: "All Layers", exact: true })
      .click();
    const thresholdSlider = page.locator("#ink-ai-threshold");
    await thresholdSlider.fill("50");
    await thresholdSlider.fill("0");

    // Sentence inspector selection
    const firstSentence = page.locator(".ink-sent").first();
    await firstSentence.click();
    assert.equal(await firstSentence.getAttribute("data-selected"), "true");

    // Similarity filters & reset
    await page
      .getByRole("button", { name: "Similarity filters", exact: true })
      .click();
    const filters = page.getByRole("dialog", {
      name: "Similarity filters",
      exact: true,
    });
    await filters.getByLabel("Exclude bibliography", { exact: true }).check();
    await filters
      .getByLabel("Exclude paired quotations", { exact: true })
      .check();
    await filters
      .getByLabel("Minimum matching words", { exact: true })
      .fill("100");
    await filters.getByRole("button", { name: "Done", exact: true }).click();
    assert.equal(
      await page.locator("mark[data-kind=plag]").count(),
      0,
      "minimum run filter removes short runs",
    );

    await page
      .getByRole("button", { name: "Similarity filters", exact: true })
      .click();
    await filters
      .getByRole("button", { name: "Reset filters", exact: true })
      .click();
    assert.equal(
      await filters
        .getByLabel("Exclude bibliography", { exact: true })
        .isChecked(),
      false,
    );
    await filters.getByRole("button", { name: "Done", exact: true }).click();
    assert(
      (await page.locator("mark[data-kind=plag]").count()) > 0,
      "reset restores original evidence",
    );

    // Keyboard tab navigation across 5 AI Ink 3.0 tabs
    await page.getByRole("tab", { name: "Document & Heatmap" }).focus();
    await page.keyboard.press("ArrowRight");
    await page
      .getByRole("heading", { name: /AI Detector Ensemble/, exact: false })
      .waitFor();
    await page.keyboard.press("ArrowRight");
    await page
      .getByRole("heading", { name: "Exact Matching Sources", exact: true })
      .waitFor();
    await page.keyboard.press("Home");
    assert.equal(
      await page
        .getByRole("tab", { name: "Document & Heatmap" })
        .getAttribute("aria-selected"),
      "true",
    );

    // JSON & Forensic PDF downloads
    const downloadWait = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Export JSON", exact: true })
      .first()
      .click();
    const downloaded = await downloadWait;
    assert.equal(downloaded.suggestedFilename(), "ai-ink-report.json");

    await page.screenshot({
      path: out + "/desktop-report.png",
      fullPage: true,
      animations: "disabled",
    });

    await page.getByRole("button", { name: "Compare source" }).first().click();
    const evidence = page.getByRole("dialog", {
      name: /Exact Match|Side-by-side/,
    });
    await evidence.waitFor();
    assert((await evidence.innerText()).includes("Machine learning"));
    await page.screenshot({ path: out + "/source-dialog.png" });
    await evidence.getByRole("button", { name: "Close dialog" }).click();

    const pdfWait = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download Forensic PDF", exact: true })
      .click();
    const pdf = await pdfWait;
    assert.equal(pdf.suggestedFilename(), "ai-ink-integrity-report.pdf");

    // Integrity & Dossier tab
    await page
      .getByRole("tab", { name: "Integrity & Dossier", exact: true })
      .click();
    await page
      .getByRole("heading", {
        name: "Attack & Evasion Integrity Audit",
        exact: true,
      })
      .waitFor();
    await page
      .getByRole("link", { name: /Google Scholar/ })
      .waitFor();
    assert.equal(
      await page
        .getByRole("link", { name: "Improve writing", exact: true })
        .count(),
      0,
    );

    // Create Share & Verify Link
    await page
      .getByRole("button", { name: /Share & Verify Link/ })
      .click();
    const shareDialog = page.getByRole("dialog", {
      name: "Share & Verify Report",
    });
    await shareDialog
      .getByLabel(
        "Include sanitized opening excerpt on public verification card",
        { exact: true },
      )
      .check();
    await shareDialog
      .getByRole("button", { name: "Create verification link", exact: true })
      .click();
    await shareDialog.locator("#ink-share-url").waitFor();
    const shareUrlValue = await shareDialog
      .locator("#ink-share-url")
      .inputValue();
    const sharePath = new URL(shareUrlValue, origin).pathname;
    assert.match(sharePath, /^\/ink\/verify\/.+/);
    await shareDialog.getByRole("button", { name: "Close dialog" }).click();

    // Visit /ink/verify/[token] publicly (separate unauthenticated context!)
    const anonContext = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    const anonPage = await anonContext.newPage();
    anonPage.on("pageerror", (e) => errors.push(e.message));
    await anonPage.goto(origin + sharePath);
    await anonPage
      .getByText(/Verified authentic Syaahii AI Ink snapshot/)
      .waitFor();
    await anonPage.getByText("SHA-256 Content Fingerprint").waitFor();
    await anonContext.close();

    // --------------------------------------------------------- 4. /ink/batch multi-file cohort UI
    await page.goto(origin + "/ink/batch");
    await page
      .getByRole("heading", { name: /Cohort checking/ })
      .waitFor();
    await page.locator("#ink-batch-title").fill("Playwright Batch Cohort");
    await page
      .getByLabel("Select multiple documents for batch check", { exact: true })
      .setInputFiles([
        {
          name: "cohort-human.pdf",
          mimeType: "application/pdf",
          buffer: fixturePdf(text),
        },
        {
          name: "cohort-ai.docx",
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buffer: fixtureDocx(aiSampleText),
        },
      ]);
    await page
      .getByRole("button", { name: "Run batch (2 docs)", exact: true })
      .click();
    await page
      .getByRole("region", { name: "Active batch cohort summary", exact: true })
      .getByText("completed", { exact: true })
      .first()
      .waitFor({ timeout: 25000 });
    assert(
      (await page.locator(".ink-batch-table tbody tr").count()) === 2,
      "batch table should list 2 items",
    );
    await page
      .locator(".ink-batch-table th button", { hasText: "AI %" })
      .click();

    // --------------------------------------------------------- 5. /ink/benchmarks portal
    await page.goto(origin + "/ink/benchmarks");
    await page
      .getByText(/Measured Snapshot \(120 samples: 60 human \/ 60 AI\)/)
      .waitFor();
    await page.getByText("AUROC (ROC Area)").waitFor();
    await page.getByText("Dialect & ESL Fairness Guardrails").waitFor();
    const binDot = page.locator(".ink-reliability-svg circle").first();
    await binDot.click();
    await page.getByText("10-Bin Reliability Inspector").waitFor();

    // --------------------------------------------------------- 6. /ink/rewrite redirect + Responsive 9-route sweep
    await page.goto(origin + "/ink/rewrite");
    await page.waitForURL(origin + "/ink");

    const routesToCheck: Array<[string, string]> = [
      ["product", "/ai-ink"],
      ["upload", "/ink"],
      ["batch", "/ink/batch"],
      ["library", "/ink/reports"],
      ["report", `/ink/report/${id}`],
      ["source-index", "/ink/sources"],
      ["benchmarks", "/ink/benchmarks"],
      ["method", "/ink/how-it-works"],
      ["verify", sharePath],
    ];

    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 1000 });
      for (const [key, path] of routesToCheck) {
        await page.goto(origin + path);
        await page.locator("h1").first().waitFor();
        await page
          .getByText("Opening your desk…", { exact: true })
          .waitFor({ state: "hidden" });
        await page
          .getByText("Loading benchmark snapshot…", { exact: true })
          .waitFor({ state: "hidden" });
        await page
          .getByText("Verifying report signature…", { exact: true })
          .waitFor({ state: "hidden" });
        await assertLayoutClean(`${key} ${width}`);
        await page.screenshot({
          path: `${out}/${width}-${key}.png`,
          fullPage: true,
          animations: "disabled",
        });
      }
    }

    // Verify mobile navigation drawer opens & closes on 390px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + "/ink");
    const mobileToggle = page.locator(".ink-mobile-toggle");
    await mobileToggle.waitFor();
    await mobileToggle.click();
    assert.equal(await mobileToggle.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await mobileToggle.getAttribute("aria-expanded"), "false");

    await page.setViewportSize({ width: 1440, height: 1000 });

    // --------------------------------------------------------- 7. SEO & Robots checks
    await page.goto(origin + "/ai-ink");
    assert.equal(
      new URL(
        (await page.locator('link[rel="canonical"]').getAttribute("href"))!,
      ).pathname,
      "/ai-ink",
    );
    assert(
      !(
        await page.locator('meta[name="robots"]').getAttribute("content")
      )?.includes("noindex"),
    );
    const schemas = await page
      .locator('script[type="application/ld+json"]')
      .allTextContents();
    assert(schemas.some((s) => JSON.parse(s)["@type"] === "FAQPage"));

    await page.goto(origin + `/ink/report/${id}`);
    assert(
      (
        await page.locator('meta[name="robots"]').getAttribute("content")
      )?.includes("noindex"),
    );

    // --------------------------------------------------------- 8. Paraphrase / References report checks
    const original =
      "Machine learning models need a representative training collection and careful evaluation before their findings can support a practical research conclusion.";
    const nearText = original
      .replace("representative", "balanced")
      .replace("practical", "reliable");
    const nearResult = await context.request.post(origin + "/api/ink", {
      headers: { Origin: origin },
      data: {
        text:
          nearText +
          "\n\n" +
          nearText +
          ' Results improved by 20 percent [3].\n\nA source quotation: "' +
          original.replace("collection and", "collection\nand") +
          '"\n\nReferences\n[1] Smith, J. (2024). Research. doi:10.1234/fixture-reference',
        referenceText: original.repeat(3),
        allowWeb: false,
        useIndex: false,
        verifyScholarly: false,
        useLlmForensic: false,
        title: "Changed wording review",
        requestId: "browser-phrase-reference",
      },
    });
    assert.equal(nearResult.status(), 200, await nearResult.text());
    const nearReport = (await nearResult.json()).report;
    assert(nearReport.phrasing.candidates.length > 0);

    await page.goto(origin + `/ink/report/${nearReport.id}`);
    await page.getByRole("tab", { name: "Sources & Paraphrases" }).click();
    await page
      .getByRole("heading", {
        name: "Paraphrased & Semantic Source Matches",
        exact: true,
      })
      .waitFor();
    await page.getByRole("tab", { name: "Document & Heatmap" }).click();
    assert((await page.locator("mark[data-kind=plag]").count()) > 0);
    await page
      .getByRole("button", { name: "Similarity filters", exact: true })
      .click();
    await filters
      .getByLabel("Exclude paired quotations", { exact: true })
      .check();
    await filters.getByRole("button", { name: "Done", exact: true }).click();
    assert.equal(
      await page.locator("mark[data-kind=plag]").count(),
      0,
      "wrapped quotation must be excluded from exact overlap",
    );
    await page
      .getByRole("button", { name: "Similarity filters", exact: true })
      .click();
    await filters
      .getByRole("button", { name: "Reset filters", exact: true })
      .click();
    await filters.getByRole("button", { name: "Done", exact: true }).click();
    assert(
      (await page.locator("mark[data-kind=plag]").count()) > 0,
      "reset restores wrapped quotation evidence",
    );

    await page.locator("mark[data-kind=plag]").first().click();
    await page
      .getByRole("button", { name: "Compare source", exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog", { name: /Exact Match|Side-by-side/ })
      .waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "References & DOIs" }).click();
    await page
      .getByText("Citation [3] has no matching numbered reference.", {
        exact: true,
      })
      .waitFor();
    await page.screenshot({ path: out + "/references.png", fullPage: true });

    // --------------------------------------------------------- 9. /ink/sources delete cancel + confirm
    await page.goto(origin + "/ink/sources");
    await page
      .getByRole("button", {
        name: "Remove Private research reference",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Keep source", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Private research reference", exact: true })
      .waitFor();
    await page
      .getByRole("button", {
        name: "Remove Private research reference",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Delete indexed source", exact: true })
      .click();
    await page
      .getByText("A private comparison shelf.", { exact: true })
      .waitFor();

    // --------------------------------------------------------- 10. Dashboard nav check
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(origin + "/dashboard");
      const primaryInk = page.locator(".hub-rail nav > a.hub-primary-ink");
      await primaryInk.waitFor();
      assert.equal(await primaryInk.getAttribute("href"), "/ink");
      assert.equal(
        await page.locator('.hub-tools-menu a[href="/ink"]').count(),
        0,
      );
      await assertLayoutClean(`dashboard primary navigation ${width}`);
    }

    // --------------------------------------------------------- 11. /ink/reports filter, compare 2 reports, & delete
    await page.goto(origin + "/ink/reports");
    await page.getByLabel("Search reports").fill("does-not-exist");
    await page.getByText("No documents found", { exact: true }).waitFor();
    await page.getByLabel("Search reports").fill("");
    await page
      .getByRole("button", { name: "AI-likely", exact: true })
      .click();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await page
      .getByRole("button", { name: "Highest AI %", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Newest", exact: true })
      .click();

    const compareCheckboxes = page.locator(
      'input[type="checkbox"][aria-label*="for comparison"]',
    );
    await compareCheckboxes.nth(0).check();
    await compareCheckboxes.nth(1).check();
    await page
      .getByRole("button", { name: "Compare Selected (2)", exact: true })
      .click();
    const compareModal = page.getByRole("dialog", {
      name: "Side-by-Side Report Comparison",
      exact: true,
    });
    await compareModal.waitFor();
    await compareModal.getByText("AI Authorship Signal").waitFor();
    await compareModal.getByRole("button", { name: "Done", exact: true }).click();

    await page.getByLabel("Search reports").fill("Research chapter");
    await page.getByRole("link", { name: /Research chapter/ }).waitFor();

    await page.goto(origin + `/ink/report/${id}`);
    await page
      .getByRole("button", { name: "Delete report", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Keep report", exact: true })
      .click();
    assert.match(page.url(), /\/ink\/report\//);
    await page
      .getByRole("button", { name: "Delete report", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Delete this report?" })
      .getByRole("button", { name: "Delete report", exact: true })
      .click();
    await page.waitForURL(/\/ink\/reports$/);

    // --------------------------------------------------------- 12. Free 0-credit, Writer cross-workspace, and Anonymous gates
    await context.clearCookies();
    await context.addCookies([
      { name: "syaahi-session", value: freeCookie, url: origin },
    ]);
    await page.goto(origin + "/ink");
    await page
      .getByRole("link", { name: "View student plans", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Upload document", exact: true })
        .count(),
      0,
    );

    await context.clearCookies();
    await context.addCookies([
      { name: "syaahi-session", value: writerCookie, url: origin },
    ]);
    await page.goto(origin + "/ink");
    await page
      .getByRole("button", { name: "Upload document", exact: true })
      .waitFor();

    await context.clearCookies();
    await page.goto(origin + "/ink");
    await page.getByRole("link", { name: "Sign in", exact: true }).waitFor();

    assert.deepEqual(errors, [], `Uncaught page errors: ${errors.join("; ")}`);
    console.log(
      "PASS AI Ink 3.0 browser suite: all 9 routes across 320/390/768/1440px, zero overflow, zero nested <main>, interactive heatmap/filters/tabs/compare, batch cohort queue, benchmarks SVG reliability inspector, share/verify link, writer cross-workspace, free 0-credit & login gates, zero page errors.",
    );
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
