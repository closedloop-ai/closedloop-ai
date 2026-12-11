import {
  readBoundedResponseText,
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";

const RESPONSE_MAX_BYTES = 512 * 1024;

export function sendSessionMeshCloudRequest(input: {
  apiOrigin: string;
  endpoint: string;
  body?: unknown;
  method: "POST" | "DELETE";
  timeoutMs: number;
  token: string;
  onUnauthorized: (token: string) => void;
  fetch?: typeof fetch;
}): Promise<Response> {
  const { body } = input;
  return sendSessionClApiRequest({
    apiOrigin: input.apiOrigin,
    path: input.endpoint,
    method: body === undefined ? "GET" : input.method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { "Content-Type": "application/json" },
    timeoutMs: input.timeoutMs,
    credential: {
      credentialKind: SessionRequestCredentialKind.AccessToken,
      token: input.token,
    },
    onUnauthorized: input.onUnauthorized,
    fetch: input.fetch,
  });
}

export async function readSessionMeshCloudJson(
  response: Response,
  isCurrent: () => boolean
): Promise<unknown> {
  const text = await readBoundedResponseText(response, RESPONSE_MAX_BYTES);
  if (text.truncated) {
    throw new Error("Session Mesh response too large");
  }
  const result: unknown = JSON.parse(text.text);
  if (!isCurrent()) {
    throw new Error("Session Mesh identity changed");
  }
  return unwrapApiEnvelope(result);
}
