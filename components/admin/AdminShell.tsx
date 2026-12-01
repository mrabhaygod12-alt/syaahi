"use client";
import { startTransition, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { requestJson, ServiceRequestError } from "@/lib/http-client";
import { useAccount } from "@/components/WorkspaceProvider";
import {
  Menu,
  Search,
  LayoutDashboard,
  Users,
  PenLine,
  CreditCard,
  LifeBuoy,
  ChartNoAxesCombined,
  ShieldCheck,
  MessageSquare,
  GraduationCap,
} from "lucide-react";
import "./admin.css";
export default function AdminShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false),
    [filter, setFilter] = useState(""),
    [inspectQuery, setInspectQuery] = useState("");
  const [compact, setCompact] = useState(false);
  const path = usePathname(),
    router = useRouter(),
    account = useAccount(),
    [access, setAccess] = useState<any>(null),
    [accountRevision, setAccountRevision] = useState(0),
    [error, setError] = useState("");
  const menuButton = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    const refreshAccess = () => setAccountRevision((revision) => revision + 1);
    window.addEventListener("syaahi:account-updated", refreshAccess);
    return () =>
      window.removeEventListener("syaahi:account-updated", refreshAccess);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1100px)");
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!navOpen || !compact) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const firstLink = navigation.current?.querySelector<HTMLElement>(
      "a[href], input, button",
    );
    firstLink?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setNavOpen(false);
        menuButton.current?.focus();
      }
      if (event.key !== "Tab" || !navigation.current) return;
      const focusable = Array.from(
        navigation.current.querySelectorAll<HTMLElement>(
          "a[href], input:not([disabled]), button:not([disabled])",
        ),
      ).filter((item) => item.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [navOpen, compact]);
  useEffect(() => {
    const controller = new AbortController();
    setAccess(null);
    setError("");
    if (account.loading) return;
    if (!account.user || account.error) {
      setError(account.error || "Please sign in to continue.");
      return;
    }
    const owner = account.user.id;
    requestJson("/api/admin/access", { signal: controller.signal })
      .then(({ response, data }) => {
        if (controller.signal.aborted) return;
        if (!response.ok || !data.eligible)
          throw new ServiceRequestError(
            data.error || "Administrator access unavailable.",
            response.status,
            data.requestId,
          );
        if (data.owner !== owner)
          throw new Error(
            "Your administrator account could not be verified. Sign in again.",
          );
        startTransition(() => setAccess(data));
        if (data.requiresMfa && path !== "/admin/security")
          location.replace("/admin/security");
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          startTransition(() => setError(e.message));
      });
    return () => controller.abort();
  }, [path, account.loading, account.user?.id, account.error, accountRevision]);
  if (account.loading || (access && access.owner !== account.user?.id))
    return (
      <main className="wrap feature-section" aria-busy="true">
        <p role="status">Checking administrator access…</p>
      </main>
    );
  if (error)
    return (
      <main className="wrap feature-section">
        <h1>Administrator access</h1>
        <p role="alert">{error}</p>
        <a href="/login?next=/admin">Sign in again</a>
      </main>
    );
  if (!access)
    return (
      <main className="wrap feature-section" aria-busy="true">
        <p role="status">Checking administrator access…</p>
      </main>
    );
  const links = [
    ["Overview", "/admin", true],
    ["Users", "/admin/users", access.scopes.users],
    ["Editorial", "/admin/publications", access.scopes.editorial],
    ["Payments", "/admin/payments", access.scopes.payments],
    ["Support", "/admin/support", access.scopes.support],
    ["Growth", "/admin/growth", access.scopes.editorial],
    ["Reviews", "/admin/reviews", access.scopes.editorial],
    ["Security", "/admin/security", access.scopes.security],
    ["Campus", "/admin/campus", access.scopes.editorial],
  ];
  const icons = [
    LayoutDashboard,
    Users,
    PenLine,
    CreditCard,
    LifeBuoy,
    ChartNoAxesCombined,
    MessageSquare,
    ShieldCheck,
    GraduationCap,
  ];
  return (
    <div
      className={`admin-space ${navOpen ? "admin-nav-open" : ""}`}
      key={access.owner}
    >
      <header className="admin-topbar">
        <a href="/admin" className="admin-brand">
          Syaahii<span>Control room</span>
        </a>
        <button
          ref={menuButton}
          type="button"
          aria-label={
            navOpen
              ? "Close administration navigation"
              : "Open administration navigation"
          }
          aria-expanded={navOpen}
          aria-controls="admin-navigation"
          onClick={() => setNavOpen(!navOpen)}
        >
          <Menu size={22} />
        </button>
        <label className="admin-search">
          <Search size={18} aria-hidden="true" />
          <input
            aria-label="Find administration page"
            placeholder="Find a control…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <a className="admin-account" href="/admin/security">
          <ShieldCheck size={18} aria-hidden="true" />
          <span>
            {account.user?.name}
            <small>Protected administration</small>
          </span>
        </a>
      </header>
      {navOpen && (
        <button
          className="admin-nav-backdrop"
          aria-label="Close navigation"
          onClick={() => {
            setNavOpen(false);
            menuButton.current?.focus();
          }}
        />
      )}
      <nav
        ref={navigation}
        id="admin-navigation"
        className="admin-nav"
        aria-label="Administration"
        aria-hidden={compact && !navOpen}
        inert={compact && !navOpen}
      >
        <p className="admin-nav-label">PLATFORM</p>
        {access.scopes.users && (
          <form
            className="admin-nav-inspect"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              const query = inspectQuery.trim();
              if (!query) return;
              setNavOpen(false);
              router.push(`/admin/users?q=${encodeURIComponent(query)}`);
            }}
          >
            <label htmlFor="admin-inspect-query">Inspect an account</label>
            <input
              id="admin-inspect-query"
              type="search"
              maxLength={120}
              autoComplete="off"
              placeholder="Email, name, or user ID"
              value={inspectQuery}
              onChange={(event) => setInspectQuery(event.target.value)}
            />
            <button className="btn dark" disabled={!inspectQuery.trim()}>
              Find account
            </button>
            <small>
              Account changes require a reason and create an audit entry.
            </small>
          </form>
        )}
        <div>
          {links
            .map(([name, href, enabled], index) => ({
              name: String(name),
              href: String(href),
              enabled,
              Icon: icons[index],
            }))
            .filter(
              (l) =>
                l.enabled &&
                l.name.toLowerCase().includes(filter.toLowerCase()),
            )
            .map(({ name, href, Icon }) => (
              <a
                key={href}
                href={href}
                aria-current={path === href ? "page" : undefined}
                onClick={() => setNavOpen(false)}
              >
                <Icon size={19} aria-hidden="true" />
                {name}
              </a>
            ))}
        </div>
        <label className="admin-search admin-search-mobile">
          <Search size={18} aria-hidden="true" />
          <input
            aria-label="Find administration page"
            placeholder="Find a control…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="admin-nav-bottom">
          <p>Every change has an owner.</p>
          <a href="/dashboard">Return to workspace</a>
        </div>
      </nav>
      <div className="admin-workbench">
        <div className="admin-breadcrumb">
          <span>Administration</span>
          <span>/</span>
          <b>{links.find((l) => l[1] === path)?.[0] || "Control room"}</b>
        </div>
        {!access.requiresMfa || path === "/admin/security" ? (
          children
        ) : (
          <p role="status">Verify your authenticator to continue.</p>
        )}
      </div>
    </div>
  );
}
