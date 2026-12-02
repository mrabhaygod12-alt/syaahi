import ProductPage from "@/components/ProductPage";
import { pageMeta, SITE, jsonLd, faqSchema } from "@/lib/seo";

export const metadata = pageMeta({
  title: "AI Ink by Syaahii: writing-pattern and source review",
  path: "/ai-ink",
  description:
    "Review document writing-pattern signals, compare selected sources, inspect citations and text integrity, and export a private report. Results support human review and do not prove authorship or misconduct.",
});

const faqs = [
  {
    q: "What does the AI writing-pattern review tell me?",
    a: "AI Ink combines local text-statistics and writing-style cues into a heuristic writing-pattern indicator. It is not a probability, a percentage of AI-written words, or proof of who wrote a document. Optional configured services are identified separately when they return a result. A qualified person should review the document and evidence before making a decision.",
  },
  {
    q: "Does AI Ink correct its score for ESL or Hinglish writing?",
    a: "No. Writing context can affect automated text signals. AI Ink may show a descriptive writing-context profile, but it does not adjust the result for a dialect or claim validated fairness across languages or groups. Current evaluation results apply only to the named benchmark corpus.",
  },
  {
    q: "What does source similarity compare?",
    a: "It compares extracted text only with the sources available to and selected for that scan, such as material you add, your private index, configured public search results, or eligible research abstracts. The report identifies the sources it actually compared. It does not include Turnitin’s student-paper repository or licensed publisher full text.",
  },
  {
    q: "Does AI Ink detect hallucinations or verify that claims are true?",
    a: "No. It can flag some citation-structure issues, uncited claim candidates, and DOI metadata for review. A resolved reference or a relevant search result does not prove that a claim is true or supported. AI Ink is not a fact-checking service.",
  },
  {
    q: "Does AI Ink provide expert feedback?",
    a: "No human expert review is included. A separate, optional AI writing critique may be available when the configured provider is working; its output is AI-generated feedback, not expert advice or an authorship finding.",
  },
  {
    q: "What file formats and batch workflows are supported?",
    a: "AI Ink accepts searchable PDF and DOCX files up to 10 MB, or TXT, Markdown, and LaTeX files up to 500 KB. Scans support 200–120,000 characters per document. Batch Queue accepts up to 20 documents. Scanned-image OCR and embedded figure or image authorship analysis are not included.",
  },
  {
    q: "Is AI Ink equivalent to Turnitin, GPTZero, Originality.ai, or Copyleaks?",
    a: "No. AI Ink has not been independently evaluated head-to-head against those services and does not claim equivalent accuracy, source coverage, or detector capabilities. It does not access Turnitin’s paper repository or provide licensed publisher full-text matching.",
  },
  {
    q: "How do citation and reference checks work?",
    a: "AI Ink checks supported citation and reference patterns, surfaces some uncited claim candidates, and can optionally send DOI identifiers to configured metadata services such as Crossref. These checks can miss issues and do not establish that a source supports the surrounding claim.",
  },
  {
    q: "Are reports private?",
    a: "Reports are private to your account unless you create a share link. Optional external services are described in the scan settings; enabling them may send document text, selected excerpts, or identifiers to those services. Review those controls before starting a scan.",
  },
];

export default function Page() {
  return (
    <ProductPage
      title="A clearer review of every draft."
      kicker="AI INK BY SYAAHII"
      path="/ai-ink"
      lede="Inspect heuristic writing-pattern indicators, source matches, citation structure, and text-integrity signals in one private report. Every result shows its scope and limits."
      schema={{
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: "AI Ink by Syaahii",
        url: `${SITE.url}/ai-ink`,
        applicationCategory: "EducationalApplication",
        operatingSystem: "Web browser",
        description:
          "Private document review with heuristic writing-pattern signals, selected-source comparisons, citation and DOI checks, text-integrity findings, and downloadable reports.",
        featureList: [
          "Heuristic writing-pattern indicators with signal-level disclosure",
          "Exact and fuzzy text matching against sources available to the scan",
          "Citation structure and optional DOI metadata checks",
          "Separate text-integrity review",
          "PDF, DOCX, TXT, Markdown, and LaTeX import",
          "Batch document queue for up to 20 files",
          "Private report export and optional revocable verification links",
        ],
        dateModified: "2026-12-03",
        publisher: { "@type": "Organization", name: "Syaahii", url: SITE.url },
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(faqSchema(faqs)) }}
      />

      <section className="product-answer">
        <p className="small">Updated 3 December 2026</p>
        <h2>What AI Ink checks</h2>
        <p>
          AI Ink is a document-review tool. It reports heuristic writing-pattern
          signals separately from source similarity, citation structure, and
          text-integrity findings. These checks answer different questions and
          should be interpreted with the document and original sources in view.
        </p>
        <div className="product-link-row">
          <a className="btn dark" href="/ink">
            Open Scan Studio →
          </a>
          <a className="btn light" href="/ink/batch">
            Batch Document Queue
          </a>
          <a className="btn light" href="/ink/benchmarks">
            Evaluation notes
          </a>
        </div>
      </section>

      <section>
        <h2>Four kinds of evidence, kept separate.</h2>
        <div className="product-feature-grid">
          {[
            {
              title: "Writing-pattern indicators",
              body: "Review a heuristic score and the signals that ran. It is not a calibrated probability, a percentage of AI-written words, or a causal explanation of authorship.",
            },
            {
              title: "Selected-source comparison",
              body: "Inspect exact and fuzzy matches against the sources available to the scan. Results do not imply access to an institution’s private paper repository or every web page.",
            },
            {
              title: "Citation and DOI review",
              body: "Find supported citation/reference structure issues and optionally verify DOI metadata. A DOI match does not confirm that a reference supports a claim.",
            },
            {
              title: "Text-integrity review",
              body: "See detectable text and Unicode anomalies in a separate section. They can be reviewed as document properties; they do not establish intent or AI use.",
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
        <h2>Know what the result can support.</h2>
        <p>
          Reports identify available methods, optional services, and compared
          sources where those details are available. AI Ink’s in-repo benchmark
          is a small corpus-specific evaluation, not independent proof of
          performance across languages, writing genres, or new AI models.
        </p>
        <p>
          Similarity is not a plagiarism verdict. Citation checks are not
          fact-checking. Writing-pattern signals do not prove authorship. The
          results are intended to support careful human review.
        </p>
        <div className="product-link-row">
          <a href="/ink/benchmarks">Explore evaluation notes →</a>
          <a href="/ink/how-it-works">Read full methodology &amp; limits →</a>
        </div>
      </section>

      <section>
        <h2>Questions about AI Ink</h2>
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
        <h2>Review the sources behind a result.</h2>
        <p>
          When you add sources or enable discovery, the report lists the
          comparison scope and available provenance. Check the original source
          before drawing a conclusion.
        </p>
        <a href="/ink">Scan Studio</a> · <a href="/ink/batch">Batch Queue</a> ·{" "}
        <a href="/ink/benchmarks">Benchmarks</a> ·{" "}
        <a href="/pricing">Plans &amp; credits</a>
      </section>
    </ProductPage>
  );
}
