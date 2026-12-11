import { z } from "zod";

export const SessionMeshAvoidanceAction = {
  Stop: "stop",
  Complete: "complete",
} as const;
export type SessionMeshAvoidanceAction =
  (typeof SessionMeshAvoidanceAction)[keyof typeof SessionMeshAvoidanceAction];

const evidence = z.string().trim().min(1).max(2000);
const agentId = z.string().trim().min(1).max(500);
export const sessionMeshAvoidanceValidator = z.discriminatedUnion("action", [
  z.object({
    action: z.literal(SessionMeshAvoidanceAction.Stop),
    agentId,
    messageId: z.string().uuid(),
    workScope: z.string().trim().min(1).max(200),
    completingAgentId: agentId,
    evidence,
  }),
  z.object({
    action: z.literal(SessionMeshAvoidanceAction.Complete),
    agentId,
    incidentId: z.string().uuid(),
    completingSessionId: z.string().uuid().optional(),
    outcomeMessageId: z.string().uuid(),
    estimatedConflictsPrevented: z
      .number()
      .int()
      .nonnegative()
      .max(10_000)
      .optional(),
    evidence,
  }),
]);
export type SessionMeshAvoidanceInput = z.infer<
  typeof sessionMeshAvoidanceValidator
>;
