import type { User } from "../types/webhook";

interface HeaderProps {
  title: string;
  subtitle?: string;
  isLive?: boolean;
  user?: User | null;
  onLogout?: () => void;
}

const Header = ({ title, subtitle, isLive = false, user, onLogout }: HeaderProps) => {
  return (
    <header className="app-header">
      <div className="header-brand">
        <div className="header-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
          </svg>
        </div>
        <div>
          <h1 className="header-title">{title}</h1>
          {subtitle && <p className="header-subtitle">{subtitle}</p>}
        </div>
      </div>

           {user && (
        <div className="header-actions">
          <div className={`header-status-pill ${isLive ? "live" : "offline"}`}>
            <span className="header-logo-dot" aria-hidden="true" />
            <span>{isLive ? "Live · Connected" : "Connecting..."}</span>
          </div>

          <span className="header-user-badge" title={user.email}>
            {user.name}
          </span>

          {onLogout && (
            <button type="button" className="btn-logout" onClick={onLogout}>
              Logout
            </button>
          )}
        </div>
      )}
    </header>
  );
};

export default Header;
