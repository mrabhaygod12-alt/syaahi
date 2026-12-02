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
          Multi-signal AI authorship calibration, exact and paraphrased source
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
            body: "Combines local deterministic Perplexity & Burstiness (conditional zlib cross-entropy + Markov surprisal), 36+ feature Computational Stylometry with ESL/Hinglish dialect priors, optional LLM Forensic Critic, and optional external neural detectors (Binoculars, Fast-DetectGPT, DeBERTa).",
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
        aria-label="Methodology, calibration and privacy"
        data-ink-reveal
      >
        {[
          {
            title: "How does AI Ink 3.0 detect AI-assisted writing?",
            body: "Every report runs a multi-signal ensemble and reports exactly which tier executed. Locally, AI Ink runs conditional compression perplexity & burstiness, 36-feature computational stylometry (function-word distributions, MTLD, Yule’s K, morphological suffixes, punctuation entropy), and an adversarial Unicode/humanizer audit. When configured, it adds an LLM forensic rubric critic and an external Python ML service running Binoculars cross-perplexity, Fast-DetectGPT curvature, and sequence classifiers. Every score includes a 95% confidence interval and per-sentence causal reasons.",
          },
          {
            title: "How do you prevent false positives on ESL and Hinglish writers?",
            body: "Naive detectors often penalize formal transition phrases common in academic ESL writing or code-switched Hinglish. AI Ink detects dialect profiles (Academic, General, Non-native/ESL, Hindi/Hinglish, Technical), removes substring-matching bugs via strict word-boundary patterns, applies dialect fairness normalization, and publishes subgroup false-positive rates openly on our Benchmarks portal.",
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
            body: "Batch Queue processes up to 20 documents concurrently and computes cohort KPIs and cross-submission overlaps. Reports & Compare calculates AI deltas, similarity deltas, and sentence-level passage shifts between any two snapshots. Share & Verify creates a revocable public verification URL containing the SHA-256 text hash, calibrated AI band & CI, and similarity percentage—without exposing your email or private sources.",
          },
          {
            title: "What are the system’s limits and privacy guarantees?",
            body: "Submissions are private to your account across both Student and Writer workspaces and are never added to a shared student repository. Scanned PDFs require OCR beforehand, and embedded figures/images are not assessed for AI generation. AI authorship and similarity scores are forensic evidence for human review—not automated misconduct verdicts.",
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
