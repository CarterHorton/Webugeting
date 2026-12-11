import { describe, expect, it } from "vitest";
import type { ChatReport } from "../../shared/types";
import { reportEmail } from "../../worker/src/email";
import { AppError } from "../../worker/src/errors";
import { DirectChatService } from "../../worker/src/services/direct-chat-service";
import { RegistryService } from "../../worker/src/services/registry-service";
import { makeStore } from "./helpers";

const t0 = 1_800_000_000_000;
const XSS = `<script>alert("x")</script><img src=x onerror=alert(1)> "quoted" & 'single' https://evil.example/login`;

function report(over: Partial<ChatReport> = {}): ChatReport {
  return {
    id: "rep1",
    createdAt: t0,
    reason: "phishing",
    details: `he said <b>click</b> javascript:alert(1)`,
    reporter: { userId: "u1", username: "alice" },
    reported: { userId: "u2", username: "mallory" },
    where: { kind: "dm" },
    message: { id: "m1", text: XSS, sentAt: t0 - 1000 },
    status: "open",
    ...over,
  };
}

describe("RegistryService reports", () => {
  it("stores reports encrypted, newest first, and filters by status", async () => {
    const { raw, store } = await makeStore();
    const r = new RegistryService(store);
    await r.addReport(report(), t0);
    await r.addReport(report({ id: "rep2", createdAt: t0 + 5, message: { id: "m2", text: "hello", sentAt: t0 } }), t0 + 5);
    expect((await r.listReports("open", 50)).map((x) => x.id)).toEqual(["rep2", "rep1"]);
    expect(JSON.stringify([...raw.data.entries()])).not.toContain("evil.example");
    await r.resolveReport("rep1", "dismissed", { userId: "m", username: "mod" }, "Not phishing, a real link", t0 + 9);
    expect((await r.listReports("open", 50)).map((x) => x.id)).toEqual(["rep2"]);
    expect((await r.listReports("closed", 50))[0]).toMatchObject({ id: "rep1", status: "dismissed", resolution: { byUsername: "mod", note: "Not phishing, a real link", at: t0 + 9 } });
  });

  it("one report per person per message, and a limit on how many a person can file", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.addReport(report(), t0);
    await expect(r.addReport(report({ id: "rep9" }), t0 + 1)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 409);
    for (let i = 0; i < 9; i++) await r.addReport(report({ id: `r${i}x`, message: { id: `mm${i}`, text: "t", sentAt: t0 } }), t0 + 10 + i);
    await expect(r.addReport(report({ id: "toomany", message: { id: "last", text: "t", sentAt: t0 } }), t0 + 30)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 429);
  });

  it("a resolved report can't be resolved again", async () => {
    const r = new RegistryService((await makeStore()).store);
    await r.addReport(report(), t0);
    await r.resolveReport("rep1", "resolved", { userId: "m", username: "mod" }, "Suspended the account", t0 + 1);
    await expect(r.resolveReport("rep1", "dismissed", { userId: "m", username: "mod" }, "Changed my mind here", t0 + 2)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 409);
  });
});

describe("the moderator email", () => {
  it("escapes everything a user wrote, defangs links, and keeps user text out of the subject", () => {
    const m = reportEmail("mod@example.com", report(), "https://webudgeting.pages.dev/admin?tab=reports");
    expect(m.subject).toBe("New report: phishing or a scam in a direct message");
    expect(m.html).not.toMatch(/<script|<img|<b>|onerror=alert\(1\)>/i);
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(m.html).toContain("&quot;quoted&quot; &amp; &#39;single&#39;");
    expect(m.html).not.toContain("https://evil.example");
    expect(m.html).toContain("hxxps://evil[.]example/login");
    expect(m.html).not.toContain("javascript:");
    expect(m.text).toContain("hxxps://evil[.]example/login");
    expect(m.html).toContain('href="https://webudgeting.pages.dev/admin?tab=reports"');
  });

  it("names the group for group chat reports, escaped", () => {
    const m = reportEmail("mod@example.com", report({ where: { kind: "group", groupId: "g1", groupName: `<i>Sprint</i>` } }), "https://x.example/admin");
    expect(m.subject).toBe("New report: phishing or a scam in a group chat");
    expect(m.html).toContain("&lt;i&gt;Sprint&lt;/i&gt;");
  });
});

describe("finding the reported message", () => {
  it("only people in the conversation can fetch a message from it", async () => {
    const d = new DirectChatService((await makeStore()).store);
    const a = { userId: "u1", username: "alice" };
    const b = { userId: "u2", username: "bob" };
    const msg = await d.post(b, a, "hi", "msg1aaaaaaaa", t0);
    expect(await d.getMessage("u1", msg.id)).toEqual(msg);
    await expect(d.getMessage("u3", msg.id)).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);
    await expect(d.getMessage("u1", "missing00000")).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === 404);
  });
});
