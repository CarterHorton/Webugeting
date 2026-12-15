import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

export interface PanelSection {
  /** Goes in the URL (`?section=<id>`), so keep it short and stable. */
  id: string;
  label: string;
  /** Rendered only while the section is selected, so hidden sections load nothing. */
  content: ReactNode;
}

const COLLAPSED_KEY = "wb-panel-collapsed";

function savedCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Two letters for the collapsed strip: "Log spending" -> "LS", "Overview" -> "Ov", "Requests (2)" -> "Re". */
export function monogram(label: string): string {
  const words = label.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w && !/^\d+$/.test(w));
  if (words.length === 0) return "?";
  if (words.length === 1) return (words[0] as string).slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  return ((words[0] as string)[0]! + (words[1] as string)[0]!).toUpperCase();
}

/**
 * A page split into sections with a side panel to pick one; only the chosen section renders.
 * The choice is in the URL (Back, refresh and bookmarks keep it). On wide screens the panel can
 * collapse to a strip of monograms (remembered on this device); on phones it is a drawer.
 */
export function SectionPanel({
  label,
  sections,
  defaultId,
  param = "section",
}: {
  /** Names the panel for screen readers, e.g. "Spending sections". */
  label: string;
  sections: PanelSection[];
  defaultId?: string;
  param?: string;
}) {
  const [params] = useSearchParams();
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const requested = params.get(param);
  const active = sections.find((s) => s.id === requested) ?? sections.find((s) => s.id === defaultId) ?? sections[0];

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // Storage can be off; the panel still toggles for this visit.
    }
  }

  const linkTo = (id: string) => {
    const next = new URLSearchParams(params);
    next.set(param, id);
    return { search: `?${next.toString()}` };
  };

  if (!active) return null;
  return (
    <div className={`panel-layout${collapsed ? " collapsed" : ""}`}>
      <button type="button" className="secondary panel-drawer-button" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
        <span aria-hidden="true">☰</span> {active.label}
      </button>
      <aside className={`section-panel${drawerOpen ? " open" : ""}`} aria-label={label}>
        <button type="button" className="link panel-collapse" aria-expanded={!collapsed} onClick={toggleCollapsed} title={collapsed ? "Expand panel" : "Collapse panel"}>
          <span aria-hidden="true">{collapsed ? "»" : "«"}</span>
          <span className="panel-label">Collapse</span>
          {collapsed && <span className="sr-only">Expand panel</span>}
        </button>
        <button type="button" className="link panel-close" onClick={() => setDrawerOpen(false)}>
          Close
        </button>
        <nav>
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <Link
                  to={linkTo(s.id)}
                  aria-label={s.label}
                  aria-current={s.id === active.id ? "page" : undefined}
                  title={collapsed ? s.label : undefined}
                  onClick={() => setDrawerOpen(false)}
                >
                  <span className="panel-mono" aria-hidden="true">{monogram(s.label)}</span>
                  <span className="panel-label">{s.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      {drawerOpen && <div className="panel-scrim" aria-hidden="true" onClick={() => setDrawerOpen(false)} />}
      <div className="panel-content">{active.content}</div>
    </div>
  );
}
