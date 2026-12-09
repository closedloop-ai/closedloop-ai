"use client";

import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";

export function SessionTokenCountValue({
  usageRecorded,
  value,
}: Readonly<{
  usageRecorded: boolean;
  value: number | null | undefined;
}>) {
  if (!usageRecorded || value == null) {
    return <GridEmptyValue />;
  }
  return value.toLocaleString();
}
