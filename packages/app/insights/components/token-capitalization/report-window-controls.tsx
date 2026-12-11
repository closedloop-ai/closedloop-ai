"use client";

import {
  formatUtcDateRange,
  formatUtcDateTime,
} from "@repo/app/shared/lib/date-utils";
import { AnalyticsRangeToggle } from "@repo/design-system/components/ui/analytics-range-toggle";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { MetadataSection } from "@repo/design-system/components/ui/metadata-panel";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { CalendarDays, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import type { ReportFilters } from "./report-model";

export function ReportWindowControls({
  filters,
  onChange,
  window,
}: {
  filters: ReportFilters;
  onChange: (next: Partial<ReportFilters>) => void;
  window?: { start: number; end: number; valid: boolean };
}) {
  const startId = useId();
  const endId = useId();
  const [open, setOpen] = useState(false);
  const label = window?.valid
    ? formatUtcDateRange(new Date(window.start), new Date(window.end), {
        includeTime: filters.range === "custom",
      })
    : "Reporting period";
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button
          aria-label="Reporting window"
          className="max-w-full"
          size="sm"
          variant="outline"
        >
          <CalendarDays aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
          <span className="text-muted-foreground">UTC</span>
          <ChevronDown
            aria-hidden
            className="size-3 shrink-0 text-muted-foreground"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-4">
        <MetadataSection>
          <h2 className="font-medium text-sm">Reporting period</h2>
          <p className="text-muted-foreground text-xs">UTC</p>
        </MetadataSection>
        <AnalyticsRangeToggle
          onValueChange={(range) => {
            onChange({ range });
            if (range !== "custom") {
              setOpen(false);
            }
          }}
          options={[
            { label: "7d", value: "7" },
            { label: "30d", value: "30" },
            { label: "90d", value: "90" },
            { label: "Custom", value: "custom" },
          ]}
          value={filters.range}
        />
        {filters.range === "custom" ? (
          <MetadataSection className="space-y-4">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={startId}>From (UTC, inclusive)</Label>
              <Input
                id={startId}
                onChange={(event) => onChange({ startAt: event.target.value })}
                step="1"
                type="datetime-local"
                value={filters.startAt ?? ""}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={endId}>To (UTC, exclusive)</Label>
              <Input
                id={endId}
                onChange={(event) => onChange({ endAt: event.target.value })}
                step="1"
                type="datetime-local"
                value={filters.endAt ?? ""}
              />
            </div>
          </MetadataSection>
        ) : null}
        {window?.valid ? (
          <MetadataSection separator>
            <dl className="space-y-3">
              <div>
                <dt className="text-muted-foreground text-xs">
                  From (inclusive)
                </dt>
                <dd className="text-sm tabular-nums">
                  {formatUtcDateTime(new Date(window.start))}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">
                  To (exclusive)
                </dt>
                <dd className="text-sm tabular-nums">
                  {formatUtcDateTime(new Date(window.end))}
                </dd>
              </div>
            </dl>
            <p className="text-muted-foreground text-xs">
              Only recorded usage within this window contributes tokens and
              cost.
            </p>
          </MetadataSection>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
