import Link from "next/link";
import { pageMeta } from "@/lib/seo";
import {
  INK_TERMS_SECTIONS,
  INK_TERMS_UPDATED_AT,
  INK_TERMS_VERSION,
} from "@/lib/ink/terms-content";

export const metadata = pageMeta({
  title: "AI Ink Terms of Use",
  description:
    "The full terms for AI Ink writing-pattern analysis, source comparisons, reports, optional providers, credits, privacy, and user responsibilities.",
  path: "/ink/terms",
});

export default function InkTermsPage() {
  return (
    <main className="ink-page ink-page--wide ink-terms-page">
      <p className="ink-kicker">AI INK · TRUST &amp; TRANSPARENCY</p>
      <h1>AI Ink terms of use</h1>
      <p className="ink-terms-page-lede">
        These terms explain what AI Ink checks, what a result can and cannot
        establish, how optional providers receive text, and what users need to
        review before scanning.
      </p>
      <p className="ink-terms-version">
        Version {INK_TERMS_VERSION} · Updated {INK_TERMS_UPDATED_AT}
      </p>
      <div className="ink-terms-page-body">
        {INK_TERMS_SECTIONS.map((section, index) => (
          <section key={section.title} id={`ink-terms-${index + 1}`}>
            <h2>
              {index + 1}. {section.title}
            </h2>
            {section.paragraphs.map((paragraph, paragraphIndex) => (
              <p key={`${section.title}-${paragraphIndex}`}>{paragraph}</p>
            ))}
          </section>
        ))}
      </div>
      <p className="ink-terms-page-back">
        <Link href="/ink">Return to AI Ink</Link>
      </p>
    </main>
  );
}
