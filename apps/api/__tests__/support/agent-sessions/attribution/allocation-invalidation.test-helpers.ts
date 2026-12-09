import type { AgentSessionUpsertTx } from "@/app/agent-sessions/service/records";

export function asUpsertTx(delegates: object): AgentSessionUpsertTx {
  return delegates as AgentSessionUpsertTx;
}
