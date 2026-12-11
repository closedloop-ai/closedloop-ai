import { isStaffEmail } from "@repo/api/src/types/staff-email";
import { useEffect, useState } from "react";
import { DesktopAuthStatus } from "../../shared/contracts";
import type { DesktopAuthState } from "../types/desktop-api";
import { useOnlineStatus } from "./use-online-status";

export const DesktopStaffStatus = {
  Unknown: "unknown",
  Staff: "staff",
  NotStaff: "not-staff",
} as const;
export type DesktopStaffStatus =
  (typeof DesktopStaffStatus)[keyof typeof DesktopStaffStatus];

type StaffVerdict = { userId: string; isStaff: boolean };

export function useDesktopStaffStatus(
  authState: DesktopAuthState | null
): DesktopStaffStatus {
  const isOnline = useOnlineStatus();
  const authedUserId =
    (authState?.status === DesktopAuthStatus.Authenticated &&
      authState.userId) ||
    null;
  const [verdict, setVerdict] = useState<StaffVerdict | null>(null);

  useEffect(() => {
    setVerdict(null);
    const fetchIdentity = window.desktopApi?.getDesktopIdentity;
    if (!(authedUserId && isOnline && fetchIdentity)) {
      return;
    }
    let cancelled = false;
    fetchIdentity()
      .then((identity) => {
        if (!cancelled && identity?.userId === authedUserId) {
          setVerdict({
            userId: authedUserId,
            isStaff: isStaffEmail(identity.email),
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authedUserId, isOnline]);

  if (authedUserId === null) {
    return isAuthPending(authState)
      ? DesktopStaffStatus.Unknown
      : DesktopStaffStatus.NotStaff;
  }
  if (!verdict || verdict.userId !== authedUserId) {
    return DesktopStaffStatus.Unknown;
  }
  return verdict.isStaff
    ? DesktopStaffStatus.Staff
    : DesktopStaffStatus.NotStaff;
}

function isAuthPending(authState: DesktopAuthState | null): boolean {
  return authState?.status === DesktopAuthStatus.Loading;
}
