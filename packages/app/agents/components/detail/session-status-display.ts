import {
  type DisplayedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import {
  CheckCircle2Icon,
  CircleXIcon,
  LoaderIcon,
  type LucideIcon,
} from "lucide-react";

export type StatusDisplay = {
  label: string;
  icon: LucideIcon;
};

const STATUS_DISPLAY_BY_STATUS: Record<DisplayedSessionStatus, StatusDisplay> =
  {
    [SESSION_STATUS.ACTIVE]: {
      label: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
      icon: LoaderIcon,
    },
    [SESSION_STATUS.INACTIVE]: {
      label: SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE],
      icon: CheckCircle2Icon,
    },
    [SESSION_STATUS.ERROR]: {
      label: SESSION_STATUS_LABELS[SESSION_STATUS.ERROR],
      icon: CircleXIcon,
    },
  };

export const FALLBACK_STATUS_DISPLAY: StatusDisplay =
  STATUS_DISPLAY_BY_STATUS[SESSION_STATUS.ACTIVE];

export function getStatusDisplay(status: string): StatusDisplay {
  return (
    (status && STATUS_DISPLAY_BY_STATUS[status as DisplayedSessionStatus]) ||
    FALLBACK_STATUS_DISPLAY
  );
}
