import type { CSSProperties, ReactNode } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { formatCents } from "../../../shared/money";
import { useAuth } from "../auth";
import { Mark } from "../components/Logo";

/**
 * "/": signed-in people go straight to their dashboard; everyone else gets the public homepage.
 * Every claim here must match something the app really does. No stats, prices, user counts or
 * testimonials: the only numbers are in the example race, which is labeled as an example.
 */
export function Home() {
  const { me, loading } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <p className="muted">Loading…</p>;
  if (me) return <Navigate to="/dashboard" replace />;
  return <Landing deleted={params.get("deleted") === "1"} />;
}

/** The example race: made-up people in a made-up group, drawn as the Podium mark's three bars. */
const EXAMPLE = [
  { username: "maya", cents: 31250, note: "Dog walking" },
  { username: "jordan", cents: 24800, note: "Reselling" },
  { username: "sam", cents: 17500, note: "Lawn & yard" },
] as const;

/** Podium order: 2nd on the left, 1st in the middle, 3rd on the right. */
const PODIUM = [
  { racer: EXAMPLE[1], place: 2 },
  { racer: EXAMPLE[0], place: 1 },
  { racer: EXAMPLE[2], place: 3 },
] as const;

const vars = (v: Record<string, string | number>) => v as CSSProperties;

function Prompt({ children }: { children: ReactNode }) {
  return (
    <p className="lp-prompt mono small" aria-hidden="true">
      <span className="glow">~/cachedout</span> {children}
    </p>
  );
}

function SignUp({ secondary = true }: { secondary?: boolean }) {
  return (
    <div className="row lp-ctas">
      <Link className="button" to="/register">
        Sign up
      </Link>
      {secondary && (
        <Link className="button secondary" to="/login">
          Log in
        </Link>
      )}
    </div>
  );
}

function Race() {
  const top = EXAMPLE[0].cents;
  return (
    <figure className="lp-race card" aria-labelledby="lp-race-label">
      <figcaption id="lp-race-label" className="lp-race-label mono small">
        <span className="lp-tag">Example group</span> made-up people, made-up numbers
      </figcaption>
      <div className="lp-podium" aria-hidden="true">
        {PODIUM.map(({ racer, place }, i) => (
          <div key={racer.username} className={`lp-lane place-${place}`} style={vars({ "--i": i, "--h": racer.cents / top })}>
            <span className="lp-track">
              {place === 1 && <span className="lp-coin" />}
              <span className="lp-name mono small">@{racer.username}</span>
              <span className="lp-bar" />
            </span>
            <span className="lp-place mono">{place}</span>
          </div>
        ))}
      </div>
      <table className="ranks lp-board">
        <caption className="mono small">Example group · this week</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Member</th>
            <th scope="col" className="num">Earned</th>
          </tr>
        </thead>
        <tbody>
          {EXAMPLE.map((r, i) => (
            <tr key={r.username} className={i === 0 ? "me" : ""}>
              <td className="mono">{i + 1}</td>
              <td>
                @{r.username} <span className="muted small">· {r.note}</span>
              </td>
              <td className="num">{formatCents(r.cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

const NAME = [
  { word: "Cashed out", line: "You turned spare time into money and took it home. That's the goal every week." },
  { word: "Burned out", line: "What grinding alone feels like. Racing friends keeps the hustle fun instead." },
  { word: "Cached", line: "Stored for later, like a browser cache. Every entry is saved, so your progress stacks up." },
];

const STEPS = [
  { title: "Start a challenge", line: "Create a group, pick the dates, and share the invite link with your friends." },
  { title: "Log what you made", line: "Add each payout as it lands: the amount, the kind of hustle, and a note if you like." },
  { title: "Climb the Sunday leaderboard", line: "Each week's ranks are published every Sunday morning. Then a new week starts." },
];

const FEATURES = [
  {
    title: "Leaderboards",
    line: "A live board during the week and an official one every Sunday. Groups can rank by earnings or by profit after expenses.",
  },
  { title: "How-I-made-it notes", line: "Add a note to any entry so friends can see how you earned it, and learn from theirs." },
  { title: "Chat and DMs", line: "Every challenge has a group chat. Friends can message each other directly. Report and block are built in." },
  {
    title: "Side hustle ideas",
    line: "Tell us what you're good at and get three ideas with the reasons why, plus the most profitable kinds of hustle across the app.",
  },
  { title: "Weekly goals", line: "Set a weekly earnings goal and watch the ring on your dashboard fill as you log." },
  {
    title: "Privacy controls",
    line: "Your profile starts private. You choose what shows, from nothing but your @username to everything. Delete your account any time.",
  },
];

function Landing({ deleted }: { deleted: boolean }) {
  return (
    <div className="landing">
      {deleted && (
        <p role="status" className="card">
          Your account has been deleted.
        </p>
      )}

      <section className="lp-hero" aria-labelledby="lp-title">
        <div className="lp-hero-copy">
          <Prompt>--start</Prompt>
          <h1 id="lp-title">Out-earn your friends, one hustle at a time.</h1>
          <p className="lp-lede">
            Start a side hustle challenge with your friends, log what you make, and see who's on top when the leaderboard
            publishes every Sunday.
          </p>
          <SignUp />
        </div>
        <Race />
      </section>

      <section className="lp-section" aria-labelledby="lp-name">
        <Prompt>--whats-in-a-name</Prompt>
        <h2 id="lp-name">The name</h2>
        <dl className="lp-grid lp-meaning">
          {NAME.map((n) => (
            <div key={n.word} className="card">
              <dt className="mono">{n.word}</dt>
              <dd>{n.line}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="lp-section" aria-labelledby="lp-how">
        <Prompt>--how-it-works</Prompt>
        <h2 id="lp-how">How it works</h2>
        <ol className="lp-grid lp-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="card">
              <span className="lp-num mono">{String(i + 1).padStart(2, "0")}</span>
              <h3>{s.title}</h3>
              <p>{s.line}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-section" aria-labelledby="lp-features">
        <Prompt>--features</Prompt>
        <h2 id="lp-features">What you get</h2>
        <ul className="lp-grid lp-features">
          {FEATURES.map((f) => (
            <li key={f.title} className="card">
              <h3>{f.title}</h3>
              <p>{f.line}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="lp-section lp-why" aria-labelledby="lp-why">
        <Prompt>--why</Prompt>
        <h2 id="lp-why">Saving money alone is boring. Racing your friends isn't.</h2>
        <p className="lp-lede">
          A little competition makes it easier to keep going. Your friends see the board too, so every payout counts for
          something, and their notes give you ideas for the next one.
        </p>
      </section>

      <section className="lp-section lp-close card tint" aria-labelledby="lp-close">
        <Mark size={40} />
        <h2 id="lp-close">Somebody's winning this week. Might as well be you.</h2>
        <SignUp secondary={false} />
      </section>
    </div>
  );
}
