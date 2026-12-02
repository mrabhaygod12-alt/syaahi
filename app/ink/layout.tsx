import type { Metadata } from "next";
import { Newsreader } from "next/font/google";
import "./ink.css";
import InkAccess from "./InkAccess";
import CompanyCopyright from "@/components/CompanyCopyright";
import { InkMotion, InkNavigation } from "./InkUI";

/**
 * AI Ink shares Syaahii's Instrument Sans UI typography with Newsreader for
 * manuscript passages so forensic inspection feels calm, legible, and distinct.
 */

const newsreader = Newsreader({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-newsreader",
});

export const metadata: Metadata = {
  title: "AI Ink — writing & research integrity",
  description:
    "Inspect AI authorship signals, source overlap, paraphrases, references, and adversarial text integrity in one private dossier.",
  robots: { index: false, follow: false },
};

export default function InkLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`ink-shell ${newsreader.variable}`}>
      <InkNavigation />
      <InkMotion>
        <InkAccess>{children}</InkAccess>
        <footer className="ink-footer">
          <CompanyCopyright />
          <span>Private documents. Calibrated forensic evidence.</span>
        </footer>
      </InkMotion>
    </div>
  );
}
