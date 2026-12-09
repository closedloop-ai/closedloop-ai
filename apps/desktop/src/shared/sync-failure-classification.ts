import { DesktopAgentSessionsSyncErrorCode } from "@repo/api/src/types/agent-session";
import { DesktopComponentsSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import { SyncLaneId } from "./sync-burndown-contract.js";

export const SyncFailureClass = {
  Environmental: "ENVIRONMENTAL",
  Item: "ITEM",
  ProtocolAbsent: "PROTOCOL-ABSENT",
} as const;
export type SyncFailureClass =
  (typeof SyncFailureClass)[keyof typeof SyncFailureClass];

export type AppendixAStatus =
  | 400
  | 401
  | 403
  | 404
  | 408
  | 409
  | 410
  | 413
  | 422
  | 429
  | 500
  | 501
  | 502
  | 503
  | 504;

const APPENDIX_A_DEFAULT: Record<AppendixAStatus, SyncFailureClass> = {
  400: SyncFailureClass.Item,
  401: SyncFailureClass.Environmental,
  403: SyncFailureClass.Environmental,
  404: SyncFailureClass.Environmental,
  408: SyncFailureClass.Environmental,
  409: SyncFailureClass.Environmental,
  410: SyncFailureClass.Environmental,
  413: SyncFailureClass.Item,
  422: SyncFailureClass.Item,
  429: SyncFailureClass.Environmental,
  500: SyncFailureClass.Environmental,
  501: SyncFailureClass.ProtocolAbsent,
  502: SyncFailureClass.Environmental,
  503: SyncFailureClass.Environmental,
  504: SyncFailureClass.Environmental,
};

const APPENDIX_A_DEFAULT_BY_STATUS: ReadonlyMap<number, SyncFailureClass> =
  new Map(
    Object.entries(APPENDIX_A_DEFAULT).map(([status, failureClass]) => [
      Number(status),
      failureClass,
    ])
  );

export type StatusDeviation = {
  readonly class: SyncFailureClass;
  readonly because: string;
  readonly resolvedBy: string;
};

export type RouteProfile = {
  readonly lane: SyncLaneId;
  readonly codes?: ReadonlyMap<string, SyncFailureClass>;
  readonly statusDeviations: ReadonlyMap<number, StatusDeviation>;
};

export const COMPONENT_INVENTORY_ROUTE_PROFILE: RouteProfile = {
  lane: SyncLaneId.ComponentInventory,
  codes: new Map([
    [
      DesktopComponentsSyncRestErrorCode.SchemaVersionUnsupported,
      SyncFailureClass.Environmental,
    ],
    [
      DesktopComponentsSyncRestErrorCode.ValidationFailed,
      SyncFailureClass.Item,
    ],
  ]),
  statusDeviations: new Map([
    [
      400,
      {
        class: SyncFailureClass.Environmental,
        because:
          "A COMPATIBILITY RESIDUAL since ISS-8609, no longer the blanket skew rule it replaced: the route's own skew 400 now carries `schema_version_unsupported` and is answered by `codes` above, one rung higher. What is left uncoded at this status is a skew 400 from a server predating that deploy, plus the two shared desktop write-lane helpers that still send a message where a code belongs — `requireComputeTargetId` (an id read off the relay hello ack, so ITEM would turn lane state into permanent local data loss) and `readBoundedJsonBody`'s `Invalid JSON body`. Widening this to the standard's ITEM default would dead-letter a whole inventory on the strength of no wire signal at all.",
        resolvedBy: "ISS-10090",
      },
    ],
  ]),
};

export const INVOCATION_PARTS_ROUTE_PROFILE: RouteProfile = {
  lane: SyncLaneId.InvocationParts,
  statusDeviations: new Map<number, StatusDeviation>(),
};

export const SESSION_METADATA_ROUTE_PROFILE: RouteProfile = {
  lane: SyncLaneId.SessionMetadata,
  codes: new Map([
    [
      DesktopAgentSessionsSyncErrorCode.FeatureDisabled,
      SyncFailureClass.Environmental,
    ],
    [DesktopAgentSessionsSyncErrorCode.TargetNotOwned, SyncFailureClass.Item],
  ]),
  statusDeviations: new Map([
    [
      409,
      {
        class: SyncFailureClass.Item,
        because:
          "The PR-ref chunking handshake can answer a bare 409 while the final fragment is still pending. That is protocol progress for this session rather than a lane-wide outage, and the route sends a message rather than a stable code, so the status must carry the row-ladder verdict until the conflict is coded.",
        resolvedBy: "ISS-10008",
      },
    ],
  ]),
};

export const TRANSCRIPT_CONTROL_ROUTE_PROFILE: RouteProfile = {
  lane: SyncLaneId.TranscriptArchive,
  statusDeviations: new Map([
    [
      403,
      {
        class: SyncFailureClass.Item,
        because:
          "A BARE 403 conflates an ownership miss with an org-policy denial, and ISS-8599 gave the server a `TranscriptForbiddenCode` for exactly that reason — the CODED ones are already routed to the environmental arm by `isLaneWideTranscriptForbidden`. What is left is the uncoded 403 from a server predating that split, and widening it would change behaviour against every unpatched server in the fleet on the strength of no signal.",
        resolvedBy: "ISS-10002",
      },
    ],
    [
      409,
      {
        class: SyncFailureClass.Item,
        because:
          "409 is `StaleUpload` on this route — a protocol PROGRESS signal answered by re-planning on the next attempt, so the row ladder is the right net for a persistent one, where Appendix A's default defers it. It is status-keyed because `conflictResponse` sends a human-readable message and no code, and `postControl` throws before reading the body for every status but 403, so nothing on the wire could carry the reason even if the server sent one.",
        resolvedBy: "ISS-10001",
      },
    ],
  ]),
};

export const SYNC_ROUTE_PROFILES: readonly RouteProfile[] = [
  COMPONENT_INVENTORY_ROUTE_PROFILE,
  INVOCATION_PARTS_ROUTE_PROFILE,
  SESSION_METADATA_ROUTE_PROFILE,
  TRANSCRIPT_CONTROL_ROUTE_PROFILE,
];

export const STATUS_DEVIATION_BUDGET = 4;

export function classifySyncFailure(
  profile: RouteProfile,
  status: number,
  code?: string
): SyncFailureClass {
  const coded = code === undefined ? undefined : profile.codes?.get(code);
  if (coded !== undefined) {
    return coded;
  }
  const deviation = profile.statusDeviations.get(status);
  if (deviation !== undefined) {
    return deviation.class;
  }
  return (
    APPENDIX_A_DEFAULT_BY_STATUS.get(status) ?? SyncFailureClass.Environmental
  );
}

export function appendixADefaultFor(status: number): SyncFailureClass | null {
  return APPENDIX_A_DEFAULT_BY_STATUS.get(status) ?? null;
}

export function appendixAStatuses(): readonly number[] {
  return [...APPENDIX_A_DEFAULT_BY_STATUS.keys()];
}

const CHARGES_ITEM_BUDGET: Record<SyncFailureClass, boolean> = {
  [SyncFailureClass.Environmental]: false,
  [SyncFailureClass.Item]: true,
  [SyncFailureClass.ProtocolAbsent]: false,
};

export function chargesItemBudget(failureClass: SyncFailureClass): boolean {
  return CHARGES_ITEM_BUDGET[failureClass];
}
