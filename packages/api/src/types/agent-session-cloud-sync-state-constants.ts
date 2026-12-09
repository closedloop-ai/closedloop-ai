export const AgentSessionCloudSyncState = {
  Pending: "pending",
  Synced: "synced",
  DeadLetter: "dead_letter",
  Abandoned: "abandoned",
} as const;
export type AgentSessionCloudSyncState =
  (typeof AgentSessionCloudSyncState)[keyof typeof AgentSessionCloudSyncState];

export type DeadLetteredCloudSyncState =
  | typeof AgentSessionCloudSyncState.DeadLetter
  | typeof AgentSessionCloudSyncState.Abandoned;

export const agentSessionCloudSyncStateValues = Object.values(
  AgentSessionCloudSyncState
) as [AgentSessionCloudSyncState, ...AgentSessionCloudSyncState[]];

export function isAgentSessionCloudSyncState(
  value: unknown
): value is AgentSessionCloudSyncState {
  return (
    typeof value === "string" &&
    (agentSessionCloudSyncStateValues as readonly string[]).includes(value)
  );
}

function assertCloudSyncStateKeysCovered(
  _covered: Record<AgentSessionCloudSyncState, true>
): void {}
assertCloudSyncStateKeysCovered({
  pending: true,
  synced: true,
  dead_letter: true,
  abandoned: true,
});
