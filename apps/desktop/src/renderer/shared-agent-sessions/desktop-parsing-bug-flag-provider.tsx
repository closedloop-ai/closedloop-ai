import { ParsingBugFlagProvider } from "@repo/app/shared/components/session-trace/parsing-bug-flag-provider";
import type { ReactNode } from "react";
import { useDesktopAuth } from "./desktop-auth-provider";
import {
  DesktopStaffStatus,
  useDesktopStaffStatus,
} from "./use-desktop-staff-status";

export function DesktopParsingBugFlagProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { state } = useDesktopAuth();
  const canFlagParsingBug =
    useDesktopStaffStatus(state) === DesktopStaffStatus.Staff;
  return (
    <ParsingBugFlagProvider canFlagParsingBug={canFlagParsingBug}>
      {children}
    </ParsingBugFlagProvider>
  );
}
