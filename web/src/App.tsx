import type { ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./auth";
import { ChooseUsername } from "./pages/ChooseUsername";
import { CreateGroup } from "./pages/CreateGroup";
import { Dashboard } from "./pages/Dashboard";
import { ForgotPassword } from "./pages/ForgotPassword";
import { Friends } from "./pages/Friends";
import { GroupPage } from "./pages/GroupPage";
import { Home } from "./pages/Home";
import { Join } from "./pages/Join";
import { Login } from "./pages/Login";
import { Messages } from "./pages/Messages";
import { Profile } from "./pages/Profile";
import { Register } from "./pages/Register";
import { ResetPassword } from "./pages/ResetPassword";
import { Settings } from "./pages/Settings";
import { Spending } from "./pages/Spending";
import { Admin } from "./pages/Admin";
import { Onboarding } from "./pages/Onboarding";
import { Wordmark } from "./components/Logo";
import { LogSheetProvider, useLogSheet } from "./components/LogSheet";

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="muted">Loading…</p>;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  return <>{children}</>;
}

/** Brand-new accounts start with the welcome flow; everyone else gets the dashboard. */
function DashboardOrWelcome() {
  const { me } = useAuth();
  if (me?.onboarding.status === "new") return <Navigate to="/welcome" replace />;
  return <Dashboard />;
}

export function App() {
  return (
    <LogSheetProvider>
      <Shell />
    </LogSheetProvider>
  );
}

function Shell() {
  const { me, loading, logout } = useAuth();
  const logSheet = useLogSheet();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // The public homepage runs edge to edge under a frosted, sticky top bar.
  const landing = pathname === "/" && !me && !loading;
  return (
    <>
      <header className={landing ? "topbar topbar-landing" : "topbar"}>
        <Link to="/" className="brand" aria-label="CachedOut home">
          <Wordmark />
        </Link>
        <nav>
          {me ? (
            <>
              <button type="button" className="small" onClick={() => logSheet.open()}>＋ Log</button>
              <NavLink to="/dashboard">Dashboard</NavLink>
              <NavLink to="/spending">Spending</NavLink>
              <NavLink to="/friends">Friends</NavLink>
              <NavLink to="/messages">Messages</NavLink>
              <NavLink to={`/u/${me.username}`}>@{me.username}</NavLink>
              <NavLink to="/settings">Settings</NavLink>
              {me.role !== "user" && <NavLink to="/admin">Admin</NavLink>}
              <button
                className="link"
                onClick={() => void logout(() => navigate("/"))}
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <NavLink to="/login" className="signin">Sign in</NavLink>
              <NavLink to="/register" className="button">
                Join free
              </NavLink>
            </>
          )}
        </nav>
      </header>
      <main className={landing ? "wide" : undefined}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/choose-username" element={<ChooseUsername />} />
          <Route path="/join/:code" element={<Join />} />
          <Route path="/u/:username" element={<Profile />} />
          <Route path="/dashboard" element={<RequireAuth><DashboardOrWelcome /></RequireAuth>} />
          <Route path="/welcome" element={<RequireAuth><Onboarding /></RequireAuth>} />
          <Route path="/groups/new" element={<RequireAuth><CreateGroup /></RequireAuth>} />
          <Route path="/groups/:id" element={<RequireAuth><GroupPage /></RequireAuth>} />
          <Route path="/spending" element={<RequireAuth><Spending /></RequireAuth>} />
          <Route path="/friends" element={<RequireAuth><Friends /></RequireAuth>} />
          <Route path="/messages" element={<RequireAuth><Messages /></RequireAuth>} />
          <Route path="/messages/:username" element={<RequireAuth><Messages /></RequireAuth>} />
          <Route path="/settings" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth><Admin /></RequireAuth>} />
          <Route path="*" element={<p>Page not found. <Link to="/">Go home</Link></p>} />
        </Routes>
      </main>
    </>
  );
}
