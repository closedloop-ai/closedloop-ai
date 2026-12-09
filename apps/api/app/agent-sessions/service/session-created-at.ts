import { ArtifactType } from "@repo/api/src/types/artifact";
import type { AgentSessionUpsertTx } from "./records";

export const EARLIEST_PLAUSIBLE_CREATED_AT_MS = Date.UTC(2015, 0, 1);

export type IncomingSessionCreatedAt = {
  createdAt: Date | null;
  dropped: boolean;
};

export function resolveIncomingSessionCreatedAt(
  raw: string | undefined,
  syncTimestamp: Date
): IncomingSessionCreatedAt {
  if (raw === undefined) {
    return { createdAt: null, dropped: false };
  }
  const ms = Date.parse(raw);
  if (
    Number.isFinite(ms) &&
    ms > EARLIEST_PLAUSIBLE_CREATED_AT_MS &&
    ms <= syncTimestamp.getTime()
  ) {
    return { createdAt: new Date(ms), dropped: false };
  }
  return { createdAt: null, dropped: true };
}

export async function lowerSessionCreatedAt(
  tx: AgentSessionUpsertTx,
  row: Readonly<{
    organizationId: string;
    artifactId: string;
    incoming: Date | null;
    committed: Date;
  }>
): Promise<void> {
  if (row.incoming === null || row.committed <= row.incoming) {
    return;
  }
  await tx.artifact.updateMany({
    where: {
      organizationId: row.organizationId,
      id: row.artifactId,
      type: ArtifactType.Session,
      createdAt: { gt: row.incoming },
    },
    data: { createdAt: row.incoming },
  });
}
