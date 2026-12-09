// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../../shared/types";
import { Chat } from "../../web/src/components/Chat";

// jsdom doesn't lay out pages, so it has no scrollIntoView; Chat calls it to show the newest message.
Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const XSS = `<img src=x onerror="window.pwned=1"> click https://evil.example`;
const messages: ChatMessage[] = [
  { id: "m1aaaaaaaaaa", userId: "u2", username: "mallory", text: XSS, sentAt: 1 },
  { id: "m2aaaaaaaaaa", userId: "u1", username: "alice", text: "who is this?", sentAt: 2 },
];

function setup() {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)) });
      if (url.startsWith("/api/dms/mallory/messages")) return new Response(JSON.stringify(messages));
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    }),
  );
  const onBlocked = vi.fn();
  render(
    <MemoryRouter>
      <Chat
        messagesPath="/dms/mallory/messages"
        socketPath="/dms/mallory/socket"
        sendViaSocket={false}
        myUserId="u1"
        readOnly
        label="DM"
        placeholder=""
        emptyText=""
        reportTarget={{ kind: "dm", peer: "mallory" }}
        onBlocked={onBlocked}
      />
    </MemoryRouter>,
  );
  return { posts, onBlocked };
}

describe("reporting a chat message", () => {
  it("shows a message's markup as text, never as HTML", async () => {
    setup();
    expect(await screen.findByText(XSS)).toBeTruthy();
    expect(document.querySelector(".chat img")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("offers Report only on other people's messages", async () => {
    setup();
    await screen.findByText(XSS);
    expect(screen.getAllByRole("button", { name: /^Report message from/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Report message from @mallory"]);
  });

  it("sends the message id, reason and details, can block too, and says thanks", async () => {
    const { posts, onBlocked } = setup();
    await screen.findByText(XSS);
    fireEvent.click(screen.getByRole("button", { name: "Report message from @mallory" }));
    const send = screen.getByRole("button", { name: "Send report" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Phishing or a scam/));
    fireEvent.change(screen.getByLabelText(/Anything else/), { target: { value: "asked for my password" } });
    fireEvent.click(screen.getByLabelText("Also block @mallory"));
    fireEvent.click(send);
    expect(await screen.findByText(/Thanks\. The moderators will look at it\. You've blocked @mallory\./)).toBeTruthy();
    expect(posts).toEqual([
      { url: "/api/reports", body: { kind: "dm", peer: "mallory", messageId: "m1aaaaaaaaaa", reason: "phishing", details: "asked for my password" } },
      { url: "/api/blocks", body: { username: "mallory" } },
    ]);
    expect(onBlocked).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("Reported")).toBeTruthy();
  });
});
