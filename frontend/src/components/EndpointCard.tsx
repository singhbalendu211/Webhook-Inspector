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
}: EndpointCardProps) => {
  return (
    <div
      onClick={() => onSelect(id)}
      className={`endpoint-card ${isSelected ? "active" : ""}`}
    >
      <div className="endpoint-card-top">
        <h3 className="endpoint-name">
          <span>{name}</span>
          {hasSigningSecret && <span className="sig-pill sig-pill-verified">HMAC</span>}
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

      <div className="endpoint-meta">
        <div>Created: {formatDateIST(createdAt)}</div>
        {expiresAt && <div>Expires: {formatDateTimeIST(expiresAt)}</div>}
      </div>
    </div>
  );
};

export default EndpointCard;
