"use client";

import { isStaffEmail } from "@repo/api/src/types/staff-email";
import { ParsingBugFlagProvider } from "@repo/app/shared/components/session-trace/parsing-bug-flag-provider";
import type { ReactNode } from "react";
import { useActorEmail } from "@/hooks/use-actor-email";

export default function StaffParsingBugFlagProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const { email, isLoaded } = useActorEmail();
  const canFlagParsingBug = isLoaded && isStaffEmail(email);

  return (
    <ParsingBugFlagProvider canFlagParsingBug={canFlagParsingBug}>
      {children}
    </ParsingBugFlagProvider>
  );
}
