"use client";

import { type ReactNode, useEffect, useState } from "react";
import { useFeatureFlagEnabled } from "./use-feature-flag-enabled";

type FeatureFlaggedProps = {
  flag: string;
  children: ReactNode;
  fallback?: ReactNode;
};

export function FeatureFlagged({
  flag,
  children,
  fallback = null,
}: FeatureFlaggedProps) {
  const [mounted, setMounted] = useState(false);
  const flagEnabled = useFeatureFlagEnabled(flag);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  return flagEnabled ? children : fallback;
}
