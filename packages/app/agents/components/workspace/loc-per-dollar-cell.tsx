"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import {
  formatLocPerDollarColumn,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export const LocPerDollarColumnValue = ({
  value,
  alignEnd,
}: {
  value: number | null;
  alignEnd?: boolean;
}) => {
  if (value === null) {
    return (
      <span className={cn("text-muted-foreground", alignEnd && "ml-auto")}>
        {KPI_NO_VALUE}
      </span>
    );
  }
  return (
    <span className={cn("tabular-nums", alignEnd && "ml-auto")}>
      {formatLocPerDollarColumn(value)}
    </span>
  );
};

export const MetricCell = ({
  component,
  alignEnd,
}: {
  component: AgentComponent;
  alignEnd?: boolean;
}): ReactNode => {
  const value = component.locPerDollar;
  if (value === null) {
    return <GridEmptyValue alignEnd={alignEnd} />;
  }
  return <LocPerDollarColumnValue alignEnd={alignEnd} value={value} />;
};
