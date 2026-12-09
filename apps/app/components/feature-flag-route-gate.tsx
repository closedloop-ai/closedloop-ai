"use client";

import {
  FeatureFlagPending,
  useFeatureFlagSettleDeadline,
} from "@repo/app/shared/components/feature-flag-pending";
import {
  useFeatureFlagEnabled,
  useFeatureFlagResolved,
} from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { notFound } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { FeatureFlagUnavailable } from "./feature-flag-unavailable";
import { useFeatureFlagsSettledForUser } from "./feature-flags-settled";

type FeatureFlagRouteGateProps = {
  readonly flag: string;
  readonly children: ReactNode;
  readonly pending?: ReactNode;
};

export function FeatureFlagRouteGate({
  flag,
  children,
  pending = <FeatureFlagRoutePending />,
}: FeatureFlagRouteGateProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const settleDeadlineElapsed = useFeatureFlagSettleDeadline();

  const flagEnabled = useFeatureFlagEnabled(flag);
  const flagResolved = useFeatureFlagResolved(flag);
  const flagsSettledForUser = useFeatureFlagsSettledForUser();

  if (mounted && flagEnabled) {
    return <>{children}</>;
  }

  const identifiedFlagsSettled = mounted && flagResolved && flagsSettledForUser;

  if (identifiedFlagsSettled && !flagEnabled) {
    notFound();
  }

  if (mounted && settleDeadlineElapsed) {
    return <FeatureFlagUnavailable />;
  }

  return <>{pending}</>;
}

function FeatureFlagRoutePending() {
  return (
    <FeatureFlagPending className="min-h-0 flex-1 p-4" label="Loading page">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="min-h-64 w-full flex-1" />
    </FeatureFlagPending>
  );
}
