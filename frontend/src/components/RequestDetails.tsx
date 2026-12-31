import { useEffect, useState, type FormEvent } from "react";
import type { CapturedRequest, WebhookReplay } from "../types/webhook";
import { getMethodBadgeClass } from "../utils/httpMethod";
import { getRequestReplays, replayRequest } from "../api/webhookApi";
import { formatDateTimeIST } from "../utils/dateTime";
import { socket } from "../lib/socket";

interface RequestDetailsProps {
  request: CapturedRequest | null;
}

const RequestDetails = ({ request }: RequestDetailsProps) => {
 
  const [destinationUrl, setDestinationUrl] = useState(""); 
  const [reSignSecret, setReSignSecret] = useState("");
  const [isReplaying, setIsReplaying] = useState(false); 
  const [replayError, setReplayError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string; } | null>(null);
  const [replays, setReplays] = useState<WebhookReplay[]>([]);
  const [isLoadingReplays, setIsLoadingReplays] = useState(false);

  useEffect(() => {
  if (!toast) return;
  const timer = setTimeout(() => setToast(null), 4000);
  return () => clearTimeout(timer);
  }, [toast]);

  useEffect(()=>{
    
      setReplayError(null);

      if(!request?.id){
        setReplays([]);
        return;
      }
      const requestId = request.id;
      async function loadReplays() {
      setIsLoadingReplays(true);
      try {
        const result= await getRequestReplays(requestId);
        setReplays(result);
      } catch (error) {
        setReplayError("Failed to fetch replays.");
      }finally{
        setIsLoadingReplays(false);
      }
    }
    loadReplays();
  }, [request?.id])

  useEffect(() => {
    if (!request?.id) return;

    const handleReplayCreated = (newReplay: WebhookReplay) => {
      if (newReplay.request_id !== request.id) return;

      setReplays((prev) => {
        if (prev.some((r) => r.id === newReplay.id)) return prev;
        return [newReplay, ...prev];
      });
    };

    socket.on("replay:created", handleReplayCreated);
    return () => {
      socket.off("replay:created", handleReplayCreated);
    };
  }, [request?.id]);

  async function handleReplay(e: FormEvent<HTMLFormElement>){
    e.preventDefault();
    if (!request) return;
    const trimmed = destinationUrl.trim();
    if(!trimmed){
      setReplayError("Destination URL is required");
      return;
    }
    setIsReplaying(true);
    setReplayError(null);

    const requestId = request.id;
    const trimmedReSign = reSignSecret.trim();
    try{
      const newReplay = await replayRequest(
        requestId,
        trimmed,
        trimmedReSign || undefined
      );
      setReplays((prev) =>
        // Deduplicate in case the Socket "replay:created" event arrives before this HTTP 201 resolves.
        prev.some((r) => r.id === newReplay.id) ? prev : [newReplay, ...prev]
      );

     if (newReplay.status === "success") {
      setToast({
        type: "success",
        message: `Replay succeeded (${newReplay.response_status} in ${newReplay.duration_ms}ms)`,
      });
      } else {
        setToast({
          type: "error",
          message:
            newReplay.error_message ||
            `Replay failed (HTTP ${newReplay.response_status ?? "ERR"})`,
        });
      }

    }catch(err){
      const msg = err instanceof Error ? err.message : "Replay failed";
      setReplayError(msg);
      setToast({ type: "error", message: msg });
    }finally{
      setIsReplaying(false);
    }
  }


   if (!request) {
    return (
      <div className="state-box">
        Select a captured request from the middle panel to inspect its headers, query
        parameters, and payload.
      </div>
    );
  }
  return (
    <div className="inspector-card">
      <div className="inspector-summary">
        <div>
          <div className="meta-label">Method</div>
          <div>
            <span className={getMethodBadgeClass(request.method)}>
              {request.method}
            </span>
          </div>
        </div>

        <div>
          <div className="meta-label">Content Type</div>
          <div className="meta-value">{request.content_type}</div>
        </div>

        <div>
          <div className="meta-label">Received At</div>
          <div className="meta-value">
            {formatDateTimeIST(request.received_at)}
          </div>
        </div>

        <div>
          <div className="meta-label">Request ID</div>
          <div className="meta-value">{request.id}</div>
        </div>

        <div>
          <div className="meta-label">Signature</div>
          <div>
            {request.signature_status === "verified" ? (
              <span className="sig-pill sig-pill-verified">✓ Verified</span>
            ) : request.signature_status === "failed" ? (
              <span className="sig-pill sig-pill-failed">✕ Invalid</span>
            ) : (
              <span className="sig-pill sig-pill-none">Unsigned</span>
            )}
          </div>
          {request.signature_detail && (
            <div className="meta-value" style={{ marginTop: "4px", fontSize: "11.5px", color: "var(--text-muted)" }}>
              {request.signature_detail}
            </div>
          )}
        </div>
      </div>

      <div>
        <h4 className="code-section-title">Replay Request</h4>

        <form onSubmit={handleReplay} autoComplete="off">
          <div className="create-form-row">
            <input
              type="text"
              name="replay-destination-url"
              autoComplete="off"
              className="form-input"
              placeholder="https://api.yourapp.com/webhooks"
              value={destinationUrl}
              onChange={(e) => {
                setDestinationUrl(e.target.value);
                if (replayError) setReplayError(null);
              }}
            />

            <button type="submit" className="btn-primary" disabled={isReplaying}>
              {isReplaying ? "Replaying..." : "Replay Request"}
            </button>
          </div>

          <input
            type="password"
            name="replay-resign-secret"
            autoComplete="new-password"
            className="form-input form-input-secondary"
            placeholder="Test re-sign secret (optional — stamps fresh timestamp)"
            value={reSignSecret}
            onChange={(e) => setReSignSecret(e.target.value)}
          />
          <p className="replay-hint">
            Delayed replays fail strict 5m timestamp checks unless re-signed with your test secret.
          </p>
        </form>
        
        {replayError && (
          <div className="state-error" style={{ marginTop: "8px" }}>
            {replayError}
          </div>
        )}
     </div>

      <div>
        <h4 className="code-section-title">Query Parameters</h4>
        <pre className="code-block">
          {JSON.stringify(request.query_params, null, 2)}
        </pre>
      </div>

      <div>
        <h4 className="code-section-title">Headers</h4>
        <pre className="code-block">
          {JSON.stringify(request.headers, null, 2)}
        </pre>
      </div>

      <div>
        <h4 className="code-section-title">Body</h4>
        <pre className="code-block">
          {typeof request.body === "string"
            ? request.body
            : JSON.stringify(request.body, null, 2)}
        </pre>
      </div>

      <div>
          <h4 className="code-section-title">
            Replay History ({replays.length})
          </h4>

          {isLoadingReplays ? (
            <div className="state-box">Loading replay history...</div>
          ) : replays.length === 0 ? (
            <div className="state-box">No replays yet for this request.</div>
          ) : (
            <div className="card-stack">
              {replays.map((replay) => (
                <div key={replay.id} className="endpoint-card" style={{ cursor: "default" }}>
                  <div className="endpoint-card-top">
                    <span
                      className={
                        replay.status === "success"
                          ? "method-badge method-post"
                          : "method-badge method-delete"
                      }
                    >
                      {replay.status.toUpperCase()} {replay.response_status ?? "ERR"}
                    </span>
                    <span className="request-time" style={{ marginTop: 0 }}>
                      {replay.duration_ms} ms · {formatDateTimeIST(replay.replayed_at)}
                    </span>
                  </div>

                  <code className="endpoint-slug">{replay.destination_url}</code>

                  {replay.error_message && (
                    <p className="form-error">{replay.error_message}</p>
                  )}

                  {replay.response_body && (
                    <pre className="code-block" style={{ marginTop: "10px", maxHeight: "180px" }}>
                      {replay.response_body}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {toast && (
          <div className={`toast ${toast.type === "success" ? "toast-success" : "toast-error"}`}>
            <span>{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={() => setToast(null)}
              aria-label="Close notification"
            >
              ×
            </button>
          </div>
        )}
    </div>
  );
};

export default RequestDetails;
