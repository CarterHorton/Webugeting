import { useCallback, useEffect, useState } from "react";
import type { SocialSummary } from "../../../shared/types";
import { api } from "../api";

/** The signed-in user's friends, requests and blocks, with a reload after changes. */
export function useSocial(enabled = true) {
  const [social, setSocial] = useState<SocialSummary | null>(null);
  const reload = useCallback(async () => {
    if (!enabled) return;
    setSocial(await api<SocialSummary>("/me/social"));
  }, [enabled]);
  useEffect(() => {
    reload().catch(() => setSocial(null));
  }, [reload]);
  return { social, reload };
}

export type Relation = "friend" | "incoming" | "outgoing" | "blocked" | "none";

/** How the user called `username` relates to the signed-in user. Usernames never change, so they identify people here. */
export function relationTo(social: SocialSummary | null, username: string): Relation {
  if (!social) return "none";
  const is = (list: { username: string }[]) => list.some((p) => p.username === username);
  if (is(social.blocked)) return "blocked";
  if (is(social.friends)) return "friend";
  if (is(social.incoming)) return "incoming";
  if (is(social.outgoing)) return "outgoing";
  return "none";
}

/** The other person in `social` with this username, if any. */
export function personNamed(social: SocialSummary | null, username: string) {
  if (!social) return undefined;
  return [...social.friends, ...social.incoming, ...social.outgoing, ...social.blocked].find((p) => p.username === username);
}

/** Drops messages from people you've blocked. Returns how many were hidden so the UI can say so. */
export function hideBlocked<T extends { userId: string }>(messages: readonly T[], blockedIds: ReadonlySet<string>): { visible: T[]; hidden: number } {
  const visible = messages.filter((m) => !blockedIds.has(m.userId));
  return { visible, hidden: messages.length - visible.length };
}
