import { log } from "@repo/observability/log";
import {
  REVOCATION_RETENTION_MS,
  type Revocation,
  revocationSchema,
} from "@repo/realtime-contract/revocations";

export type RevocationLogClient = {
  zadd(key: string, score: number, member: string): Promise<unknown>;
  zremrangebyscore(key: string, min: string, max: number): Promise<unknown>;
  pexpire(key: string, milliseconds: number): Promise<unknown>;
  zrangebyscore(key: string, min: number, max: string): Promise<string[]>;
};

export const REVOCATION_LOG_KEY = "rt:revocations";

export async function appendRevocation(
  client: RevocationLogClient,
  revocation: Revocation
): Promise<void> {
  await Promise.all([
    client.zadd(REVOCATION_LOG_KEY, revocation.at, JSON.stringify(revocation)),
    client.zremrangebyscore(
      REVOCATION_LOG_KEY,
      "-inf",
      revocation.at - REVOCATION_RETENTION_MS
    ),
    client.pexpire(REVOCATION_LOG_KEY, REVOCATION_RETENTION_MS),
  ]);
}

export async function readRevocations(
  client: RevocationLogClient,
  now: number
): Promise<Revocation[]> {
  const members = await client.zrangebyscore(
    REVOCATION_LOG_KEY,
    now - REVOCATION_RETENTION_MS,
    "+inf"
  );
  const revocations: Revocation[] = [];
  for (const member of members) {
    const parsed = revocationSchema.safeParse(parseJson(member));
    if (parsed.success) {
      revocations.push(parsed.data);
    } else {
      log.warn("Realtime revocation log entry dropped", {
        event: REVOCATION_DROPPED_EVENT,
        bytes: Buffer.byteLength(member, "utf8"),
      });
    }
  }
  return revocations;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export const REVOCATION_DROPPED_EVENT = "realtime.revocation_dropped";
