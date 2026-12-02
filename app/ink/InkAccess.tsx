"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Check, ShieldCheck } from "lucide-react";
import { checkInkAccess } from "./client";
import { InkPaperArt } from "./InkUI";
import { useAccount } from "@/components/WorkspaceProvider";

const InkSearchContext = createContext(false);
export const useInkSearch = () => useContext(InkSearchContext);

function isPublicInkRoute(pathname: string): boolean {
  return (
    pathname === "/ink/how-it-works" ||
    pathname === "/ink/terms" ||
    pathname === "/ink/benchmarks" ||
    pathname === "/ink/verify" ||
    pathname.startsWith("/ink/verify/")
  );
}

export default function InkAccess({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/ink";
  const publicRoute = isPublicInkRoute(pathname);
  const { user } = useAccount();
  const isWriter = user?.workspace === "writer";

  const [state, setState] = useState<
    "loading" | "ready" | "login" | "plan" | "error"
  >("loading");
  const [message, setMessage] = useState("");
  const [searchConfigured, setSearchConfigured] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const data = await checkInkAccess();
      setState(data.entitled ? "ready" : "plan");
      setSearchConfigured(data.searchConfigured === true);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not check access.",
      );
      setState(
        (error as { status?: number }).status === 401 ? "login" : "error",
      );
    }
  }, []);

  useEffect(() => {
    if (publicRoute) return;
    void load();
  }, [publicRoute, load]);

  if (publicRoute) return <>{children}</>;

  if (state === "ready") {
    return (
      <InkSearchContext.Provider value={searchConfigured}>
        {children}
      </InkSearchContext.Provider>
    );
  }

  return (
    <section className="ink-page" aria-label="AI Ink access">
      <div className="ink-access-layout" aria-live="polite" data-ink-reveal>
        <div>
          <p className="ink-kicker">
            <ShieldCheck size={14} aria-hidden="true" /> CROSS-WORKSPACE DOCUMENT
            STUDIO
          </p>
          <h1>
            {state === "loading"
              ? "Opening your desk…"
              : state === "login"
                ? "Your next draft starts here."
                : state === "plan"
                  ? "Unlock AI Ink for your workspace."
                  : "Let’s reconnect your desk."}
          </h1>
          <p>
            {state === "loading"
              ? "Checking your workspace access and scan entitlement."
              : state === "plan"
                ? "AI Ink works across both student and writer workspaces. Unlock checks with wallet credits, a purchased pack, or an active subscription."
                : state === "login"
                  ? "Upload a document, inspect AI writing-pattern signals and source evidence, and export a private forensic dossier."
                  : message}
          </p>

          <div className="ink-chip-row" style={{ marginTop: 20 }}>
            {state === "login" && (
              <Link
                className="ink-btn"
                href={`/login?next=${encodeURIComponent(pathname)}`}
              >
                Sign in <ArrowRight size={16} />
              </Link>
            )}
            {state === "plan" && (
              <>
                <Link className="ink-btn" href="/pricing">
                  {isWriter ? "View plans & credits" : "View student plans"}
                </Link>
                <Link className="ink-btn ink-btn--ghost" href="/dashboard">
                  Open dashboard
                </Link>
              </>
            )}
            {state === "error" && (
              <button
                type="button"
                className="ink-btn"
                onClick={() => void load()}
              >
                Retry access check
              </button>
            )}
          </div>

          <div className="ink-access-features">
            <span>
              <Check size={13} aria-hidden="true" /> Writing-pattern review &amp;
              stylometry
            </span>
            <span>
              <Check size={13} aria-hidden="true" /> PDF, DOCX &amp; TXT
            </span>
            <span>
              <Check size={13} aria-hidden="true" /> Batch queue &amp; PDF
              dossiers
            </span>
          </div>

          {state === "plan" && (
            <p className="ink-small-print">
              Available with wallet credits, a one-time pack, or an active
              subscription across student and writer accounts.{" "}
              <Link href="/ink/benchmarks">View public benchmarks</Link>
            </p>
          )}

          <p className="ink-note" style={{ marginTop: 20 }}>
            <Link href={isWriter ? "/writer/welcome" : "/dashboard"}>
              {isWriter
                ? "Back to writer workspace"
                : "Back to student workspace"}
            </Link>
            {isWriter && (
              <>
                {" · "}
                <Link href="/dashboard">Student dashboard</Link>
              </>
            )}
          </p>
        </div>

        <div className="ink-access-art">
          <InkPaperArt scanning={state === "loading"} />
        </div>
      </div>
    </section>
  );
}
