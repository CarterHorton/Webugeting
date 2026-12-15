import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CHALLENGE_TYPE_LABEL } from "../../../shared/challenge";
import type { GroupStatus, GroupSummary } from "../../../shared/types";
import { api, errorText } from "../api";
import { useAuth } from "../auth";
import { InvitesCard } from "../components/InvitesCard";
import { useLogSheet } from "../components/LogSheet";
import { loadLiveBoards } from "../lib/live-boards";
import type { LiveBoard } from "../lib/standings";
import { useSocial } from "../lib/social";

const SECTIONS: { status: GroupStatus; title: string }[] = [
  { status: "active", title: "Live" },
  { status: "upcoming", title: "Starting soon" },
  { status: "archived", title: "Ended" },
];

/** The Challenges tab: every challenge you're in, live ones first with your place on each. */
export function Challenges() {
  const { me } = useAuth();
  const { version } = useLogSheet();
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const [boards, setBoards] = useState<LiveBoard[]>([]);
  const [error, setError] = useState("");
  const { social, reload: reloadSocial } = useSocial();

  useEffect(() => {
    (async () => {
      const g = await api<GroupSummary[]>("/groups");
      setGroups(g);
      // Ranks are extra; the list works without them.
      setBoards(await loadLiveBoards(undefined, g).catch(() => []));
    })().catch((e) => setError(errorText(e)));
  }, [version]);

  return (
    <>
      <div className="row spread">
        <h1>Challenges</h1>
        <Link className="button small" to="/groups/new">New challenge</Link>
      </div>
      {error && <p className="error">{error}</p>}
      <InvitesCard social={social} onChange={reloadSocial} />
      {groups === null ? (
        !error && <p className="muted">Loading…</p>
      ) : groups.length === 0 ? (
        <section className="card">
          <p className="muted">You're not in any challenges yet. Start one and send your friends the invite link.</p>
        </section>
      ) : (
        SECTIONS.map(({ status, title }) => {
          const list = groups.filter((g) => g.status === status);
          if (list.length === 0) return null;
          return (
            <section key={status} className="card" aria-labelledby={`challenges-${status}`}>
              <h2 id={`challenges-${status}`}>{title}</h2>
              <ul className="challenge-list">
                {list.map((g) => {
                  const board = boards.find((b) => b.groupId === g.id);
                  const mine = board?.rows.find((r) => r.userId === me?.userId);
                  return (
                    <li key={g.id}>
                      <Link to={`/groups/${g.id}`} className="challenge-row">
                        <span className="challenge-name">{g.name}</span>
                        <span className="muted small">
                          {CHALLENGE_TYPE_LABEL[g.type]} · {g.memberCount} member{g.memberCount === 1 ? "" : "s"} · {g.startDate} → {g.endDate}
                        </span>
                        {mine && board && (
                          <span className="challenge-rank">
                            #{mine.rank} of {board.rows.length} <span className="muted small">{board.span}</span>
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </>
  );
}
