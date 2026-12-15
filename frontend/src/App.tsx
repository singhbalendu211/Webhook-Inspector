/**
 * ============================================================================
 * ROOT COMPONENT & AUTH GATEKEEPER (frontend/src/App.tsx)
 * ============================================================================
 * THINK OF THIS FILE AS A 3-STATE TRAFFIC LIGHT:
 *   1. `isCheckingAuth === true` -> Show "Checking session..." (Wait while we verify saved JWT)
 *   2. `user === null`           -> Show Landing / Login Page (<AuthForm />)
 *   3. `user !== null`           -> Show Logged-in Workspace (<Header /> + <Dashboard />)
 */

import { useEffect, useState } from "react";
import Header from "./components/Header";
import Dashboard from "./components/Dashboard";
import AuthForm from "./components/AuthForm";
import { clearAuthToken, getAuthToken, getCurrentUser, setAuthToken } from "./api/webhookApi";
import { socket } from "./lib/socket";
import type { User } from "./types/webhook";

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isLive, setIsLive] = useState(false);

  // Runs ONCE on page load ([] dependency array) to check if the user was already logged in.
  useEffect(() => {
    async function restoreSession() {
      const token = getAuthToken();
      if (!token) {
        setIsCheckingAuth(false);
        return;
      }

      try {
        // Ask the backend `/api/auth/me` if the saved JWT is still valid (not expired or fake).
        const currentUser = await getCurrentUser();
        setUser(currentUser);
      } catch {
        // Token was expired or tampered with -> wipe it cleanly so they see the login form.
        clearAuthToken();
        setUser(null);
      } finally {
        setIsCheckingAuth(false);
      }
    }

    restoreSession();
  }, []);

  function handleAuthSuccess(loggedInUser: User, token: string) {
    setAuthToken(token);
    setUser(loggedInUser);
  }

  function handleLogout() {
    clearAuthToken();
    // Crucial: disconnect WebSocket too so the logged-out session stops receiving live events!
    socket.disconnect();
    setIsLive(false);
    setUser(null);
  }

  if (isCheckingAuth) {
    return (
      <div className="app-shell">
        <div className="auth-loading">
          <div className="state-box">Checking session...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app-shell app-shell-landing">
        <AuthForm onAuthSuccess={handleAuthSuccess} />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Header
        title="Webhook Inspector"
        subtitle="Monitor, inspect, and replay your incoming webhooks in real time."
        isLive={isLive}
        user={user}
        onLogout={handleLogout}
      />
      <Dashboard onSocketStatusChange={setIsLive} />
    </div>
  );
}

export default App;
