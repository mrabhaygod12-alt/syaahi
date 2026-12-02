"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

interface Item {
  label: string;
  hint: string;
  keywords?: string;
  run: () => void;
}

const ROOMS = [
  { id: "learn", label: "Learn" },
  { id: "notes", label: "Notes" },
  { id: "quiz", label: "Quiz" },
  { id: "flashcards", label: "Flashcards" },
  { id: "podcast", label: "Podcast" },
  { id: "source", label: "Source" },
];

const DESTINATIONS = [
  {
    label: "Go to Dashboard",
    hint: "workspace",
    href: "/dashboard",
    keywords: "home student study",
  },
  {
    label: "AI Ink",
    hint: "integrity",
    href: "/ink",
    keywords: "ai ink plagiarism detector originality scan",
  },
  {
    label: "Batch Scan",
    hint: "ai ink",
    href: "/ink/batch",
    keywords: "ai ink batch upload queue multiple documents",
  },
  {
    label: "AI Ink Reports",
    hint: "ai ink",
    href: "/ink/reports",
    keywords: "ai ink history saved reports",
  },
  {
    label: "Benchmarks",
    hint: "ai ink",
    href: "/ink/benchmarks",
    keywords: "ai ink benchmarks evaluation calibration accuracy",
  },
  {
    label: "Assignment Studio",
    hint: "studio",
    href: "/assignment",
    keywords: "assignment essay paper handwritten research",
  },
  {
    label: "Presentations",
    hint: "studio",
    href: "/presentations",
    keywords: "presentations slides deck pptx",
  },
  {
    label: "Writer Studio",
    hint: "studio",
    href: "/writer",
    keywords: "writer studio stories articles publish",
  },
];

// Cmd/Ctrl+K: jump to studios, AI Ink, rooms, lessons, dashboard. Power-user speed.
export default function CmdK() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [lessons, setLessons] = useState<Array<{ id: string; title: string }>>(
    [],
  );
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((j) => {
        setLessons(
          ((j.jobs ?? []) as any[])
            .slice(0, 10)
            .map((x) => ({
              id: x.id,
              title: x.title ?? x.topics?.[0] ?? "Lesson",
            })),
        );
      })
      .catch(() => {});
    setQ("");
    setActive(0);
  }, [open]);

  const [curId, setCurId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (open) {
      const m = window.location.pathname.match(/\/lesson\/([^/]+)/);
      setCurId(m?.[1]);
    }
  }, [open]);

  const items: Item[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all: Item[] = [
      ...DESTINATIONS.map((d) => ({
        label: d.label,
        hint: d.hint,
        keywords: d.keywords,
        run: () => router.push(d.href),
      })),
      ...(curId
        ? ROOMS.map((r) => ({
            label: `Room: ${r.label}`,
            hint: "this lesson",
            run: () => router.push(`/lesson/${curId}/${r.id}`),
          }))
        : []),
      ...lessons.map((l) => ({
        label: l.title.slice(0, 60),
        hint: "lesson",
        run: () => router.push(`/lesson/${l.id}/learn`),
      })),
    ];
    const f = needle
      ? all.filter((x) =>
          `${x.label} ${x.hint} ${x.keywords || ""}`
            .toLowerCase()
            .includes(needle),
        )
      : all;
    return f.slice(0, 14);
  }, [q, lessons, curId, router]);

  useEffect(() => setActive(0), [q]);

  if (!open) return null;
  return (
    <div className="cmdk-backdrop" onClick={() => setOpen(false)}>
      <div
        className="cmdk"
        role="dialog"
        aria-label="Quick navigation"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Jump to AI Ink, studio, room, lesson… (Esc to close)"
          aria-label="Search destinations"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.max(0, Math.min(items.length - 1, a + 1)));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            }
            if (e.key === "Enter" && items[active]) {
              setOpen(false);
              items[active].run();
            }
          }}
        />
        {items.map((it, k) => (
          <button
            key={k}
            className={`cmdk-item${k === active ? " active" : ""}`}
            onClick={() => {
              setOpen(false);
              it.run();
            }}
          >
            <span style={{ flex: 1 }}>{it.label}</span>
            <span className="small">{it.hint}</span>
          </button>
        ))}
        {!items.length && (
          <p className="small" style={{ padding: "8px 12px" }}>
            No matches.
          </p>
        )}
      </div>
    </div>
  );
}
