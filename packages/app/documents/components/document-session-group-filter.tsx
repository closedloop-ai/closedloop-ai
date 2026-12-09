"use client";

import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { DocumentSessionFilter } from "../lib/document-session-contribution";

const FILTER_LABELS: Record<DocumentSessionFilter, string> = {
  [DocumentSessionFilter.All]: "All",
  [DocumentSessionFilter.Contributing]: "Contributing only",
  [DocumentSessionFilter.Related]: "Related only",
};

const FILTER_ORDER: readonly DocumentSessionFilter[] = [
  DocumentSessionFilter.All,
  DocumentSessionFilter.Contributing,
  DocumentSessionFilter.Related,
];

export function DocumentSessionGroupFilter({
  counts,
  onValueChange,
  value,
}: Readonly<{
  counts: Record<DocumentSessionFilter, number>;
  onValueChange: (value: DocumentSessionFilter) => void;
  value: DocumentSessionFilter;
}>) {
  return (
    <ToggleGroup
      aria-label="Sessions"
      className="bq-act-scale"
      onValueChange={(next) => {
        const picked = FILTER_ORDER.find((filter) => filter === next);
        if (picked) {
          onValueChange(picked);
        }
      }}
      type="single"
      value={value}
      variant="outline"
    >
      {FILTER_ORDER.map((filter) => (
        <ToggleGroupItem
          className="gap-1.5 px-2.5"
          disabled={
            filter !== DocumentSessionFilter.All && counts[filter] === 0
          }
          key={filter}
          value={filter}
        >
          {FILTER_LABELS[filter]}{" "}
          <span className="text-muted-foreground tabular-nums">
            {counts[filter]}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
