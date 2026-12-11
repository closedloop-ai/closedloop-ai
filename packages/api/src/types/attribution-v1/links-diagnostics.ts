import { z } from "zod";
import {
  attributionCount,
  attributionId,
  protocolVersion,
} from "./primitives.ts";
import { diagnostic } from "./result.ts";

export const LaunchOutcome = {
  Confirmed: "confirmed",
  Unresolved: "unresolved",
} as const;
export const confirmedLaunchReadV1 = z.discriminatedUnion("outcome", [
  z.object({
    protocolVersion,
    outcome: z.literal(LaunchOutcome.Confirmed),
    claimId: attributionId,
    parentSessionId: attributionId,
    childSessionId: attributionId,
    direction: z.literal("parentToChild"),
  }),
  z.object({
    protocolVersion,
    outcome: z.literal(LaunchOutcome.Unresolved),
    claimId: attributionId,
  }),
]);
export type ConfirmedLaunchReadV1 = z.infer<typeof confirmedLaunchReadV1>;

export const DiagnosticsScope = {
  OwnSessions: "ownSessions",
  Aggregate: "aggregate",
} as const;
export const attributionDiagnosticsReadV1 = z.discriminatedUnion("scope", [
  z.strictObject({
    protocolVersion,
    scope: z.literal(DiagnosticsScope.OwnSessions),
    sessions: z.array(
      z.strictObject({ sessionId: attributionId, counts: z.array(diagnostic) })
    ),
    nextCursor: attributionId.optional(),
  }),
  z.strictObject({
    protocolVersion,
    scope: z.literal(DiagnosticsScope.Aggregate),
    sessionCount: attributionCount,
    counts: z.array(diagnostic),
  }),
]);
export type AttributionDiagnosticsReadV1 = z.infer<
  typeof attributionDiagnosticsReadV1
>;
