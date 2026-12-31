import { useState, type FormEvent } from "react";
import { formatDateIST, formatDateTimeIST } from "../utils/dateTime";

interface EndpointCardProps {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  expiresAt?: string | null;
  hasSigningSecret?: boolean;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateSecret: (id: string, signingSecret: string | null) => Promise<void>;
}

const EndpointCard = ({
  id,
  name,
  slug,
  createdAt,
  expiresAt,
  hasSigningSecret,
  isSelected,
  onSelect,
  onDelete,
  onUpdateSecret,
}: EndpointCardProps) => {
  const [isEditingSecret, setIsEditingSecret] = useState(false);
  const [secretInput, setSecretInput] = useState("");
  const [isSavingSecret, setIsSavingSecret] = useState(false);
  const [secretError, setSecretError] = useState<string | null>(null);

  async function handleSaveSecret(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    e.stopPropagation();
    const trimmed = secretInput.trim();
    if (!trimmed) {
      setSecretError("Enter a secret or click Clear.");
      return;
    }

    setIsSavingSecret(true);
    setSecretError(null);
    try {
      await onUpdateSecret(id, trimmed);
      setSecretInput("");
      setIsEditingSecret(false);
    } catch (err) {
      setSecretError(err instanceof Error ? err.message : "Failed to save secret.");
    } finally {
      setIsSavingSecret(false);
    }
  }

  async function handleClearSecret() {
    setIsSavingSecret(true);
    setSecretError(null);
    try {
      await onUpdateSecret(id, null);
      setSecretInput("");
      setIsEditingSecret(false);
    } catch (err) {
      setSecretError(err instanceof Error ? err.message : "Failed to clear secret.");
    } finally {
      setIsSavingSecret(false);
    }
  }

  return (
    <div
      onClick={() => onSelect(id)}
      className={`endpoint-card ${isSelected ? "active" : ""}`}
    >
      <div className="endpoint-card-top">
        <h3 className="endpoint-name">
          <span className="endpoint-name-text">{name}</span>
          {isSelected && <span className="active-pill">active</span>}
        </h3>

        <button
          type="button"
          className="btn-delete"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(id);
          }}
        >
          Delete
        </button>
      </div>

      <code className="endpoint-slug">/webhook/{slug}</code>

      <div className="endpoint-footer">
        <div className="endpoint-meta">
          <div>Created: {formatDateIST(createdAt)}</div>
          {expiresAt && <div>Expires: {formatDateTimeIST(expiresAt)}</div>}
        </div>

        <div className="endpoint-card-actions">
          {hasSigningSecret && <span className="sig-pill sig-pill-verified">HMAC</span>}
          <button
            type="button"
            className="btn-secret-mini"
            onClick={(e) => {
              e.stopPropagation();
              setIsEditingSecret((prev) => !prev);
              setSecretInput("");
              setSecretError(null);
            }}
          >
            {hasSigningSecret ? "Edit Secret" : "Set Secret"}
          </button>
        </div>
      </div>

      {isEditingSecret && (
        <form
          onSubmit={handleSaveSecret}
          onClick={(e) => e.stopPropagation()}
          className="endpoint-secret-form"
        >
          <input
            type="password"
            value={secretInput}
            onChange={(e) => {
              setSecretInput(e.target.value);
              if (secretError) setSecretError(null);
            }}
            placeholder={
              hasSigningSecret
                ? "New HMAC secret (e.g. whsec_...)"
                : "Paste HMAC secret (e.g. whsec_...)"
            }
            className="form-input form-input-secondary"
            style={{ marginTop: 0 }}
          />
          <div className="endpoint-secret-actions">
            <button type="submit" className="btn-save-mini" disabled={isSavingSecret}>
              {isSavingSecret ? "Saving..." : "Save"}
            </button>
            {hasSigningSecret && (
              <button
                type="button"
                className="btn-delete"
                disabled={isSavingSecret}
                onClick={handleClearSecret}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              className="btn-delete"
              disabled={isSavingSecret}
              onClick={() => {
                setIsEditingSecret(false);
                setSecretInput("");
                setSecretError(null);
              }}
            >
              Cancel
            </button>
          </div>
          {secretError && <p className="form-error">{secretError}</p>}
        </form>
      )}
    </div>
  );
};

export default EndpointCard;
