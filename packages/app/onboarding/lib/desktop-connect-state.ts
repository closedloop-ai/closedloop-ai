import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import type { DesktopDeviceSessionDetails } from "../types";

export const DesktopConnectStateKind = {
  Idle: "idle",
  Loading: "loading",
  Pending: "pending",
  ApprovedComplete: "approved_complete",
  OrgRequired: "org_required",
  SessionExpired: "session_expired",
  AlreadyUsed: "already_used",
  Denied: "denied",
  Forbidden: "forbidden",
  NotFound: "not_found",
} as const;
export type DesktopConnectStateKind =
  (typeof DesktopConnectStateKind)[keyof typeof DesktopConnectStateKind];

export type DesktopConnectState = {
  kind: DesktopConnectStateKind;
  detail?: DesktopDeviceSessionDetails | null;
};

export type DesktopConnectActionOutcome =
  | { kind: "approved" }
  | { kind: "denied" }
  | { kind: "error"; status: number; code?: string }
  | null
  | undefined;

export type DeriveDesktopConnectStateInput = {
  hasCode: boolean;
  isLoading: boolean;
  detail?: DesktopDeviceSessionDetails | null;
  detailError?: { status?: number } | null;
  actionOutcome?: DesktopConnectActionOutcome;
  now?: number;
};

const FORBIDDEN_STATUS = 403;
const NOT_FOUND_STATUS = 404;

export function actionErrorRendersState(status: number): boolean {
  return status === FORBIDDEN_STATUS || status === NOT_FOUND_STATUS;
}

function isExpired(
  detail: DesktopDeviceSessionDetails | null | undefined,
  now: number
): boolean {
  if (!detail) {
    return false;
  }
  return new Date(detail.expiresAt).getTime() <= now;
}

export function deriveDesktopConnectState(
  input: DeriveDesktopConnectStateInput
): DesktopConnectState {
  const now = input.now ?? Date.now();
  const { actionOutcome, detail, detailError, hasCode, isLoading } = input;

  if (actionOutcome) {
    const fromAction = stateFromActionOutcome(actionOutcome, detail, now);
    if (fromAction) {
      return fromAction;
    }
  }

  if (!hasCode) {
    return { kind: DesktopConnectStateKind.Idle };
  }
  if (isLoading) {
    return { kind: DesktopConnectStateKind.Loading };
  }

  if (detailError) {
    return {
      kind:
        detailError.status === NOT_FOUND_STATUS
          ? DesktopConnectStateKind.SessionExpired
          : DesktopConnectStateKind.NotFound,
    };
  }

  if (!detail) {
    return { kind: DesktopConnectStateKind.NotFound };
  }

  return stateFromDetailStatus(detail, now);
}

function stateFromActionOutcome(
  outcome: NonNullable<DesktopConnectActionOutcome>,
  detail: DesktopDeviceSessionDetails | null | undefined,
  now: number
): DesktopConnectState | null {
  if (outcome.kind === "approved") {
    return { kind: DesktopConnectStateKind.ApprovedComplete, detail };
  }
  if (outcome.kind === "denied") {
    return { kind: DesktopConnectStateKind.Denied, detail };
  }
  if (outcome.status === FORBIDDEN_STATUS) {
    return { kind: DesktopConnectStateKind.Forbidden, detail };
  }
  if (outcome.status === NOT_FOUND_STATUS) {
    return {
      kind:
        !detail || isExpired(detail, now)
          ? DesktopConnectStateKind.SessionExpired
          : DesktopConnectStateKind.AlreadyUsed,
      detail,
    };
  }
  return null;
}

function stateFromDetailStatus(
  detail: DesktopDeviceSessionDetails,
  now: number
): DesktopConnectState {
  switch (detail.status) {
    case DesktopDeviceSessionStatus.Pending:
      return isExpired(detail, now)
        ? { kind: DesktopConnectStateKind.SessionExpired, detail }
        : { kind: DesktopConnectStateKind.Pending, detail };
    case DesktopDeviceSessionStatus.Approved:
      return { kind: DesktopConnectStateKind.AlreadyUsed, detail };
    case DesktopDeviceSessionStatus.Denied:
      return { kind: DesktopConnectStateKind.Denied, detail };
    case DesktopDeviceSessionStatus.Expired:
      return { kind: DesktopConnectStateKind.SessionExpired, detail };
    default:
      return { kind: DesktopConnectStateKind.NotFound, detail };
  }
}

export type DesktopConnectStateCopy = {
  title: string;
  description: string;
};

const STATE_COPY: Record<DesktopConnectStateKind, DesktopConnectStateCopy> = {
  [DesktopConnectStateKind.Idle]: {
    title: "Connect Desktop",
    description: "Enter the verification code shown in the desktop app.",
  },
  [DesktopConnectStateKind.Loading]: {
    title: "Connect Desktop",
    description: "Loading the connection request…",
  },
  [DesktopConnectStateKind.Pending]: {
    title: "Connect Desktop",
    description: "Review the request below, then approve or deny it.",
  },
  [DesktopConnectStateKind.ApprovedComplete]: {
    title: "Desktop connected",
    description:
      "You can return to the Closedloop desktop app — it will detect the approval automatically.",
  },
  [DesktopConnectStateKind.OrgRequired]: {
    title: "Organization required",
    description:
      "Create or select an organization before connecting Desktop, then reopen the connection link from the desktop app.",
  },
  [DesktopConnectStateKind.SessionExpired]: {
    title: "Request expired",
    description:
      "This connection request is no longer valid. Start a new connection from the desktop app.",
  },
  [DesktopConnectStateKind.AlreadyUsed]: {
    title: "Request already handled",
    description:
      "This connection request was already approved. If this wasn't you, start a new connection from the desktop app.",
  },
  [DesktopConnectStateKind.Denied]: {
    title: "Request denied",
    description:
      "This connection request was denied. Start a new connection from the desktop app to try again.",
  },
  [DesktopConnectStateKind.Forbidden]: {
    title: "Can't approve this request",
    description:
      "Your account isn't permitted to approve this desktop connection. Contact your administrator if you believe this is an error.",
  },
  [DesktopConnectStateKind.NotFound]: {
    title: "Request not found",
    description:
      "We couldn't find a connection request for this code. It may have expired or already completed. Start a new connection from the desktop app.",
  },
};

export function getDesktopConnectStateCopy(
  kind: DesktopConnectStateKind
): DesktopConnectStateCopy {
  return STATE_COPY[kind];
}
