// gardener-support: test and story data, not shipped
"use client";

import type { ReactNode } from "react";

export function WithUnifiedDeltaPill({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export const WithNeutralDeltaPill = WithUnifiedDeltaPill;
export const WithBothDeltaPillGates = WithUnifiedDeltaPill;
