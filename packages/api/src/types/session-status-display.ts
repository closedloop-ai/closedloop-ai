import {
  type DisplayedSessionStatus,
  SESSION_STATUS,
} from "./session-status.ts";

export const SESSION_STATUS_LABELS: Record<DisplayedSessionStatus, string> = {
  [SESSION_STATUS.ACTIVE]: "Active",
  [SESSION_STATUS.INACTIVE]: "Inactive",
  [SESSION_STATUS.ERROR]: "Failed",
};
