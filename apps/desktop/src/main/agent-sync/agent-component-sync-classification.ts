import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { DesktopComponentsSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import {
  COMPONENT_INVENTORY_ROUTE_PROFILE,
  classifySyncFailure,
  SyncFailureClass,
} from "../../shared/sync-failure-classification.js";
import { ComponentSyncSendOutcome } from "./agent-component-sync-dead-letter.js";
import { syncReasonForHttpStatus } from "./sync-lane-cloud-health.js";

const SEND_OUTCOME_BY_FAILURE_CLASS: Record<
  SyncFailureClass,
  ComponentSyncSendOutcome
> = {
  [SyncFailureClass.Environmental]: ComponentSyncSendOutcome.LaneFailure,
  [SyncFailureClass.Item]: ComponentSyncSendOutcome.BatchRejected,
  [SyncFailureClass.ProtocolAbsent]: ComponentSyncSendOutcome.LaneFailure,
};

export function classifyComponentSyncHttpStatus(
  status: number,
  code?: string
): ComponentSyncSendOutcome {
  if (status >= 200 && status < 300) {
    return ComponentSyncSendOutcome.Accepted;
  }
  return SEND_OUTCOME_BY_FAILURE_CLASS[
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, status, code)
  ];
}

const SYNC_REASON_BY_ERROR_CODE: ReadonlyMap<string, SyncReason> = new Map([
  [
    DesktopComponentsSyncRestErrorCode.SchemaVersionUnsupported,
    SyncReason.ProtocolUnsupported,
  ],
]);

export function componentSyncReasonFor(
  status: number,
  code?: string
): SyncReason {
  const coded =
    code === undefined ? undefined : SYNC_REASON_BY_ERROR_CODE.get(code);
  return coded ?? syncReasonForHttpStatus(status);
}
