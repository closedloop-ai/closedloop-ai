import {
  createRealtimeServerClient,
  parseRealtimeInternalConfig,
  type RealtimeServerClient,
} from "@repo/realtime-server/internal-client";
import { env, runsOnEcs } from "@/env";

export function realtimeServerClient(): RealtimeServerClient {
  cachedClient ??= createRealtimeServerClient({
    config: parseRealtimeInternalConfig({
      internalUrl: env.REALTIME_INTERNAL_URL,
      oidcAudience: env.REALTIME_INTERNAL_OIDC_AUDIENCE,
      stsRegion: runsOnEcs() ? env.AWS_REGION : undefined,
    }),
  });
  return cachedClient;
}

let cachedClient: RealtimeServerClient | undefined;
