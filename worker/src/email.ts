import type { WeeklySnapshot } from "../../shared/leaderboard";
import { formatCents } from "../../shared/money";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(msg: EmailMessage): Promise<void>;
}

/**
 * Sends through Resend's HTTP API (see QUESTIONS.md - provider not decided yet).
 * Cloudflare's own Email Routing can only send to verified addresses, so a
 * transactional provider is needed for real notifications.
 */
export class ResendSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(msg: EmailMessage): Promise<void> {
    const res = await this.fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
    });
    if (!res.ok) throw new Error(`Email send failed (${res.status})`);
  }
}

/** Development fallback: logs that an email would be sent, without the address. */
export class LogSender implements EmailSender {
  async send(msg: EmailMessage): Promise<void> {
    console.log(`[email] would send "${msg.subject}"`);
  }
}

export function emailSenderFor(cfg: { RESEND_API_KEY?: string; EMAIL_FROM?: string }): EmailSender {
  return cfg.RESEND_API_KEY && cfg.EMAIL_FROM ? new ResendSender(cfg.RESEND_API_KEY, cfg.EMAIL_FROM) : new LogSender();
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function weeklyLeaderEmail(to: string, groupName: string, groupUrl: string, snap: WeeklySnapshot): EmailMessage {
  const leaderLine =
    snap.leaders.length === 0
      ? "Nobody logged earnings this week - this is your chance to take the lead!"
      : `${snap.leaders.map((l) => `@${l.username}`).join(" and ")} ${snap.leaders.length > 1 ? "are tied for" : "took"} the lead with ${formatCents(snap.weekly[0]?.totalCents ?? 0)}${snap.metric === "profit" ? " in profit" : ""} this week.`;
  const overall = snap.cumulative[0];
  const overallLine = overall && overall.totalCents > 0 ? `Overall leader so far: @${overall.username} (${formatCents(overall.totalCents)}).` : "";
  const subject = `${groupName}: week of ${snap.weekStart} results`;
  const text = `${leaderLine}\n${overallLine}\n\nSee the full leaderboard: ${groupUrl}\n\nYou can turn off these emails in Settings.`;
  const html = `<p>${escapeHtml(leaderLine)}</p>${overallLine ? `<p>${escapeHtml(overallLine)}</p>` : ""}<p><a href="${escapeHtml(groupUrl)}">See the full leaderboard</a></p><p style="color:#666;font-size:12px">You can turn off these emails in Settings.</p>`;
  return { to, subject, text, html };
}
