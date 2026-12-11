"use client";

import { InfoHint } from "@repo/design-system/components/ui/primitives/info-hint";
import { getMetricInfo, LOC_TERMINOLOGY_METRIC_INFO } from "../lib/metric-info";

export function InfoTip({ tileId }: { tileId: string }) {
  const info = getMetricInfo(tileId, LOC_TERMINOLOGY_METRIC_INFO);
  if (!info) {
    return null;
  }
  return (
    <InfoHint
      align="end"
      contentClassName="w-72 space-y-2 text-sm"
      label="Metric details"
      triggerClassName="insights-widget-control size-6 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <div>
        <div className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
          What
        </div>
        <p>{info.what}</p>
      </div>
      <div>
        <div className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
          How
        </div>
        <p className="text-muted-foreground">{info.how}</p>
      </div>
      <div>
        <div className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
          From session logs
        </div>
        <p className="text-muted-foreground">{info.sessions}</p>
      </div>
    </InfoHint>
  );
}
