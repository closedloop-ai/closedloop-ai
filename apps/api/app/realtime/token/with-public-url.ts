import type { IssuedRealtimeToken } from "@repo/realtime-contract/protocol";

export function withPublicUrl(
  issued: IssuedRealtimeToken,
  url: string | undefined
): IssuedRealtimeToken {
  return url === undefined ? issued : { ...issued, url };
}
