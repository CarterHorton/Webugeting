import { createContext, startTransition, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Me } from "../../shared/types";
import { api, ApiError, SESSION_ENDED_EVENT } from "./api";
import { applyAppearance, forgetAppearance } from "./lib/appearance";

interface AuthState {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setMe: (me: Me | null) => void;
  /** Signs out, then runs `then` (usually a navigation) in the same transition as clearing the user. */
  logout: (then?: () => void) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>("/me"));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) console.error(e);
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The signed-in account's look wins. Signed out (sign-out, an ended session, or a visit with no
  // session), the page goes back to the default look so the next person doesn't get it.
  useEffect(() => {
    if (me) applyAppearance(me.appearance);
    else if (!loading) forgetAppearance();
  }, [me, loading]);

  useEffect(() => {
    const ended = () => setMe(null);
    window.addEventListener(SESSION_ENDED_EVENT, ended);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, ended);
  }, []);

  const logout = useCallback(async (then?: () => void) => {
    await api("/auth/logout", { method: "POST", body: {} });
    // React Router navigates inside a transition. Clearing the user in that same transition makes
    // both land together; otherwise a page's sign-in guard sees no user first and goes to /login.
    startTransition(() => {
      then?.();
      setMe(null);
    });
  }, []);

  return <AuthContext.Provider value={{ me, loading, refresh, setMe, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
