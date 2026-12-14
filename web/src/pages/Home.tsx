import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { formatCents } from "../../../shared/money";
import type { GlobalStats } from "../../../shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { CategoryBars } from "../components/CategoryBars";
import { Mark, Wordmark } from "../components/Logo";

/**
 * "/": signed-in people go straight to their dashboard; everyone else gets the public homepage.
 * Every claim here must match something the app really does. No stats, prices, user counts or
 * testimonials. The only numbers are the live app-wide top hustles (the same public data as the
 * dashboard card, shown only once the Worker publishes it) and the example board, labeled as an example.
 * Layout and motion follow the "Homepage" frames in the CachedOut component kit.
 */
export function Home() {
  const { me, loading } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <p className="muted">Loading…</p>;
  if (me) return <Navigate to="/dashboard" replace />;
  return <Landing deleted={params.get("deleted") === "1"} />;
}

/** The example board: made-up people in a made-up group. "you" marks the row drawn as the reader's. */
const EXAMPLE = [
  { username: "maya", initials: "MA", hustle: "tutoring", cents: 64000 },
  { username: "sam", initials: "SA", hustle: "freelance dev", cents: 41200, you: true },
  { username: "dev_jon", initials: "DJ", hustle: "freelance dev", cents: 38800 },
  { username: "rk_builds", initials: "RK", hustle: "reselling", cents: 20500 },
] as const;
const LEAD = EXAMPLE[0].cents - EXAMPLE[1].cents;

/** The flags the hero prompt types out, ending on the one that stays. */
const FLAGS = ["--start", "--track", "--earn", "--win", "--cashout"];
const LAST_FLAG = "--cashout";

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
    title: "Live leaderboards",
    line: "A live board all week and an official one every Sunday. Rank by earnings or by profit after expenses.",
    icon: "M3 21h18 M5 21v-8h4v8 M10 21V6h4v15 M15 21v-5h4v5",
  },
  {
    title: "Logs that teach",
    line: "Every entry can carry a how-I-made-it note, so the winner's week becomes everyone's playbook.",
    icon: "M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6",
  },
  {
    title: "Group chat and DMs",
    line: "Talk trash in the group and swap tips one on one. Block and report are built in.",
    icon: "M4 5h16v11H9l-5 4z M8 9h8 M8 12h5",
  },
  {
    title: "Hustle ideas for you",
    line: "Tell us what you're good at and how much time you have, and get side hustle ideas to start with.",
    icon: "M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z",
  },
  {
    title: "Weekly goals",
    line: "Set a weekly earnings goal if you want one, and watch the ring on your dashboard fill as you log.",
    icon: "M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2 0-2-1-4 0-7z",
  },
  {
    title: "Your privacy, your call",
    line: "Pick which groups see each entry, keep any note to yourself, and choose what your profile shows.",
    icon: "M6 11h12v10H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  },
];

const WHY = [
  { title: "A rival beats a budget app", line: `It's a lot harder to skip a week when @maya is ${formatCents(LEAD)} ahead of you.` },
  { title: "Steal the playbook", line: "Whoever's winning leaves notes on how they did it. Copy them, then beat them." },
  { title: "You set the rules", line: "Amounts and notes go only to the groups you pick, and DMs stay between the two of you." },
];

function stillMotion() {
  return (
    document.documentElement.dataset.motion === "reduce" ||
    (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}

/** `$ cachedout --flag`, with a line of the page under it. */
function Prompt({ flag }: { flag: string }) {
  return (
    <span className="lp-prompt mono" aria-hidden="true">
      <span className="faint">$ </span>
      <span className="glow">cachedout</span> {flag}
    </span>
  );
}

function Section({ id, flag, title, children, className = "" }: { id: string; flag: string; title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={`lp-section ${className}`} aria-labelledby={`${id}-title`}>
      <div className="lp-wrap">
        <header className="lp-head">
          <Prompt flag={flag} />
          <h2 id={`${id}-title`}>{title}</h2>
        </header>
        {children}
      </div>
    </section>
  );
}

/** Alternate scroll-in direction, left then right. */
const side = (i: number) => (i % 2 ? "lp-rv-r" : "lp-rv-l");

/** Types each flag and deletes it, then stops on the last. Still motion shows the last flag at once. */
function useTypedFlag() {
  const [flag, setFlag] = useState("");
  useEffect(() => {
    if (stillMotion()) {
      setFlag(LAST_FLAG);
      return;
    }
    let word = 0;
    let chars = 0;
    let deleting = false;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const w = FLAGS[word] ?? LAST_FLAG;
      if (!deleting) {
        chars++;
        setFlag(w.slice(0, chars));
        if (chars === w.length) {
          if (word === FLAGS.length - 1) return;
          deleting = true;
          timer = setTimeout(step, 1100);
          return;
        }
        timer = setTimeout(step, 75);
      } else {
        chars--;
        setFlag(w.slice(0, chars));
        if (chars === 0) {
          deleting = false;
          word++;
          timer = setTimeout(step, 300);
          return;
        }
        timer = setTimeout(step, 40);
      }
    };
    // On wide screens the prompt waits for the intro; phones skip the intro.
    const wide = typeof window.matchMedia === "function" && window.matchMedia("(min-width: 701px)").matches;
    timer = setTimeout(step, wide ? 3350 : 400);
    return () => clearTimeout(timer);
  }, []);
  return flag;
}

/** The intro behind the hero: three bars race in, climb to podium heights, the coin lands, then it all blurs back. */
function Stage() {
  return (
    <div className="lp-stage" aria-hidden="true">
      <div className="lp-podium">
        <div className="lp-racers">
          {[1, 2, 3].map((n) => (
            <div key={n} className={`lp-racer lp-r${n}`}>
              <div className="lp-streak" />
              <div className={`lp-bar lp-b${n}`} />
              {n === 2 && <div className="lp-coin" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The Podium mark, animated, for the top of the example board. */
function PodiumMark() {
  return (
    <svg className="lp-mark" width="113" height="92" viewBox="0 0 54 44" aria-hidden="true">
      <g transform="translate(7.4 0) skewX(-10)">
        <rect className="lp-mb lp-mb2" x="4" y="20" width="13" height="22" rx="1.6" fill="var(--logo-side)" />
        <rect className="lp-mb lp-mb1" x="19.5" y="12" width="13" height="30" rx="1.6" fill="var(--logo-accent)" />
        <rect className="lp-mb lp-mb3" x="35" y="28" width="13" height="14" rx="1.6" fill="var(--logo-side)" />
      </g>
      <g className="lp-mcoin">
        <circle cx="32.4" cy="5.4" r="4.9" fill="var(--logo-accent)" />
        <path d="M29.6 4.6A3 3 0 0 1 31.8 2.5" fill="none" stroke="#F4F6F7" strokeWidth="1.2" strokeLinecap="round" />
      </g>
      <g transform="translate(39.2 1.4)">
        <path className="lp-glint" d="M0 -3.2 L0.75 -0.75 L3.2 0 L0.75 0.75 L0 3.2 L-0.75 0.75 L-3.2 0 L-0.75 -0.75 Z" fill="var(--text-primary)" opacity="0" />
      </g>
    </svg>
  );
}

/** Plays the board's podium once it scrolls into view. Without IntersectionObserver it plays at once. */
function usePlayOnView(ref: RefObject<HTMLElement | null>) {
  const [play, setPlay] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setPlay(true);
      return;
    }
    const io = new IntersectionObserver(
      (seen) => {
        if (seen.some((e) => e.isIntersecting)) {
          setPlay(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return play;
}

function Board() {
  const ref = useRef<HTMLElement>(null);
  const play = usePlayOnView(ref);
  return (
    <figure ref={ref} className={play ? "lp-board play" : "lp-board"} aria-labelledby="lp-board-label">
      <figcaption className="lp-board-top mono">
        <span className="lp-dot" />
        <span className="lp-path">~/challenges/winter-grind</span>
        <span id="lp-board-label" className="lp-example">
          example group
        </span>
      </figcaption>
      <div className="lp-board-mark">
        <PodiumMark />
      </div>
      <ol className="lp-rows">
        {EXAMPLE.map((r, i) => (
          <li key={r.username} className={"you" in r ? "you" : undefined}>
            <span className="lp-rank mono">{i === 0 ? <span className="glow">♛ 1</span> : i + 1}</span>
            <span className="lp-avatar" aria-hidden="true">
              {r.initials}
            </span>
            <span className="lp-who">
              <span className="lp-user">
                @{r.username} {"you" in r && <span className="lp-you">(you)</span>}
              </span>
              <span className="lp-hustle mono">{r.hustle}</span>
            </span>
            <span className="lp-amt mono">{formatCents(r.cents)}</span>
          </li>
        ))}
      </ol>
      <div className="lp-board-foot mono">
        <span>week 2 of 6 · 8 members</span>
        <span>
          publishes <span className="glow">sun 09:00 utc</span>
        </span>
      </div>
    </figure>
  );
}

/**
 * The live app-wide top 5 hustles by profit over the last 30 days, refreshed by the daily cron.
 * The Worker publishes nothing until enough people have logged to keep everyone anonymous, and
 * until then this section (and the hero link to it) isn't shown at all.
 */
function useTopHustles() {
  const [stats, setStats] = useState<GlobalStats | null>(null);
  useEffect(() => {
    api<GlobalStats>("/global/top-categories").then(setStats, () => setStats(null));
  }, []);
  return stats && stats.top.length > 0 ? stats : null;
}

function TopHustles({ stats }: { stats: GlobalStats }) {
  return (
    <section id="top-hustles" className="lp-section lp-earners" aria-labelledby="top-hustles-title">
      <div className="lp-wrap lp-split">
        <div className="lp-rv-l lp-split-copy">
          <Prompt flag="--top-hustles" />
          <h2 id="top-hustles-title">Top-earning hustles this month</h2>
          <p className="lp-sub">
            The five side hustles making the most profit on CachedOut over the last {stats.windowDays} days. Updated every
            day.
          </p>
        </div>
        <div className="lp-rv-r lp-split-board">
          <div className="lp-card lp-top">
            <CategoryBars data={stats.top} />
            {stats.updatedAt && (
              <p className="lp-updated mono">updated {new Date(stats.updatedAt).toLocaleDateString()} · refreshes daily</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Landing({ deleted }: { deleted: boolean }) {
  const flag = useTypedFlag();
  const top = useTopHustles();
  const year = new Date().getFullYear();
  return (
    <div className="landing">
      {deleted && (
        <div className="lp-wrap">
          <p role="status" className="card lp-deleted">
            Your account has been deleted.
          </p>
        </div>
      )}

      <section id="top" className="lp-hero" aria-labelledby="lp-title">
        <Stage />
        <div className="lp-hero-copy">
          <span className="lp-hero-prompt mono" aria-hidden="true">
            <span className="lp-typed">
              <span className="faint">$ </span>
              <span className="glow">cachedout</span>
            </span>
            <span className="lp-flag">
              <span className="lp-flag-text"> {flag}</span>
              <span className="lp-caret" />
            </span>
          </span>
          <h1 id="lp-title" className="lp-in">
            Challenge your friends to a battle of <span className="glow">entrepreneurial spirit.</span>
          </h1>
          <p className="lp-lede lp-in">
            Log how much you can make in a leaderboard, fighting against your friends to see who can come out on top and cash
            out.
          </p>
          <div className="lp-ctas lp-in">
            <Link className="button lp-big" to="/register">
              Sign up
            </Link>
            <Link className="button secondary lp-big" to="/login">
              Log in
            </Link>
          </div>
          {top && (
            <a className="lp-in lp-jump" href="#top-hustles">
              See the top-earning hustles this month.
            </a>
          )}
          <ul className="lp-checks mono" aria-label="Highlights">
            <li>invite friends with one link</li>
            <li>leaderboard every sunday</li>
            <li>keep any note private</li>
          </ul>
        </div>
      </section>

      {top && <TopHustles stats={top} />}

      <section id="top-earners" className="lp-section" aria-labelledby="top-earners-title">
        <div className="lp-wrap lp-split">
          <div className="lp-rv-l lp-split-copy">
            <Prompt flag="--top-earners" />
            <h2 id="top-earners-title">Every group gets its own board</h2>
            <p className="lp-sub">
              Ranks lock in and publish every Sunday morning, then a new week starts from zero.
            </p>
          </div>
          <div className="lp-rv-r lp-split-board">
            <Board />
          </div>
        </div>
      </section>

      <Section id="the-name" flag="--the-name" title="The name">
        <dl className="lp-cards">
          {NAME.map((n, i) => (
            <div key={n.word} className={`lp-card ${side(i)}`}>
              <dt className={`lp-word${i === 0 ? " glow" : ""}`}>{n.word}</dt>
              <dd>{n.line}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="how" flag="--how-it-works" title="How it works">
        <ol className="lp-cards">
          {STEPS.map((s, i) => (
            <li key={s.title} className={`lp-card ${side(i + 1)}`}>
              <span className="lp-num mono">{String(i + 1).padStart(2, "0")}</span>
              <h3>{s.title}</h3>
              <p>{s.line}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="features" flag="--features" title="What it can do">
        <ul className="lp-feats">
          {FEATURES.map((f, i) => (
            <li key={f.title} className={`lp-card ${side(i)}`}>
              <span className="lp-icon" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={f.icon} />
                </svg>
              </span>
              <h3>{f.title}</h3>
              <p>{f.line}</p>
            </li>
          ))}
        </ul>
      </Section>

      <section id="why" className="lp-section" aria-labelledby="why-title">
        <div className="lp-wrap lp-why">
          <div className="lp-why-copy">
            <Prompt flag="--why-join" />
            <h2 id="why-title">Saving money alone is boring. Racing your friends isn't.</h2>
            <p className="lp-sub">
              Budget apps ask you to have willpower. CachedOut gives you a group chat full of people who will notice if you
              don't.
            </p>
          </div>
          <ol className="lp-why-list">
            {WHY.map((w, i) => (
              <li key={w.title} className={side(i + 1)}>
                <span className="lp-num mono">{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <h3>{w.title}</h3>
                  <p>{w.line}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="signup" className="lp-section" aria-labelledby="signup-title">
        <div className="lp-wrap">
          <div className="lp-close">
            <span className="lp-close-mark">
              <Mark size={56} />
            </span>
            <Prompt flag="--join" />
            <h2 id="signup-title">Somebody's winning this week. Might as well be you.</h2>
            <p>Make an account, start a challenge, and send the link to the friends you want to beat.</p>
            <div className="lp-ctas">
              <Link className="button lp-big lp-ring" to="/register">
                Sign up
              </Link>
              <Link className="lp-login" to="/login">
                Already in? Log in
              </Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-row">
          <span className="brand">
            <Wordmark />
          </span>
          <span className="lp-spacer" />
          <nav aria-label="Footer" className="mono">
            <a href="#how">how it works</a>
            <a href="#features">features</a>
          </nav>
          <span className="mono faint">© {year} CachedOut</span>
        </div>
      </footer>
    </div>
  );
}
