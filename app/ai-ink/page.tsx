import ProductPage from "@/components/ProductPage";
import { pageMeta, SITE, jsonLd, faqSchema } from "@/lib/seo";

export const metadata = pageMeta({
  title:
    "AI Ink 3.0: calibrated AI detection, plagiarism & forensic dossier",
  path: "/ai-ink",
  description:
    "Analyze PDF, DOCX, TXT, Markdown, and LaTeX drafts with AI Ink 3.0: multi-signal AI authorship heatmaps, ESL/Hinglish dialect calibration, paraphrase & source similarity, DOI checks, batch queues, and QR-verified forensic PDFs.",
});

const faqs = [
  {
    q: "How does AI Ink 3.0 evaluate AI-assisted writing?",
    a: "AI Ink runs a calibrated multi-signal ensemble combining deterministic conditional compression perplexity and burstiness, 36-feature computational stylometry, and an adversarial Unicode/humanizer audit—plus an optional LLM forensic critic and external Binoculars, Fast-DetectGPT, and transformer sequence classifiers when configured. Every report discloses the active detector tier, 95% confidence interval, and sentence-level causal explanations.",
  },
  {
    q: "Does AI Ink unfairly flag non-native English (ESL) or Hinglish writers?",
    a: "AI Ink explicitly detects dialect profiles (Academic, General, Non-native/ESL, Hindi/Hinglish, and Technical), applies strict word-boundary pattern matching instead of naive substring rules, adjusts calibration priors for dialect register, and publishes subgroup false-positive rates on our public Benchmarks portal.",
  },
  {
    q: "Can AI Ink detect paraphrased passages and exact text overlap?",
    a: "Yes. Exact matching uses 8-word shingling with 12+ word runs without double-counting overlapping sources. Separately, our semantic/paraphrase detector uses skip-bigrams, 4-gram Jaccard, and weighted IDF overlap to surface rewritten and patchwritten passages alongside exact source excerpts.",
  },
  {
    q: "What file formats and batch workflows are supported?",
    a: "Upload searchable PDF or DOCX files up to 10 MB, or UTF-8/UTF-16 TXT, Markdown, and LaTeX files up to 500 KB (200–120,000 characters per document). Use Batch Queue to check up to 20 documents simultaneously with cohort KPIs and cross-submission overlap detection.",
  },
  {
    q: "What adversarial evasion tricks does AI Ink catch?",
    a: "The integrity auditor scans for Cyrillic, Greek, and Mathematical Alphanumeric homoglyphs, hidden zero-width characters, bidirectional control overrides, punctuation jitter, and synonym-swap humanizer signatures.",
  },
  {
    q: "How do forensic PDF dossiers and public verification links work?",
    a: "Every report can export a forensic PDF embedded with a verification QR code and SHA-256 document fingerprint. You can also generate a revocable /ink/verify/[token] link that lets reviewers confirm the report hash, calibrated AI band, and similarity score without exposing your private sources or email.",
  },
  {
    q: "Does AI Ink search Google Scholar, Turnitin, or analyze images?",
    a: "No. AI Ink never misrepresents external database coverage: Turnitin and paywalled publisher corpora are not connected, Google Scholar is offered as a manual lookup, and image pixels/charts are not analyzed for AI origin. Opt-in research discovery queries OpenAlex and Crossref abstracts, and DOI verification checks Crossref (and Scopus when configured).",
  },
  {
    q: "Who can access AI Ink and are papers kept private?",
    a: "AI Ink works across both Student and Writer workspaces using wallet credits, a purchased pack, or an active subscription. Submissions remain private to your account and are never added to any shared student repository.",
  },
];

export default function Page() {
  return (
    <ProductPage
      title="Forensic clarity for every draft."
      kicker="AI INK 3.0 BY SYAAHII"
      path="/ai-ink"
      lede="Multi-signal AI authorship heatmaps, exact and paraphrased source matching, citation auditing, batch cohort queues, and open calibration benchmarks—built for writers, students, and researchers."
      schema={{
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: "AI Ink 3.0 by Syaahii",
        url: `${SITE.url}/ai-ink`,
        applicationCategory: "EducationalApplication",
        operatingSystem: "Web browser",
        description:
          "Calibrated multi-signal AI authorship heatmaps, source similarity and paraphrase review, reference/DOI auditing, batch document queues, and SHA-256 verified forensic PDF dossiers.",
        featureList: [
          "Sentence & token-level AI authorship heatmaps",
          "Perplexity, burstiness, stylometry & adversarial Unicode ensemble",
          "ESL and Hindi/Hinglish dialect fairness calibration",
          "PDF, DOCX, TXT, Markdown & LaTeX import",
          "Batch document queue for up to 20 files",
          "Exact shingling & paraphrase overlap comparison",
          "Reference-list audit & Crossref DOI verification",
          "QR-verified forensic PDF dossier & public /ink/verify links",
          "Public AUROC, ECE & dialect fairness benchmarks",
        ],
        dateModified: "2026-12-02",
        publisher: { "@type": "Organization", name: "Syaahii", url: SITE.url },
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(faqSchema(faqs)) }}
      />

      <section className="product-answer">
        <p className="small">Updated 2 December 2026</p>
        <h2>What is AI Ink 3.0?</h2>
        <p>
          AI Ink is Syaahii’s forensic writing and research integrity studio.
          Instead of a single opaque percentage, every report pairs calibrated
          AI authorship signals with exact and paraphrased source evidence,
          reference verification, and tamper-evident export.
        </p>
        <div className="product-link-row">
          <a className="btn dark" href="/ink">
            Open Scan Studio →
          </a>
          <a className="btn light" href="/ink/batch">
            Batch Document Queue
          </a>
          <a className="btn light" href="/ink/benchmarks">
            Accuracy &amp; Benchmarks
          </a>
        </div>
      </section>

      <section>
        <h2>Built for transparent forensic review.</h2>
        <div className="product-feature-grid">
          {[
            {
              title: "Interactive AI & Token Heatmaps",
              body: "Inspect sentence-by-sentence AI probability bands, perplexity/burstiness/curvature mini-bars, causal explanations, and trigger token attributions.",
            },
            {
              title: "Dialect-Fair Calibration",
              body: "Explicit calibration profiles for Academic, ESL, and Hindi/Hinglish prose prevent false-positive spikes on structured non-native writing.",
            },
            {
              title: "Batch Cohort Queue & Compare",
              body: "Upload up to 20 PDF, DOCX, or text files simultaneously, monitor cohort risk metrics, and diff any two report snapshots side by side.",
            },
            {
              title: "Forensic PDF & SHA-256 Verification",
              body: "Export QR-embedded forensic PDF dossiers or issue revocable /ink/verify links backed by SHA-256 content hashes.",
            },
          ].map((x) => (
            <article className="card" key={x.title}>
              <h3>{x.title}</h3>
              <p>{x.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="product-answer">
        <h2>Honest architecture and open benchmarks.</h2>
        <p>
          Every report discloses which detector tier executed—local
          deterministic statistical &amp; stylometry, LLM forensic rubric, or
          external neural detectors—alongside 95% confidence bounds and real
          measured AUROC, ECE, and subgroup false-positive metrics.
        </p>
        <p>
          Similarity and AI signals are evidence for human judgment, never
          automated plagiarism or misconduct verdicts.
        </p>
        <div className="product-link-row">
          <a href="/ink/benchmarks">Explore calibration &amp; bias benchmarks →</a>
          <a href="/ink/how-it-works">Read full methodology &amp; limits →</a>
        </div>
      </section>

      <section>
        <h2>Questions about AI Ink 3.0</h2>
        {faqs.map((f, i) => (
          <details
            className="card"
            key={f.q}
            id={`ai-ink-faq-${i + 1}`}
            style={{ marginTop: 10 }}
          >
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </section>

      <section className="product-answer">
        <h2>Connected across your Syaahii workspace.</h2>
        <p>
          Check drafts directly against your saved lessons, uploaded study PDFs,
          and private research index across both Student and Writer accounts.
        </p>
        <a href="/ink">Scan Studio</a> · <a href="/ink/batch">Batch Queue</a> ·{" "}
        <a href="/ink/benchmarks">Benchmarks</a> ·{" "}
        <a href="/pricing">Plans &amp; credits</a>
      </section>
    </ProductPage>
  );
}
