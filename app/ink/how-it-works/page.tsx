import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  FileText,
  Layers,
  Link2,
  Quote,
  ShieldCheck,
} from "lucide-react";

export default function HowItWorks() {
  return (
    <div className="ink-page">
      <div className="ink-lead" data-ink-reveal>
        <p className="ink-kicker">THE METHODOLOGY</p>
        <h1>
          Forensic evidence you can
          <br />
          actually inspect.
        </h1>
        <p>
          Multi-signal AI writing-pattern evidence, exact and paraphrased source
          overlap, citation auditing, and adversarial text integrity in one
          transparent dossier.
        </p>
      </div>

      <div className="ink-method-grid" data-ink-reveal>
        {[
          {
            Icon: FileText,
            title: "01. Extract & segment",
            body: "Upload searchable PDF or DOCX (up to 10 MB), or TXT, Markdown, and LaTeX (up to 500 KB), or run up to 20 files at once in Batch Queue. Text is normalized into paragraph and sentence offsets.",
          },
          {
            Icon: BarChart3,
            title: "02. Multi-signal AI ensemble",
            body: "Combines local compression and sentence-variation measures with writing-style features. Optional AI critique and any explicitly configured external detector are listed separately when they run. Unicode and text-integrity checks are reported in their own section and do not affect the writing-pattern score.",
          },
          {
            Icon: Link2,
            title: "03. Match exact & paraphrased sources",
            body: "Compares drafts against your private 20-source index, uploaded study PDFs, saved lessons, optional web search, and opt-in OpenAlex/Crossref research abstracts using both 8-word shingling and skip-bigram/IDF paraphrase detection.",
          },
          {
            Icon: Quote,
            title: "04. Export & verify",
            body: "Inspect interactive sentence heatmaps and trigger tokens, export a QR-verified forensic PDF dossier, compare drafts side by side, or publish a revocable SHA-256 verification link.",
          },
        ].map(({ Icon, title, body }) => (
          <section className="ink-method-card" key={title}>
            <Icon size={25} />
            <h2>{title}</h2>
            <p>{body}</p>
          </section>
        ))}
      </div>

      <section
        className="ink-method-details"
        aria-label="Methodology, scoring limits and privacy"
        data-ink-reveal
      >
        {[
          {
            title: "How does AI Ink review writing patterns?",
            body: "Every report lists the signals that ran. Locally, AI Ink calculates compression and sentence-variation cues, writing-style features such as function-word use and lexical diversity, and a separate Unicode and text-integrity audit. If you opt in and an external detector is configured, the report identifies the signal returned by that service. An optional language-model critique sends up to 5,500 characters and contributes one low-weight qualitative signal. The 0–100 writing-pattern score is a heuristic indicator, not an authorship probability, percentage of AI-written words, or confidence interval. It does not establish who wrote the text.",
          },
          {
            title: "How do you prevent false positives on ESL and Hinglish writers?",
            body: "Writing context can affect automated signals, including formal academic phrasing, second-language writing, and code-switching. AI Ink displays a descriptive writing-context profile, but does not use it to adjust the score or claim fairness. The Benchmarks page reports error rates only for the named, small in-repo corpus; it is not evidence of performance across all writers or languages.",
          },
          {
            title: "What does source similarity and paraphrase matching measure?",
            body: "Exact similarity measures the share of eligible words inside contiguous 12+ word matches against the sources actually compared—never double-counting overlapping sources. Separately, our paraphrase engine compares sentences via skip-bigrams, 4-gram Jaccard, and weighted IDF similarity to surface rewritten or mosaic passages without inflating exact-match coverage.",
          },
          {
            title: "What adversarial evasion checks run automatically?",
            body: "AI Ink scans for Cyrillic, Greek, and Mathematical Alphanumeric homoglyphs inside Latin words, zero-width characters (excluding legitimate Indic joiners), bidirectional control overrides, punctuation jitter, and synonym-swap humanizer signatures.",
          },
          {
            title: "Which sources and citation checks are included?",
            body: "Comparisons draw from your private source index (up to 20 sources, 60k chars each), owned library PDFs, saved Syaahii lessons, pasted reference text, optional web search, and opt-in OpenAlex/Crossref abstracts. Citation auditing links numbered and author–year citations, flags uncited empirical claims, and optionally verifies up to 8 DOIs via Crossref (and Scopus when configured). Turnitin and paywalled full-text publisher repositories are not integrated.",
          },
          {
            title: "How do Batch Queue, Report Compare, and Share Verification work?",
            body: "Batch Queue processes up to 20 documents and records each item's status. Reports & Compare calculates writing-pattern signal changes, source-overlap changes, and sentence-level passage shifts between snapshots. Share & Verify creates a revocable public URL containing the SHA-256 text hash, heuristic pattern band and score, and source-overlap summary—without exposing your email or private source library.",
          },
          {
            title: "What are the system’s limits and privacy guarantees?",
            body: "Submissions are private to your account across both Student and Writer workspaces and are never added to a shared student repository. Scanned PDFs require OCR beforehand, and embedded figures/images are not assessed for AI generation. Writing-pattern indicators and source matches are limited evidence for human review, not findings of authorship or misconduct.",
          },
        ].map((item) => (
          <details key={item.title}>
            <summary>{item.title}</summary>
            <p>{item.body}</p>
          </details>
        ))}
      </section>

      <div className="ink-dialog-actions" style={{ marginTop: 28 }}>
        <p className="ink-small-print">
          <ShieldCheck size={14} style={{ verticalAlign: "-2px" }} />{" "}
          Available across Student and Writer workspaces via wallet credits, a
          purchased pack, or an active subscription.
        </p>
        <div className="ink-chip-row">
          <Link className="ink-btn ink-btn--ghost" href="/ink/benchmarks">
            View Benchmarks
          </Link>
          <Link className="ink-btn ink-btn--ghost" href="/ink/batch">
            <Layers size={15} /> Batch Queue
          </Link>
          <Link className="ink-btn" href="/ink">
            Open Scan Studio <ArrowRight size={16} />
          </Link>
        </div>
      </div>
    </div>
  );
}
