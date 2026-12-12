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

  useEffect(() => {
    async function restoreSession() {
      const token = getAuthToken();
      if (!token) {
        setIsCheckingAuth(false);
        return;
      }

      try {
        const currentUser = await getCurrentUser();
        setUser(currentUser);
      } catch {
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
