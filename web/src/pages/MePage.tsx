import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { useSocial } from "../lib/social";

function Item({ to, title, hint, badge }: { to: string; title: string; hint: string; badge?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="me-item">
        <span className="me-item-text">
          <span className="me-item-title">{title}</span>
          <span className="muted small">{hint}</span>
        </span>
        {badge}
        <span aria-hidden="true" className="me-item-arrow">→</span>
      </Link>
    </li>
  );
}

/** The Me tab: everything about you and your people that isn't Home, Challenges or Budget. */
export function MePage() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const { social } = useSocial();
  if (!me) return null;
  const requests = social?.incoming?.length ?? 0;

  return (
    <>
      <div className="me-head">
        <span className="avatar large" aria-hidden="true">{me.username.slice(0, 2).toUpperCase()}</span>
        <div>
          <h1>{me.displayName || `@${me.username}`}</h1>
          {me.displayName && <p className="muted">@{me.username}</p>}
        </div>
      </div>
      <ul className="me-list card">
        <Item to={`/u/${me.username}`} title="Your profile" hint="What others see on your public page" />
        <Item
          to="/friends"
          title="Friends"
          hint="Requests, friends and people you've blocked"
          badge={requests > 0 ? <span className="tab-badge" aria-label={`${requests} waiting`}>{requests}</span> : undefined}
        />
        <Item to="/messages" title="Messages" hint="Direct messages with friends" />
        <Item to="/settings" title="Settings" hint="Profile, privacy, look and sign-in" />
        {me.role !== "user" && <Item to="/admin" title="Admin" hint="Reports and moderation" />}
      </ul>
      <button type="button" className="secondary" onClick={() => void logout(() => navigate("/"))}>
        Sign out
      </button>
    </>
  );
}
