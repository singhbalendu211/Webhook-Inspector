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
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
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
              Sign out
            </button>
          )}
        </div>
      )}
    </header>
  );
};

export default Header;
