import type { Endpoint } from "../types/webhook";
import EndpointCard from "./EndpointCard";

interface EndpointListProps {
  endpoints: Endpoint[];
  selectedId: string | null;
  isLoading: boolean;
  error: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateSecret: (id: string, signingSecret: string | null) => Promise<void>;
}

const EndpointList = ({
  endpoints,
  selectedId,
  isLoading,
  error,
  onSelect,
  onDelete,
  onUpdateSecret,
}: EndpointListProps) => {
  return (
    <div className="card-stack">
      {error ? (
        <div className="state-error">Error: {error}</div>
      ) : isLoading ? (
        <div className="state-box">Loading endpoints...</div>
      ) : endpoints.length === 0 ? (
        <div className="state-box">No endpoints yet. Create one above!</div>
      ) : (
        endpoints.map((endpoint) => (
          <EndpointCard
            key={endpoint.id}
            id={endpoint.id}
            name={endpoint.name}
            slug={endpoint.slug}
            createdAt={endpoint.created_at}
            expiresAt={endpoint.expires_at}
            hasSigningSecret={endpoint.has_signing_secret}
            isSelected={endpoint.id === selectedId}
            onSelect={onSelect}
            onDelete={onDelete}
            onUpdateSecret={onUpdateSecret}
          />
        ))
      )}
    </div>
  );
};

export default EndpointList;
