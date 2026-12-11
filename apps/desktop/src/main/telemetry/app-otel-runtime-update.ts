import {
  type AppTelemetry,
  AppTelemetrySchema,
  UpdateEvent,
  type UpdateFailureReason,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";

export const UPDATE_LIFECYCLE_EVENT_NAME = "update.lifecycle";
export const UPDATE_LIFECYCLE_LOGGER_NAME = "closedloop-desktop-update";

export type DesktopUpdateEventInput = {
  event: UpdateEvent;
  fromVersion: string;
  toVersion?: string;
  failureReason?: UpdateFailureReason;
  bootAttempts?: number;
  currentVersionAgeDays?: number;
};

export type DesktopUpdateRecord = {
  name: string;
  attributes: AppTelemetry;
};

export function buildUpdateLifecycleRecord(
  input: DesktopUpdateEventInput
): DesktopUpdateRecord {
  const attributes: AppTelemetry = {
    [TelemetryAttribute.UpdateEvent]: input.event,
    [TelemetryAttribute.UpdateFromVersion]: input.fromVersion,
  };
  if (input.toVersion !== undefined) {
    attributes[TelemetryAttribute.UpdateToVersion] = input.toVersion;
  }
  if (input.failureReason !== undefined) {
    attributes[TelemetryAttribute.UpdateFailureReason] = input.failureReason;
  }
  if (input.bootAttempts !== undefined) {
    attributes[TelemetryAttribute.UpdateBootAttempts] = input.bootAttempts;
  }
  if (input.currentVersionAgeDays !== undefined) {
    attributes[TelemetryAttribute.UpdateCurrentVersionAgeDays] =
      input.currentVersionAgeDays;
  }
  return {
    name: UPDATE_LIFECYCLE_EVENT_NAME,
    attributes: AppTelemetrySchema.parse(attributes),
  };
}

export function isPostRestartUpdateEvent(event: UpdateEvent): boolean {
  return (
    event === UpdateEvent.RestartedOnNewVersion ||
    event === UpdateEvent.RestartFailed
  );
}
