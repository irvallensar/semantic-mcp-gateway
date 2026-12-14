export interface Telemetry {
  guardrail_passed: boolean;
  guardrail_latency_ms: number;
  guardrail_reason?: string | null;
  cache_hit: boolean;
  cache_similarity: number;
  cache_latency_ms: number;
  mcp_tools_registered: number;
  mcp_tools_selected: string[];
  mcp_schema_tokens_saved: number;
  mcp_token_reduction_pct: number;
  mcp_pruning_latency_ms: number;
  mcp_tool_called?: string | null;
  mcp_tool_args?: string | null;
  mcp_tool_output?: string | null;
  complexity_score: number;
  routing_decision: string;
  primary_model_attempted?: string | null;
  final_model_used?: string | null;
  circuit_breaker_tripped: boolean;
  fallback_reason?: string | null;
  inference_latency_ms: number;
  total_latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  simulated_cost_saved_usd: number;
}

export interface GatewayResponse {
  status: "success" | "blocked" | "error";
  output: string;
  telemetry: Telemetry;
}

export type GatewayErrorCode =
  | "EMPTY_PROMPT"
  | "PROMPT_TOO_LONG"
  | "OFFLINE"
  | "REQUEST_TIMEOUT"
  | "REQUEST_ABORTED"
  | "NETWORK_ERROR"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "ENDPOINT_NOT_FOUND"
  | "UPSTREAM_UNAVAILABLE"
  | "SERVER_ERROR"
  | "INVALID_RESPONSE"
  | "CIRCUIT_OPEN"
  | "GUARDRAIL_BLOCKED"
  | "HTTP_ERROR";

export interface StructuredToastError {
  id: number;
  code: GatewayErrorCode;
  title: string;
  message: string;
  hint?: string;
  httpStatus?: number;
  retryable: boolean;
  severity: "error" | "warning";
}

export const MAX_PROMPT_LENGTH = 8000;
export const REQUEST_TIMEOUT_MS = 30_000;

let nextToastId = 1;

export function createToastError(
  payload: Omit<StructuredToastError, "id">
): StructuredToastError {
  return { id: nextToastId++, ...payload };
}

export function validatePromptInput(
  prompt: string
): StructuredToastError | null {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) {
    return createToastError({
      code: "EMPTY_PROMPT",
      title: "Prompt Required",
      message: "Enter a prompt before executing the gateway pipeline.",
      hint: "Type a query in the Request Playground or pick one of the presets below.",
      retryable: false,
      severity: "warning",
    });
  }

  if (trimmed.length > MAX_PROMPT_LENGTH) {
    return createToastError({
      code: "PROMPT_TOO_LONG",
      title: "Prompt Exceeds Character Limit",
      message: `Your prompt is ${trimmed.length.toLocaleString()} characters, exceeding the ${MAX_PROMPT_LENGTH.toLocaleString()}-character limit.`,
      hint: "Trim the prompt down and retry. Your current text remains saved locally.",
      retryable: false,
      severity: "warning",
    });
  }

  return null;
}

export function isGatewayResponse(value: unknown): value is GatewayResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (
    candidate.status !== "success" &&
    candidate.status !== "blocked" &&
    candidate.status !== "error"
  ) {
    return false;
  }
  if (typeof candidate.output !== "string") return false;
  if (!candidate.telemetry || typeof candidate.telemetry !== "object") {
    return false;
  }

  const t = candidate.telemetry as Record<string, unknown>;
  return (
    typeof t.guardrail_passed === "boolean" &&
    typeof t.routing_decision === "string" &&
    typeof t.total_latency_ms === "number" &&
    typeof t.simulated_cost_saved_usd === "number"
  );
}

interface ParsedBackendError {
  error_code?: string;
  message?: string;
  detail?: unknown;
  details?: Array<{ field?: string; message?: string }>;
}

function extractBackendMessage(bodyText: string): ParsedBackendError | null {
  if (!bodyText.trim()) return null;
  try {
    const parsed = JSON.parse(bodyText) as ParsedBackendError;
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function formatFastApiDetail(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim()) {
    return detail.trim();
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const parts = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const rec = item as { loc?: unknown[]; msg?: string };
          const loc = Array.isArray(rec.loc)
            ? rec.loc.filter((p) => p !== "body").join(".")
            : "";
          const msg = rec.msg || "Invalid value";
          return loc ? `${loc}: ${msg}` : msg;
        }
        return "";
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join("; ");
  }
  return null;
}

export function parseHttpError(
  status: number,
  statusText: string,
  contentType: string,
  bodyText: string
): StructuredToastError {
  const parsed = contentType.includes("application/json")
    ? extractBackendMessage(bodyText)
    : null;
  const detailText =
    parsed?.message ||
    formatFastApiDetail(parsed?.detail) ||
    (bodyText.trim() ? bodyText.trim().slice(0, 180) : "");

  if (status === 400 || status === 422) {
    return createToastError({
      code: "VALIDATION_ERROR",
      title: `Request Validation Failed (HTTP ${status})`,
      message:
        detailText ||
        "The gateway rejected the request payload due to invalid input fields.",
      hint: "Review your prompt and toggle values, then retry. Your inputs have been preserved.",
      httpStatus: status,
      retryable: false,
      severity: "warning",
    });
  }

  if (status === 404) {
    return createToastError({
      code: "ENDPOINT_NOT_FOUND",
      title: "Gateway Endpoint Not Found (HTTP 404)",
      message: "POST /api/execute returned 404 Not Found.",
      hint: "If running locally, verify the FastAPI backend is running on port 8000 (`python -m uvicorn api.index:app --reload`).",
      httpStatus: status,
      retryable: true,
      severity: "error",
    });
  }

  if (status === 429) {
    return createToastError({
      code: "RATE_LIMITED",
      title: "Rate Limit Exceeded (HTTP 429)",
      message:
        detailText ||
        "Too many requests were sent to the gateway or upstream provider.",
      hint: "Wait a few seconds before retrying, or keep Semantic Cache Lookup enabled.",
      httpStatus: status,
      retryable: true,
      severity: "warning",
    });
  }

  if (status === 502 || status === 503 || status === 504) {
    const isProxyDown =
      !contentType.includes("application/json") &&
      (status === 502 || status === 503 || status === 504);
    return createToastError({
      code: "UPSTREAM_UNAVAILABLE",
      title: `Gateway Unavailable (HTTP ${status})`,
      message:
        detailText ||
        `The backend returned HTTP ${status}${statusText ? ` ${statusText}` : ""} while routing your request.`,
      hint: isProxyDown
        ? "If running locally, verify FastAPI is listening on 127.0.0.1:8000. In production, the serverless function may be cold-starting or timed out."
        : "Retry the request or toggle 'Simulate Primary API Outage' off.",
      httpStatus: status,
      retryable: true,
      severity: "error",
    });
  }

  if (status >= 500) {
    const isNonJsonProxyFailure = !contentType.includes("application/json");
    return createToastError({
      code: isNonJsonProxyFailure ? "UPSTREAM_UNAVAILABLE" : "SERVER_ERROR",
      title: isNonJsonProxyFailure
        ? `Gateway Backend Unreachable (HTTP ${status})`
        : `Backend Runtime Error (HTTP ${status})`,
      message: isNonJsonProxyFailure
        ? `POST /api/execute returned a non-JSON HTTP ${status} response (${detailText || statusText || "empty body"}).`
        : detailText ||
          `The FastAPI backend encountered an unhandled HTTP ${status} error.`,
      hint: isNonJsonProxyFailure
        ? "If running locally, verify FastAPI is running on port 8000 (`python -m uvicorn api.index:app --reload`). In production, check Vercel serverless logs."
        : "Check backend logs and API keys (GROQ_API_KEY / GEMINI_API_KEY), then retry.",
      httpStatus: status,
      retryable: true,
      severity: "error",
    });
  }

  return createToastError({
    code: "HTTP_ERROR",
    title: `Unexpected HTTP ${status}${statusText ? ` (${statusText})` : ""}`,
    message:
      detailText || `Request to /api/execute failed with status code ${status}.`,
    hint: "Your form inputs are preserved — retry or inspect the network response.",
    httpStatus: status,
    retryable: status >= 500 || status === 408,
    severity: "error",
  });
}

export function parseFetchError(
  err: unknown,
  options: { isTimeout: boolean; isOffline: boolean; isUserAbort: boolean }
): StructuredToastError {
  if (options.isUserAbort) {
    return createToastError({
      code: "REQUEST_ABORTED",
      title: "Request Cancelled",
      message: "The in-flight gateway request was cancelled before completion.",
      hint: "Your prompt and toggle settings are intact whenever you are ready to run again.",
      retryable: true,
      severity: "warning",
    });
  }

  if (options.isTimeout) {
    return createToastError({
      code: "REQUEST_TIMEOUT",
      title: `Gateway Timed Out (${REQUEST_TIMEOUT_MS / 1000}s)`,
      message: `No response was received from /api/execute within ${REQUEST_TIMEOUT_MS / 1000} seconds.`,
      hint: "Upstream LLM inference or fallback chaining took too long. Retry or simplify the prompt.",
      retryable: true,
      severity: "error",
    });
  }

  if (options.isOffline) {
    return createToastError({
      code: "OFFLINE",
      title: "Browser Offline",
      message: "Cannot reach /api/execute because your network connection is offline.",
      hint: "Your prompt and settings are saved locally — reconnect to the internet and click Retry.",
      retryable: true,
      severity: "error",
    });
  }

  if (err instanceof TypeError) {
    return createToastError({
      code: "NETWORK_ERROR",
      title: "Gateway Backend Unreachable",
      message: `Network error calling /api/execute: ${err.message}`,
      hint: "Verify your connection. If running locally, make sure FastAPI (`python -m uvicorn api.index:app --reload`) is running on port 8000.",
      retryable: true,
      severity: "error",
    });
  }

  if (err instanceof Error) {
    return createToastError({
      code: "NETWORK_ERROR",
      title: `Request Failed (${err.name})`,
      message: err.message || "The fetch request terminated with an empty error.",
      hint: "Your inputs remain saved locally. Retry the request to try again.",
      retryable: true,
      severity: "error",
    });
  }

  return createToastError({
    code: "NETWORK_ERROR",
    title: "Request Failed (Non-Error Rejection)",
    message: `Unexpected rejection value: ${String(err)}`,
    hint: "Your inputs remain saved locally. Retry the request.",
    retryable: true,
    severity: "error",
  });
}

export function buildResponseAlert(
  resp: GatewayResponse
): StructuredToastError | null {
  if (resp.status === "blocked") {
    return createToastError({
      code: "GUARDRAIL_BLOCKED",
      title: "Blocked by Pre-Flight Guardrail",
      message:
        resp.telemetry.guardrail_reason ||
        resp.output ||
        "Security guardrail intercepted this request before LLM execution.",
      hint: "Remove restricted patterns (LFI paths, destructive SQL, secret reads, or prompt overrides) and try again.",
      retryable: false,
      severity: "warning",
    });
  }

  if (resp.status === "error") {
    return createToastError({
      code: "CIRCUIT_OPEN",
      title: "Upstream Providers Unavailable (Circuit Open)",
      message:
        resp.telemetry.fallback_reason ||
        resp.output ||
        "Primary and all fallback LLM providers failed to respond.",
      hint: "Disable 'Simulate Primary API Outage' if enabled, or verify GROQ_API_KEY / GEMINI_API_KEY.",
      retryable: true,
      severity: "error",
    });
  }

  return null;
}
