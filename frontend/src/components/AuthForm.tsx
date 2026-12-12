import { useState, type FormEvent } from "react";
import { loginUser, registerUser } from "../api/webhookApi";
import type { User } from "../types/webhook";

interface AuthFormProps {
  onAuthSuccess: (user: User, token: string) => void;
}

const AuthForm = ({ onAuthSuccess }: AuthFormProps) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const data =
        mode === "register"
          ? await registerUser(name.trim(), email.trim(), password)
          : await loginUser(email.trim(), password);

      onAuthSuccess(data.user, data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="landing-page">
      <header className="landing-nav">
        <div className="landing-brand">
          <span className="landing-brand-icon" aria-hidden="true">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
          </span>
          <span className="landing-brand-name">Webhook Inspector</span>
        </div>

        <span className="landing-nav-meta">Self-hosted HTTP &amp; Replay Workbench</span>
      </header>

      <main className="landing-main">
        <section className="landing-hero">
          <p className="landing-eyebrow">Built for backend debugging</p>
          <h1 className="landing-headline">
            Inspect every payload.
            <br />
            Replay without friction.
          </h1>
          <p className="landing-description">
            Point external providers to an isolated URL, watch sanitized requests stream in
            real time, and replay missed deliveries safely without re-triggering checkouts.
          </p>

          <div className="hero-preview-card" aria-hidden="true">
            <div className="hero-preview-bar">
              <div className="hero-preview-route">
                <span className="method-badge method-post">POST</span>
                <code className="hero-preview-path">/webhook/wh_9a4c1e8b</code>
              </div>
              <span className="hero-preview-status">
                <span className="hero-preview-dot" />
                200 OK · 14 ms
              </span>
            </div>

            <pre className="hero-preview-code">
{`{
  "event": "invoice.payment_succeeded",
  "customer": "cus_Q9x2Lm",
  "authorization": "[REDACTED]",
  "amount": 4900
}`}
            </pre>

            <div className="hero-preview-footer">
              <span>Live via Socket.IO</span>
              <span>·</span>
              <span>Secrets auto-redacted</span>
              <span>·</span>
              <span>SSRF guarded</span>
            </div>
          </div>
        </section>

        <section className="landing-auth-column">
          <div className="auth-card">
            <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                className={`auth-tab ${mode === "login" ? "active" : ""}`}
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "register"}
                className={`auth-tab ${mode === "register" ? "active" : ""}`}
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
              >
                Create account
              </button>
            </div>

            <h2 className="auth-title">
              {mode === "login" ? "Welcome back" : "Create your account"}
            </h2>
            <p className="auth-subtitle">
              {mode === "login"
                ? "Sign in with your email to open your endpoints."
                : "Start with a private workspace for your endpoints."}
            </p>

            <form onSubmit={handleSubmit} className="auth-form">
              {mode === "register" && (
                <div className="auth-field">
                  <label className="auth-label" htmlFor="auth-name">
                    Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    className="form-input auth-input"
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="auth-field">
                <label className="auth-label" htmlFor="auth-email">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  className="form-input auth-input"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  className="form-input auth-input"
                  placeholder={mode === "register" ? "Minimum 8 characters" : "Enter your password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>

              {error && <div className="state-error">{error}</div>}

              <button
                type="submit"
                className="btn-primary auth-submit"
                disabled={isSubmitting}
              >
                {isSubmitting
                  ? mode === "login"
                    ? "Signing in..."
                    : "Creating account..."
                  : mode === "login"
                    ? "Sign in"
                    : "Create account"}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
};

export default AuthForm;
