import {
  DeadEndPhase,
  DeadEndReason,
  DeadEndRetryOutcome,
  DeadEndState,
  DeadEndTreatment,
} from "@closedloop-ai/telemetry-contract/app";
import { z } from "zod";
import {
  DeadEndFlowPhase,
  DeadEndFlowReason,
  DeadEndFlowRetryOutcome,
  DeadEndFlowState,
  DeadEndFlowTreatment,
  type DeadEndRenderedTelemetryPayload,
  type DeadEndSettledTelemetryPayload,
} from "../../shared/dead-end-telemetry-contract.js";
import {
  type DesktopDeadEndEventInput,
  recordDeadEndRate,
} from "./app-otel-runtime-dead-end.js";

export const DEAD_END_TELEMETRY_MAX_RECORDS = 512;

const deadEndCauseShape = {
  treatment: z.enum(DeadEndTreatment),
  state: z.enum(DeadEndState),
  reason: z.enum(DeadEndReason),
  retryOffered: z.boolean(),
  retryAttempt: z.number().int().min(0),
  httpStatus: z.number().int().min(100).max(599).optional(),
};

const deadEndRenderedPayloadSchema = z.strictObject({
  ...deadEndCauseShape,
  phase: z.literal([DeadEndPhase.Rendered, DeadEndPhase.RetryAttempted]),
  retryOutcome: z.undefined().optional(),
  readsCloud: z.boolean().optional(),
} satisfies Record<keyof DeadEndRenderedTelemetryPayload, z.ZodType>);

const deadEndSettledPayloadSchema = z.strictObject({
  ...deadEndCauseShape,
  phase: z.literal(DeadEndPhase.RetrySettled),
  retryOutcome: z.enum(DeadEndRetryOutcome),
} satisfies Record<keyof DeadEndSettledTelemetryPayload, z.ZodType>);

const deadEndTelemetryPayloadSchema = z.discriminatedUnion("phase", [
  deadEndRenderedPayloadSchema,
  deadEndSettledPayloadSchema,
]);

export type DeadEndTelemetryRecorder = {
  record: (payload: unknown) => boolean;
};

export type DeadEndTelemetryDeps = {
  emit: (input: DesktopDeadEndEventInput) => boolean;
  maxRecords?: number;
};

export function createDeadEndTelemetryRecorder(
  deps: DeadEndTelemetryDeps
): DeadEndTelemetryRecorder {
  const maxRecords = deps.maxRecords ?? DEAD_END_TELEMETRY_MAX_RECORDS;
  let emitted = 0;
  return {
    record(payload) {
      const parsed = deadEndTelemetryPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        return false;
      }
      recordDeadEndRate(parsed.data);
      if (emitted >= maxRecords) {
        return false;
      }
      const delivered = deps.emit(parsed.data);
      if (!delivered) {
        return false;
      }
      emitted += 1;
      return true;
    },
  };
}

export const DEAD_END_RENDERER_VALUE_SETS = {
  treatment: [DeadEndFlowTreatment, DeadEndTreatment],
  phase: [DeadEndFlowPhase, DeadEndPhase],
  state: [DeadEndFlowState, DeadEndState],
  reason: [DeadEndFlowReason, DeadEndReason],
  retryOutcome: [DeadEndFlowRetryOutcome, DeadEndRetryOutcome],
} as const;
