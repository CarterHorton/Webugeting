import { budgetLeaderLine, type BudgetSnapshot } from "../../shared/budget";
import type { WeeklySnapshot } from "../../shared/leaderboard";
import { formatCents } from "../../shared/money";
import { defangLinks, reportReasonLabel } from "../../shared/reports";
import type { ChatReport } from "../../shared/types";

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
 * Sends through Resend's HTTP API (free plan; see docs/EMAIL.md). Cloudflare's own
 * email sending only reaches verified addresses on the free plan.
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

/**
 * Fallback when no provider is configured: logs that an email would be sent, without the
 * address. With `showBody` (local development only) it also logs the text, so links such as
 * password resets can be followed without a real inbox.
 */
export class LogSender implements EmailSender {
  constructor(private readonly showBody = false) {}

  async send(msg: EmailMessage): Promise<void> {
    console.log(`[email] would send "${msg.subject}"${this.showBody ? `
${msg.text}` : ""}`);
  }
}

export function emailSenderFor(cfg: { RESEND_API_KEY?: string; EMAIL_FROM?: string; ENVIRONMENT?: string }): EmailSender {
  if (cfg.RESEND_API_KEY && cfg.EMAIL_FROM) return new ResendSender(cfg.RESEND_API_KEY, cfg.EMAIL_FROM);
  return new LogSender(cfg.ENVIRONMENT === "development");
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

/** The Sunday email for a budget challenge: the leader and how far under budget they finished, or that nobody led. */
export function budgetLeaderEmail(to: string, groupName: string, groupUrl: string, snap: BudgetSnapshot): EmailMessage {
  const leaderLine = budgetLeaderLine(snap);
  const subject = `${groupName}: week of ${snap.weekStart} results`;
  const text = `${leaderLine}\n\nSee the full leaderboard: ${groupUrl}\n\nYou can turn off these emails in Settings.`;
  const html = `<p>${escapeHtml(leaderLine)}</p><p><a href="${escapeHtml(groupUrl)}">See the full leaderboard</a></p><p style="color:#666;font-size:12px">You can turn off these emails in Settings.</p>`;
  return { to, subject, text, html };
}

const footer = "If you didn't ask for this, you can ignore this email. Your password won't change.";

export function passwordResetEmail(to: string, username: string, resetUrl: string, minutes: number): EmailMessage {
  const subject = "Reset your CachedOut password";
  const text = `Hi @${username},\n\nUse this link to choose a new password. It works once and expires in ${minutes} minutes:\n\n${resetUrl}\n\n${footer}`;
  const html =
    `<p>Hi @${escapeHtml(username)},</p><p>Use this link to choose a new password. It works once and expires in ${minutes} minutes:</p>` +
    `<p><a href="${escapeHtml(resetUrl)}">Reset my password</a></p><p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`;
  return { to, subject, text, html };
}

/** Sent instead of a reset link when the account has no password (Google sign-in only). */
export function googleOnlyResetEmail(to: string, username: string, loginUrl: string): EmailMessage {
  const subject = "Signing in to CachedOut";
  const line = "Your account doesn't have a password: you sign in with Google.";
  const text = `Hi @${username},\n\n${line} Use "Continue with Google" here:\n\n${loginUrl}\n\n${footer}`;
  const html = `<p>Hi @${escapeHtml(username)},</p><p>${escapeHtml(line)}</p><p><a href="${escapeHtml(loginUrl)}">Continue with Google</a></p><p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`;
  return { to, subject, text, html };
}

/**
 * Tells a moderator about a new report. Everything users wrote is escaped and its links
 * defanged; the subject holds only our own words, so user text can't land in a header.
 */
export function reportEmail(to: string, report: ChatReport, adminUrl: string): EmailMessage {
  const reason = reportReasonLabel(report.reason).toLowerCase();
  const where = report.where.kind === "dm" ? "a direct message" : "a group chat";
  const subject = `New report: ${reason} in ${where}`;
  const place = report.where.kind === "group" ? `the group chat "${report.where.groupName}"` : "a direct message";
  const intro = `@${report.reporter.username} reported a message from @${report.reported.username} in ${place}.`;
  const message = defangLinks(report.message.text);
  const details = report.details ? defangLinks(report.details) : "";
  const text =
    `${intro}

Reason: ${reportReasonLabel(report.reason)}

The message:
${message}
` +
    (details ? `
What they added:
${details}
` : "") +
    `
Review it in the admin dashboard: ${adminUrl}

Links are written as hxxp and [.] so they can't be opened by accident. Don't visit them.`;
  const block = (s: string) => `<blockquote style="white-space:pre-wrap;border-left:3px solid #ccc;margin:0;padding:4px 10px">${escapeHtml(s)}</blockquote>`;
  const html =
    `<p>${escapeHtml(intro)}</p><p><strong>Reason:</strong> ${escapeHtml(reportReasonLabel(report.reason))}</p>` +
    `<p><strong>The message:</strong></p>${block(message)}` +
    (details ? `<p><strong>What they added:</strong></p>${block(details)}` : "") +
    `<p><a href="${escapeHtml(adminUrl)}">Review it in the admin dashboard</a></p>` +
    `<p style="color:#666;font-size:12px">Links are written as hxxp and [.] so they can't be opened by accident. Don't visit them.</p>`;
  return { to, subject, text, html };
}
