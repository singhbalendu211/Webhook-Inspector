interface EndpointCardProps {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

const EndpointCard = ({
  id,
  name,
  slug,
  createdAt,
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
          {isSelected && <span className="active-pill">Active</span>}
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
        Created: {new Date(createdAt).toLocaleDateString()}
      </div>
    </div>
  );
};

export default EndpointCard;
