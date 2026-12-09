import {
  type AppTelemetry,
  AppTelemetrySchema,
  DEAD_END_RETRY_ATTEMPT_MAX,
  type DeadEndPhase,
  DeadEndPhase as DeadEndPhaseValues,
  type DeadEndReason,
  type DeadEndRetryOutcome,
  type DeadEndState,
  type DeadEndTreatment,
  DeadEndTreatment as DeadEndTreatmentValues,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import type { Attributes } from "@opentelemetry/api";
import { recordRenderedDeadEnd } from "./dead-end-rate-record.js";

export const DEAD_END_EVENT_NAME = "dead_end.treatment";
export const DEAD_END_LOGGER_NAME = "closedloop-desktop-dead-end";

export type DesktopDeadEndEventInput = {
  treatment: DeadEndTreatment;
  phase: DeadEndPhase;
  state: DeadEndState;
  reason: DeadEndReason;
  retryOffered: boolean;
  retryAttempt: number;
  httpStatus?: number;
  retryOutcome?: DeadEndRetryOutcome;
};

export type DesktopDeadEndRecord = {
  name: string;
  attributes: AppTelemetry;
};

export function buildDeadEndRecord(
  input: DesktopDeadEndEventInput
): DesktopDeadEndRecord {
  const statusAttributes = isReportableHttpStatus(input.httpStatus)
    ? { [TelemetryAttribute.HttpResponseStatusCode]: input.httpStatus }
    : {};
  const outcomeAttributes =
    input.phase === DeadEndPhaseValues.RetrySettled && input.retryOutcome
      ? { [TelemetryAttribute.DeadEndRetryOutcome]: input.retryOutcome }
      : {};
  return {
    name: DEAD_END_EVENT_NAME,
    attributes: AppTelemetrySchema.parse({
      [TelemetryAttribute.DeadEndTreatment]: input.treatment,
      [TelemetryAttribute.DeadEndPhase]: input.phase,
      [TelemetryAttribute.DeadEndState]: input.state,
      [TelemetryAttribute.DeadEndReason]: input.reason,
      [TelemetryAttribute.DeadEndRetryOffered]: input.retryOffered,
      [TelemetryAttribute.DeadEndRetryAttempt]: clampRetryAttempt(
        input.retryAttempt
      ),
      ...statusAttributes,
      ...outcomeAttributes,
    }),
  };
}

export function withDeadEndOrganization(
  record: DesktopDeadEndRecord,
  organizationAttributes: Attributes
): DesktopDeadEndRecord {
  const organizationId =
    organizationAttributes[TelemetryAttribute.AppOrganizationId];
  if (typeof organizationId !== "string") {
    return record;
  }
  return {
    name: record.name,
    attributes: {
      ...record.attributes,
      [TelemetryAttribute.AppOrganizationId]: organizationId,
    },
  };
}

export function emitDeadEndRecord(
  input: DesktopDeadEndEventInput,
  emit: (record: DesktopDeadEndRecord) => void,
  organizationAttributes: Attributes
): void {
  try {
    emit(
      withDeadEndOrganization(buildDeadEndRecord(input), organizationAttributes)
    );
  } catch {}
}

function clampRetryAttempt(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(DEAD_END_RETRY_ATTEMPT_MAX, Math.max(0, Math.trunc(value)));
}

function isReportableHttpStatus(status: number | undefined): status is number {
  return (
    typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
  );
}

export function recordDeadEndRate(
  input: DesktopDeadEndEventInput & { readsCloud?: boolean }
): void {
  if (
    input.phase === DeadEndPhaseValues.Rendered &&
    input.readsCloud !== true &&
    COUNTS_TOWARD_SESSION_RATE[input.treatment]
  ) {
    recordRenderedDeadEnd();
  }
}

const COUNTS_TOWARD_SESSION_RATE: Record<DeadEndTreatment, boolean> = {
  [DeadEndTreatmentValues.SessionsListStalled]: true,
  [DeadEndTreatmentValues.SessionsListUnavailable]: true,
  [DeadEndTreatmentValues.SessionsListEmpty]: true,
  [DeadEndTreatmentValues.SessionDetailStalled]: true,
  [DeadEndTreatmentValues.SessionDetailNotFound]: true,
  [DeadEndTreatmentValues.SessionDetailUnavailable]: true,
  [DeadEndTreatmentValues.BranchesListUnavailable]: false,
  [DeadEndTreatmentValues.BranchesListEmpty]: false,
  [DeadEndTreatmentValues.Unknown]: false,
};
