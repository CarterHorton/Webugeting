import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Me } from "../../../shared/types";
import { useSocial } from "../lib/social";
import { useLogSheet } from "./LogSheet";
import { Wordmark } from "./Logo";

/** Which tab a path belongs to, so pages under a tab (a challenge, Friends, Settings) light it up. */
export function tabFor(pathname: string, username: string): "home" | "challenges" | "budget" | "me" | null {
  if (pathname === "/dashboard" || pathname === "/welcome") return "home";
  if (pathname === "/challenges" || pathname.startsWith("/groups/")) return "challenges";
  if (pathname === "/spending") return "budget";
  if (["/me", "/friends", "/settings", "/admin", `/u/${username}`].includes(pathname) || pathname.startsWith("/messages")) return "me";
  return null;
}

const ICONS = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  challenges: <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />,
  budget: (
    <>
      <path d="M12 3v9h9A9 9 0 1 1 12 3z" />
      <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
    </>
  ),
  me: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
};

function Tab({ to, tab, active, label, badge }: { to: string; tab: keyof typeof ICONS; active: boolean; label: string; badge?: ReactNode }) {
  return (
    <li>
      <Link to={to} className={active ? "tab active" : "tab"} aria-current={active ? "page" : undefined}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[tab]}</svg>
        <span className="tab-label">{label}</span>
        {badge}
      </Link>
    </li>
  );
}

/**
 * The signed-in app's navigation (CachedOut flow redesign, Model A): Home, Challenges, ＋ Log,
 * Budget and Me. A bottom tab bar with a raised Log button on phones; a sidebar on wide screens.
 * Everything else (Friends, Messages, Settings, Admin, Sign out) lives under Me.
 */
export function AppNav({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const { open } = useLogSheet();
  const { social } = useSocial();
  const current = tabFor(pathname, me.username);
  const waiting = (social?.incoming?.length ?? 0) + (social?.groupInvites?.length ?? 0);

  return (
    <aside className="app-nav">
      <Link to="/dashboard" className="brand app-nav-brand" aria-label="CachedOut home">
        <Wordmark />
      </Link>
      <nav aria-label="Main">
        <ul>
          <Tab to="/dashboard" tab="home" active={current === "home"} label="Home" />
          <Tab to="/challenges" tab="challenges" active={current === "challenges"} label="Challenges" />
          <li className="nav-log-item">
            <button type="button" className="nav-log" onClick={() => open()} aria-keyshortcuts="N">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span className="nav-log-label">Log</span>
              <kbd className="nav-log-key" aria-hidden="true">N</kbd>
            </button>
          </li>
          <Tab to="/spending" tab="budget" active={current === "budget"} label="Budget" />
          <Tab
            to="/me"
            tab="me"
            active={current === "me"}
            label="Me"
            badge={waiting > 0 ? <span className="tab-badge" aria-label={`${waiting} waiting`}>{waiting}</span> : undefined}
          />
        </ul>
      </nav>
      <Link to="/me" className="app-nav-foot">
        <span className="avatar" aria-hidden="true">{me.username.slice(0, 2).toUpperCase()}</span>
        <span className="app-nav-user">@{me.username}</span>
      </Link>
    </aside>
  );
}
