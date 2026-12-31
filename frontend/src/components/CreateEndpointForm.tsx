import { useState, type SubmitEvent } from "react";

interface CreateEndpointFormProps {
  onCreate: (name: string, signingSecret?: string) => void;
}

const CreateEndpointForm = ({ onCreate }: CreateEndpointFormProps) => {
  const [name, setName] = useState("");
  const [signingSecret, setSigningSecret] = useState("");
  const [error, setError] = useState("");

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();

    const trimmed = name.trim();
    if (!trimmed) {
      setError("Endpoint name is required");
      return;
    }

    const trimmedSecret = signingSecret.trim();
    onCreate(trimmed, trimmedSecret || undefined);
    setName("");
    setSigningSecret("");
    setError("");
  }

  return (
    <form onSubmit={handleSubmit} className="create-form" autoComplete="off">
      <div className="create-form-row">
        <input
          type="text"
          name="endpoint-name"
          autoComplete="off"
          value={name}
          placeholder="e.g. Stripe Payments"
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError("");
          }}
          className="form-input"
        />
        <button type="submit" className="btn-primary">
          + Create
        </button>
      </div>
      <input
        type="password"
        name="hmac-signing-secret"
        autoComplete="new-password"
        value={signingSecret}
        placeholder="HMAC signing secret (optional)"
        onChange={(e) => setSigningSecret(e.target.value)}
        className="form-input form-input-secondary"
      />
      {error && <p className="form-error">{error}</p>}
    </form>
  );
};

export default CreateEndpointForm;
