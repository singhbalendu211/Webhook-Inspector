import { useEffect, useState } from "react";
import type { CapturedRequest, Endpoint } from "../types/webhook";
import { getMethodBadgeClass } from "../utils/httpMethod";
import CreateEndpointForm from "./CreateEndpointForm";
import EndpointList from "./EndpointList";
import RequestDetails from "./RequestDetails";
import { getEndpoints, createEndpoint, deleteEndpoint, getEndpointRequests } from "../api/webhookApi";

const Dashboard = () => {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [isEndpointsLoading, setIsEndpointsLoading] = useState(true);
  const [endpointsError, setEndpointsError] = useState<string | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);

  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const [isRequestsLoading, setIsRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState(""); //(empty = all methods)
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  

  const selectedEndpoint =
    endpoints.find((ep) => ep.id === selectedEndpointId) || null;
  const selectedRequest =
    requests.find((req) => req.id === selectedRequestId) || null;

  useEffect(() => {
    async function fetchEndpoints() {
      try {
        setIsEndpointsLoading(true);
        setEndpointsError(null);

        const data = await getEndpoints();
        setEndpoints(data);
      } catch (err) {
        setEndpointsError(
          err instanceof Error ? err.message : "Something went wrong."
        );
      } finally {
        setIsEndpointsLoading(false);
      }
    }

    fetchEndpoints();
  }, []);


  useEffect(() => {
    async function fetchRequests() {
      setSelectedRequestId(null);
      setRequestsError(null);
      if (!selectedEndpointId) {
        setRequests([]);
        return;
      }
      try {
        setIsRequestsLoading(true);
        const { requests: loaded } = await getEndpointRequests(selectedEndpointId, {method: methodFilter|| undefined, search: debouncedSearch || undefined, order: sortOrder});
        setRequests(loaded);
      } catch (err) {
        setRequestsError(
          err instanceof Error ? err.message : "Something went wrong."
        );
      } finally {
        setIsRequestsLoading(false);
      }
    }
    fetchRequests();
  }, [selectedEndpointId, methodFilter, debouncedSearch, sortOrder]);
  

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);

    // Cleanup: if user types another key before 300ms, cancel the old timer!
    return () => clearTimeout(timer);
  }, [searchInput]);


  async function handleCreateEndpoint(name: string) {
    try {
      setActionError(null);
      const created = await createEndpoint(name);
      setEndpoints((prev) => [created, ...prev]);
      setSelectedEndpointId(created.id);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to create endpoint."
      );
    }
  }


  async function handleDeleteEndpoint(idToDelete: string) {
    try{
      setActionError(null);
      await deleteEndpoint(idToDelete);
      setEndpoints((prev) => prev.filter((ep) => ep.id !== idToDelete));
      if (selectedEndpointId === idToDelete) {
        setSelectedEndpointId(null);
        setSelectedRequestId(null);
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to delete endpoint."
      );
    }
  }

  return (
    <main className="dashboard-grid">
      {/* Column 1: Endpoints */}
      <section className="pane">
        <div className="pane-header">
          <h2 className="pane-title">Endpoints</h2>
          <span className="count-badge">{endpoints.length}</span>
        </div>

        <CreateEndpointForm onCreate={handleCreateEndpoint} />

        <div className="pane-body">
          <EndpointList
            endpoints={endpoints}
            selectedId={selectedEndpointId}
            isLoading={isEndpointsLoading}
            error={endpointsError}
            onSelect={(id) => setSelectedEndpointId(id)}
            onDelete={handleDeleteEndpoint}
          />
          {actionError && <div className="state-error" style={{ marginBottom: "10px" }}>{actionError}</div>}
        </div>
      </section>

      {/* Column 2: Captured Requests Feed */}
      <section className="pane">
        <div className="pane-header">
          <h2 className="pane-title">
            {selectedEndpoint ? `${selectedEndpoint.name} Requests` : "Requests"}
          </h2>
          {selectedEndpointId && (
            <span className="count-badge">{requests.length}</span>
          )}
        </div>

        {selectedEndpointId && (
          <div className="filter-bar">
            <input
              type="text"
              className="form-input"
              placeholder="Search body, query params, type..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <div className="filter-row">
              <select
                className="form-input form-select"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
              >
                <option value="">All Methods</option>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="DELETE">DELETE</option>
              </select>

              <select
                className="form-input form-select"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as "asc" | "desc")}
              >
                <option value="desc">Newest First</option>
                <option value="asc">Oldest First</option>
              </select>
            </div>
          </div>
        )}

        <div className="pane-body">
          {!selectedEndpointId ? (
            <div className="state-box">
              Select an endpoint on the left to view captured requests.
            </div>
          ) : requestsError ? (
            <div className="state-error">Error: {requestsError}</div>
          ) : isRequestsLoading ? (
            <div className="state-box">Loading requests...</div>
          ) : requests.length === 0 ? (
            <div className="state-box">No requests captured yet.</div>
          ) : (
            <div className="card-stack">
              {requests.map((req) => {
                const isReqSelected = req.id === selectedRequestId;
                return (
                  <div
                    key={req.id}
                    onClick={() => setSelectedRequestId(req.id)}
                    className={`request-row ${isReqSelected ? "active" : ""}`}
                  >
                    <div className="request-row-top">
                      <span className={getMethodBadgeClass(req.method)}>
                        {req.method}
                      </span>
                      <span className="request-content-type">
                        {req.content_type}
                      </span>
                    </div>
                    <div className="request-time">
                      {new Date(req.received_at).toLocaleString()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Column 3: Request Details Inspector */}
      <section className="pane">
        <div className="pane-header">
          <h2 className="pane-title">Inspector</h2>
        </div>

        <div className="pane-body">
          <RequestDetails request={selectedRequest} />
        </div>
      </section>
    </main>
  );
};

export default Dashboard;
