"use client";

import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { Toggle } from "@repo/design-system/components/ui/toggle";
import { ColumnsIcon, HistoryIcon } from "lucide-react";
import { coerceHash } from "../../lib/version-label";
import { versionSelectLabel } from "../../lib/version-usage-view";

export function VersionUsageControls({
  baselineHash,
  compareEnabled,
  onCompareChange,
  onSelectBaseline,
  onSelectVersion,
  options,
  selectedHash,
}: {
  baselineHash: string | null;
  compareEnabled: boolean;
  onCompareChange: (enabled: boolean) => void;
  onSelectBaseline: (hash: string) => void;
  onSelectVersion: (hash: string) => void;
  options: readonly ComponentVersion[];
  selectedHash: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select onValueChange={onSelectVersion} value={selectedHash ?? undefined}>
        <SelectTrigger
          aria-label="Content version to break usage down by"
          className="h-8 w-[200px]"
          size="sm"
        >
          <span className="flex items-center gap-1.5">
            <HistoryIcon className="size-3.5 text-muted-foreground" />
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent align="end">
          {options.map((version) => (
            <SelectItem key={version.hash} value={coerceHash(version.hash)}>
              {versionSelectLabel(version, options)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Toggle
        aria-label="Compare the selected revision with another"
        onPressedChange={onCompareChange}
        pressed={compareEnabled}
        size="sm"
        variant="outline"
      >
        <ColumnsIcon aria-hidden="true" className="size-3.5" />
        Compare
      </Toggle>
      {compareEnabled ? (
        <Select
          onValueChange={onSelectBaseline}
          value={baselineHash ?? undefined}
        >
          <SelectTrigger
            aria-label="Revision to compare against"
            className="h-8 w-[200px]"
            size="sm"
          >
            <span className="flex items-center gap-1.5">
              <span className="text-muted-foreground text-xs">vs</span>
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent align="end">
            {options
              .filter((version) => coerceHash(version.hash) !== selectedHash)
              .map((version) => (
                <SelectItem key={version.hash} value={coerceHash(version.hash)}>
                  {versionSelectLabel(version, options)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  );
}
