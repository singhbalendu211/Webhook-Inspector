import { useState, type SubmitEvent } from "react";

interface CreateEndpointFormProps {
  onCreate: (name: string) => void;
}

const CreateEndpointForm = ({ onCreate }: CreateEndpointFormProps) => {
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();

    const trimmed = name.trim();
    if (!trimmed) {
      setError("Endpoint name is required");
      return;
    }

    onCreate(trimmed);
    setName("");
    setError("");
  }

  return (
    <form onSubmit={handleSubmit} className="create-form">
      <div className="create-form-row">
        <input
          type="text"
          value={name}
          placeholder="New endpoint name..."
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
      {error && <p className="form-error">{error}</p>}
    </form>
  );
};

export default CreateEndpointForm;
