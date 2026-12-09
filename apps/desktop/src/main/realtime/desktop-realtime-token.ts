import {
  type IssuedRealtimeToken,
  issuedRealtimeTokenSchema,
  REALTIME_TOKEN_PATH,
} from "@repo/realtime-contract/protocol";
import {
  SessionRequestCredentialKind,
  sendSessionClApiRequest,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";

export type DesktopRealtimeTokenDeps = {
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string;
  onUnauthorized: (rejectedToken: string) => void;
  fetch?: typeof fetch;
};

export async function fetchDesktopRealtimeToken(
  deps: DesktopRealtimeTokenDeps
): Promise<IssuedRealtimeToken> {
  const token = await deps.getAccessToken();
  if (token === null) {
    throw new Error("Realtime token needs a signed-in desktop session");
  }
  const response = await sendSessionClApiRequest({
    apiOrigin: deps.getApiOrigin(),
    path: REALTIME_TOKEN_PATH,
    method: "POST",
    credential: {
      token,
      credentialKind: SessionRequestCredentialKind.AccessToken,
    },
    timeoutMs: REALTIME_TOKEN_TIMEOUT_MS,
    onUnauthorized: deps.onUnauthorized,
    fetch: deps.fetch,
  });
  if (!response.ok) {
    throw new Error(`Realtime token request failed: HTTP ${response.status}`);
  }
  return issuedRealtimeTokenSchema.parse(
    unwrapApiEnvelope(await response.json())
  );
}

const REALTIME_TOKEN_TIMEOUT_MS = 15_000;
