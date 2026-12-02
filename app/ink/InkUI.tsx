"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  CircleHelp,
  FileSearch,
  FolderOpen,
  Layers,
  Library,
  Menu,
  ScanLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { useAccount } from "@/components/WorkspaceProvider";

const NAV_LINKS = [
  { href: "/ink", label: "Scan Studio", icon: FileSearch },
  { href: "/ink/batch", label: "Batch Queue", icon: Layers },
  { href: "/ink/reports", label: "Reports & Compare", icon: FolderOpen },
  { href: "/ink/sources", label: "Private Sources", icon: Library },
  { href: "/ink/benchmarks", label: "Accuracy & Benchmarks", icon: BarChart3 },
  { href: "/ink/how-it-works", label: "Methodology", icon: CircleHelp },
  { href: "/ink/terms", label: "AI Ink terms", icon: ShieldCheck },
] as const;

function isNavLinkActive(pathname: string, href: string): boolean {
  if (href === "/ink") return pathname === "/ink";
  if (href === "/ink/reports") {
    return (
      pathname === "/ink/reports" || pathname.startsWith("/ink/report/")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function routeSectionTitle(pathname: string): string {
  const matched = NAV_LINKS.find((item) => isNavLinkActive(pathname, item.href));
  if (matched) return matched.label;
  if (pathname.startsWith("/ink/verify/")) return "Report Verification";
  return "Scan Studio";
}

export function InkNavigation() {
  const pathname = usePathname() || "/ink";
  const { user } = useAccount();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navId = useId();
  const isWriter = user?.workspace === "writer";
  const workspaceHref = isWriter ? "/writer/welcome" : "/dashboard";
  const workspaceLabel = isWriter ? "Writer workspace" : "Student workspace";
  const sectionTitle = routeSectionTitle(pathname);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  return (
    <>
      <aside className="ink-sidebar">
        <div className="ink-sidebar-bar">
          <Link href="/ink" className="ink-mark">
            <span className="ink-brand-icon" aria-hidden="true">
              <ScanLine size={21} />
            </span>
            <span>
              <b>
                AI Ink<span className="ink-brand-dot">.</span>
              </b>
              <small>BY SYAAHII</small>
            </span>
          </Link>
          <button
            type="button"
            className="ink-mobile-toggle"
            aria-expanded={mobileOpen}
            aria-controls={navId}
            aria-label={
              mobileOpen
                ? "Close AI Ink navigation menu"
                : "Open AI Ink navigation menu"
            }
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            <span className="ink-mobile-current">{sectionTitle}</span>
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>

        {mobileOpen && (
          <div
            className="ink-mobile-backdrop"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
        )}

        <div
          id={navId}
          className={`ink-nav-drawer${mobileOpen ? " is-open" : ""}`}
        >
          <p className="ink-nav-caption">WRITING &amp; RESEARCH FORENSICS</p>
          <nav aria-label="AI Ink">
            {NAV_LINKS.map(({ href, label, icon: Icon }) => {
              const active = isNavLinkActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="ink-side-bottom">
            <div className="ink-private-note">
              <ShieldCheck size={20} aria-hidden="true" />
              <div>
                <strong>Private by design</strong>
                <small>Reports belong to your account.</small>
              </div>
            </div>
            <Link
              href={workspaceHref}
              className="ink-workspace-link"
              onClick={() => setMobileOpen(false)}
            >
              <ArrowLeft size={16} aria-hidden="true" /> {workspaceLabel}
            </Link>
          </div>
        </div>
      </aside>

      <header className="ink-topbar">
        <span className="ink-topbar-crumbs">
          <Link href={workspaceHref}>{workspaceLabel}</Link>
          <span className="ink-breadcrumb-slash" aria-hidden="true">
            /
          </span>
          <Link href="/ink">AI Ink</Link>
          <span className="ink-breadcrumb-slash" aria-hidden="true">
            /
          </span>
          <strong>{sectionTitle}</strong>
        </span>
        <span className="ink-top-status">
          <span aria-hidden="true" /> Forensic studio · Cross-workspace
        </span>
      </header>
    </>
  );
}

/** Small native intersection observer; no scroll hijacking or animation bundle. */
export function InkMotion({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    if (
      !root.current ||
      !window.IntersectionObserver ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const observed = new WeakSet<Element>();
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("ink-in-view");
            observer.unobserve(entry.target);
          }
        }),
      { threshold: 0.06 },
    );
    const observe = () =>
      root.current?.querySelectorAll("[data-ink-reveal]").forEach((el) => {
        if (!observed.has(el)) {
          observed.add(el);
          observer.observe(el);
        }
      });
    observe();
    const changes = new MutationObserver(observe);
    changes.observe(root.current, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      changes.disconnect();
    };
  }, [pathname]);
  return (
    <div ref={root} className="ink-content">
      {children}
    </div>
  );
}

export function InkDialog({
  open,
  onClose,
  title,
  children,
  wide = false,
  dismissible = true,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  dismissible?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`ink-dialog${wide ? " ink-dialog--wide" : ""}${className ? ` ${className}` : ""}`}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ink-dialog-head">
        <h2 id={id}>{title}</h2>
        {dismissible && (
          <button
            type="button"
            className="ink-icon-btn"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        )}
      </div>
      <div className="ink-dialog-body">{children}</div>
    </dialog>
  );
}

export function InkPaperArt({ scanning = false }: { scanning?: boolean }) {
  return (
    <div
      className={`ink-paper-art${scanning ? " is-scanning" : ""}`}
      aria-hidden="true"
    >
      <div className="ink-art-page ink-art-page-back" />
      <div className="ink-art-page">
        <span className="ink-art-label">FORENSIC DOSSIER</span>
        <span className="ink-art-title" />
        <span className="ink-art-title short" />
        <div className="ink-art-lines">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className={i === 2 || i === 5 ? "marked" : ""} />
          ))}
        </div>
        <span className="ink-art-check">
          <ShieldCheck size={20} />
        </span>
        {scanning && <span className="ink-scan-beam" />}
      </div>
      <span className="ink-art-orbit ink-art-orbit-one" />
      <span className="ink-art-orbit ink-art-orbit-two" />
    </div>
  );
}
