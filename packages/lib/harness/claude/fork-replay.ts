import { asRecord, stringValue } from "../parser-utils";

export function isForkReplayedRecord(record: Record<string, unknown>): boolean {
  return forkParentSessionId(record) !== null;
}

export function forkParentSessionId(
  record: Record<string, unknown>
): string | null {
  const forkedFrom = asRecord(record.forkedFrom);
  const sessionId = stringValue(forkedFrom.sessionId);
  return sessionId && stringValue(forkedFrom.messageUuid) ? sessionId : null;
}

export type ClaudeLineageReplay = {
  parentSessionId: string | null;
  entryUuids: ReadonlySet<string>;
};

export function isLineageReplayedRecord(
  record: Record<string, unknown>,
  lineage: ClaudeLineageReplay | null
): boolean {
  const uuid = stringValue(record.uuid);
  return lineage !== null && uuid !== null && lineage.entryUuids.has(uuid);
}
