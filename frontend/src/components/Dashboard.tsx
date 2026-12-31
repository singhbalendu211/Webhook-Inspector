import { useEffect, useRef, useState } from "react";
import type { CapturedRequest, Endpoint } from "../types/webhook";
import { getMethodBadgeClass } from "../utils/httpMethod";
import CreateEndpointForm from "./CreateEndpointForm";
import EndpointList from "./EndpointList";
import RequestDetails from "./RequestDetails";
import { getEndpoints, createEndpoint, deleteEndpoint, updateEndpointSecret, getEndpointRequests } from "../api/webhookApi";
import { socket } from "../lib/socket";
import { formatDateTimeIST } from "../utils/dateTime";

interface DashboardProps {
  onSocketStatusChange?: (connected: boolean) => void;
}

//checks if a request matches the current filters (method and search)
function matchesActiveFilters(
  req: CapturedRequest,
  methodFilter: string,
  search: string
): boolean {
  if (methodFilter && req.method.toUpperCase() !== methodFilter.toUpperCase()) {
    return false;
  }

  if (search) {
    const q = search.toLowerCase();
    const searchable = [
      req.content_type ?? "",
      JSON.stringify(req.body ?? ""),
      JSON.stringify(req.query_params ?? ""),
    ]
      .join(" ")
      .toLowerCase();

    if (!searchable.includes(q)) return false;
  }

  return true;
}

const Dashboard = ({ onSocketStatusChange }: DashboardProps) => {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [isEndpointsLoading, setIsEndpointsLoading] = useState(true);
  const [endpointsError, setEndpointsError] = useState<string | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);

  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const [isRequestsLoading, setIsRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [newRequestIds, setNewRequestIds] = useState<string[]>([]);
  const highlightTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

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


  useEffect(() => {
    return () => {
      highlightTimersRef.current.forEach(clearTimeout);
    };
  }, []);

  useEffect(()=>{
     const onConnect = () => {
       console.log("connect", socket.id);
       onSocketStatusChange?.(true);
     };
     const onDisconnect = (reason: string) => {
       console.log("disconnect", reason);
       onSocketStatusChange?.(false);
     };

    // Listen for successful connection
    socket.on("connect", onConnect);

    // Listen for disconnection
    socket.on("disconnect", onDisconnect);

    // Establish socket connection
    socket.connect();
    onSocketStatusChange?.(socket.connected);

    // Cleanup when component unmounts
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.disconnect();
      onSocketStatusChange?.(false);
    };

  }, [onSocketStatusChange]);

  // Keep room membership separate from filter effects so typing in search doesn't leave/rejoin rooms.
  useEffect(()=>{
    if(!selectedEndpointId) return;

    const joinRoom=()=>{
      socket.emit("join:endpoint", selectedEndpointId);
    };

    joinRoom();
    socket.on("connect", joinRoom);
    return ()=>{
      socket.off("connect", joinRoom);
      socket.emit("leave:endpoint", selectedEndpointId);
    };
  }, [selectedEndpointId]);

  useEffect(() => {
    const handleEndpointCreated = (created: Endpoint) => {
      setEndpoints((prev) =>
        // Deduplicate against handleCreateEndpoint's optimistic HTTP 201 update.
        prev.some((ep) => ep.id === created.id) ? prev : [created, ...prev]
      );
    };

    const handleEndpointDeleted = ({ id }: { id: string }) => {
      setEndpoints((prev) => prev.filter((ep) => ep.id !== id));
      setSelectedEndpointId((prev) => (prev === id ? null : prev));
    };

    const handleEndpointUpdated = (updated: Endpoint) => {
      setEndpoints((prev) =>
        prev.map((ep) => (ep.id === updated.id ? updated : ep))
      );
    };

    socket.on("endpoint:created", handleEndpointCreated);
    socket.on("endpoint:deleted", handleEndpointDeleted);
    socket.on("endpoint:updated", handleEndpointUpdated);

    return () => {
      socket.off("endpoint:created", handleEndpointCreated);
      socket.off("endpoint:deleted", handleEndpointDeleted);
      socket.off("endpoint:updated", handleEndpointUpdated);
    };
  }, []);

  useEffect(() => {
    if (!selectedEndpointId) return;

    const handleRequestCaptured = (newRequest: CapturedRequest) => {
      if (newRequest.endpoint_id && newRequest.endpoint_id !== selectedEndpointId) {
        return;
      }

      if (!matchesActiveFilters(newRequest, methodFilter, debouncedSearch)) {
        return;
      }

      setRequests((prev) => {
        if (prev.some((req) => req.id === newRequest.id)) return prev;
        return sortOrder === "desc" ? [newRequest, ...prev] : [...prev, newRequest];
      });

      setNewRequestIds((prev) =>
        prev.includes(newRequest.id) ? prev : [...prev, newRequest.id]
      );
      const timer = setTimeout(() => {
        setNewRequestIds((prev) => prev.filter((id) => id !== newRequest.id));
      }, 1800);
      highlightTimersRef.current.push(timer);
    };

    const handleRequestDeleted = ({
      id,
      endpoint_id,
    }: {
      id: string;
      endpoint_id?: string;
    }) => {
      if (endpoint_id && endpoint_id !== selectedEndpointId) return;
      setRequests((prev) => prev.filter((req) => req.id !== id));
      setSelectedRequestId((prev) => (prev === id ? null : prev));
    };

    socket.on("request:captured", handleRequestCaptured);
    socket.on("request:deleted", handleRequestDeleted);

    return () => {
      socket.off("request:captured", handleRequestCaptured);
      socket.off("request:deleted", handleRequestDeleted);
    };
  }, [selectedEndpointId, methodFilter, debouncedSearch, sortOrder]);

  async function handleCreateEndpoint(name: string, signingSecret?: string) {
    try {
      setActionError(null);
      const created = await createEndpoint(name, signingSecret);
      setEndpoints((prev) =>
        // Deduplicate in case the Socket "endpoint:created" event arrives before this HTTP 201 resolves.
        prev.some((ep) => ep.id === created.id) ? prev : [created, ...prev]
      );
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

  async function handleUpdateEndpointSecret(id: string, signingSecret: string | null) {
    setActionError(null);
    const updated = await updateEndpointSecret(id, signingSecret);
    setEndpoints((prev) =>
      prev.map((ep) => (ep.id === updated.id ? updated : ep))
    );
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
            onUpdateSecret={handleUpdateEndpointSecret}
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
              placeholder="Search payload, query, or type..."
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
                const isNew = newRequestIds.includes(req.id);
                return (
                  <div
                    key={req.id}
                    onClick={() => setSelectedRequestId(req.id)}
                    className={`request-row ${isReqSelected ? "active" : ""} ${isNew ? "is-new" : ""}`}
                  >
                    <div className="request-row-top">
                      <span className={getMethodBadgeClass(req.method)}>
                        {req.method}
                      </span>
                      <span className="request-content-type">
                        {req.content_type}
                      </span>
                      {req.signature_status === "verified" && (
                        <span
                          className="sig-pill sig-pill-verified"
                          style={{ marginLeft: "auto" }}
                          title={req.signature_detail || "Signature verified"}
                        >
                          ✓ Verified
                        </span>
                      )}
                      {req.signature_status === "failed" && (
                        <span
                          className="sig-pill sig-pill-failed"
                          style={{ marginLeft: "auto" }}
                          title={req.signature_detail || "Invalid signature"}
                        >
                          ✕ Invalid
                        </span>
                      )}
                    </div>
                    <div className="request-time">
                      {formatDateTimeIST(req.received_at)}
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
