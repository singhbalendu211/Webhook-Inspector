import type { CapturedRequest } from "../types/webhook";
import { getMethodBadgeClass } from "../utils/httpMethod";

interface RequestDetailsProps {
  request: CapturedRequest | null;
}

const RequestDetails = ({ request }: RequestDetailsProps) => {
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
            {new Date(request.received_at).toLocaleString()}
          </div>
        </div>

        <div>
          <div className="meta-label">Request ID</div>
          <div className="meta-value">{request.id}</div>
        </div>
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
    </div>
  );
};

export default RequestDetails;
