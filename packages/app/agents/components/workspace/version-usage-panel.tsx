"use client";

import type {
  AgentComponentKind,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentUsageAttribution } from "@repo/api/src/types/agent-component-version-usage";
import { formatCountOrDash } from "@repo/app/shared/lib/format-utils";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { FileX2Icon } from "lucide-react";
import { useState } from "react";
import { useAgentComponentVersionUsage } from "../../hooks/use-agent-component-version-usage";
import { coerceHash, versionLabelForHash } from "../../lib/version-label";
import { defaultCompareBaselineHash } from "../../lib/version-usage-compare";
import {
  sampledLocPerDollarCaveat,
  selectableVersions,
  sessionLevelAttributionCaveat,
  UNVERSIONED_UNAVAILABLE_COPY,
  unversionedDisclosure,
  VERSION_USAGE_ERROR_COPY,
  versionUsageMetrics,
} from "../../lib/version-usage-view";
import { VersionUsageCompareReadout } from "./version-usage-compare-readout";
import { VersionUsageControls } from "./version-usage-controls";

const VERSION_USAGE_HEADING_ID = "agent-component-version-usage-heading";

export function VersionUsagePanel({
  slug,
  kind,
  versions,
  familyInvocations,
  familySessions,
}: {
  slug: string;
  kind: AgentComponentKind;
  versions: readonly ComponentVersion[];
  familyInvocations: number | null;
  familySessions: number | null;
}) {
  const options = selectableVersions(versions);
  const currentIndex = Math.max(
    0,
    options.findIndex((v) => v.isCurrent)
  );
  const currentHash = coerceHash(options[currentIndex]?.hash) || null;
  const [pickedHash, setPickedHash] = useState<string | null>(currentHash);
  const offered = new Set(options.map((version) => coerceHash(version.hash)));
  const selectedHash =
    pickedHash !== null && offered.has(pickedHash) ? pickedHash : currentHash;
  const requested = selectedHash !== null;
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [pickedBaseline, setPickedBaseline] = useState<string | null>(null);
  const { baselineHash, comparePossible, comparing } = compareSelection({
    compareEnabled,
    offered,
    options,
    pickedBaseline,
    selectedHash,
  });
  const selectedHashes = versionsRequested(
    selectedHash,
    comparing ? baselineHash : null
  );
  const { data, isLoading, isError, supported } = useAgentComponentVersionUsage(
    slug,
    selectedHashes
  );
  const entry = data?.entries[0];
  const baselineEntry = comparing ? data?.entries[1] : undefined;
  const settled = Boolean(data) && !isLoading;

  return (
    <section
      aria-labelledby={VERSION_USAGE_HEADING_ID}
      className="flex flex-col gap-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2
          className="font-semibold text-lg tracking-tight"
          id={VERSION_USAGE_HEADING_ID}
        >
          Version usage
        </h2>
        {supported && comparePossible ? (
          <VersionUsageControls
            baselineHash={baselineHash}
            compareEnabled={compareEnabled}
            onCompareChange={setCompareEnabled}
            onSelectBaseline={setPickedBaseline}
            onSelectVersion={setPickedHash}
            options={options}
            selectedHash={selectedHash}
          />
        ) : null}
      </div>
      <p className="text-muted-foreground text-sm">
        {familyBaselineCopy({
          comparing,
          familyInvocations,
          familySessions,
          figuresBelow: !isError,
        })}
      </p>
      {readoutBody({
        baselineEntry,
        baselineLabel: versionLabelForHash(baselineHash, options) ?? "Other",
        candidateLabel:
          versionLabelForHash(selectedHash, options) ?? "Selected",
        comparing,
        entry,
        isError,
        isLoading,
        kind,
        requested,
        supported,
      })}
      {versionUsageNotes({
        attribution: data?.attribution,
        baselineEntry,
        entry,
        isError,
        kind,
        settled,
        supported,
      })}
    </section>
  );
}

function VersionUsageReadout({
  entry,
  isLoading,
  kind,
}: {
  entry: Parameters<typeof versionUsageMetrics>[1];
  isLoading: boolean;
  kind: AgentComponentKind;
}) {
  const rows = versionUsageMetrics(kind, entry);
  return (
    <dl
      aria-busy={isLoading}
      className="grid grid-cols-[120px_1fr] gap-x-6 gap-y-2"
    >
      {rows.map((row) => (
        <div className="col-span-2 grid grid-cols-subgrid" key={row.key}>
          <dt className="font-medium text-muted-foreground text-sm">
            {row.label}
          </dt>
          <dd
            className={cn(
              "text-sm tabular-nums",
              row.measured ? "text-foreground" : "text-muted-foreground"
            )}
          >
            {isLoading ? <Skeleton className="h-4 w-16" /> : row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type VersionUsageBodyProps = {
  baselineEntry: Parameters<typeof versionUsageMetrics>[1];
  baselineLabel: string;
  candidateLabel: string;
  comparing: boolean;
  entry: Parameters<typeof versionUsageMetrics>[1];
  isError: boolean;
  isLoading: boolean;
  kind: AgentComponentKind;
  requested: boolean;
  supported: boolean;
};

function readoutBody(props: VersionUsageBodyProps) {
  return (
    <div className="rounded-lg bg-muted/40 px-5 py-4">
      {versionUsageBody(props)}
    </div>
  );
}

function versionUsageBody({
  baselineEntry,
  baselineLabel,
  candidateLabel,
  comparing,
  entry,
  isError,
  isLoading,
  kind,
  requested,
  supported,
}: VersionUsageBodyProps) {
  if (!supported) {
    return (
      <EmptyState
        description="This view's data source cannot scope usage to a single content version."
        icon={FileX2Icon}
        size="compact"
        title="Per-version usage unavailable here"
      />
    );
  }
  if (!requested) {
    return (
      <EmptyState
        description="This component's revision history carries no version that can be broken down."
        icon={FileX2Icon}
        size="compact"
        title="No revision to break down"
      />
    );
  }
  if (isError) {
    return (
      <p className="text-destructive text-sm" role="alert">
        {VERSION_USAGE_ERROR_COPY}
      </p>
    );
  }
  if (comparing) {
    return (
      <VersionUsageCompareReadout
        baselineEntry={baselineEntry}
        baselineLabel={baselineLabel}
        candidateEntry={entry}
        candidateLabel={candidateLabel}
        isLoading={isLoading}
        kind={kind}
      />
    );
  }
  return (
    <VersionUsageReadout entry={entry} isLoading={isLoading} kind={kind} />
  );
}

function familyBaselineCopy({
  comparing,
  familyInvocations,
  familySessions,
  figuresBelow,
}: {
  comparing: boolean;
  familyInvocations: number | null;
  familySessions: number | null;
  figuresBelow: boolean;
}): string {
  const parts: string[] = [];
  if (isMeasuredCount(familyInvocations)) {
    parts.push(`${formatCountOrDash(familyInvocations)} invocations`);
  }
  if (isMeasuredCount(familySessions)) {
    parts.push(`${formatCountOrDash(familySessions)} sessions`);
  }
  const tail = comparing
    ? "The figures below are two revisions' own shares of that, and the change between them."
    : "The figures below are one revision's own share of that.";
  const body = figuresBelow ? ` ${tail}` : "";
  if (parts.length === 0) {
    return `The cards above total every revision of this component.${body}`;
  }
  return `The cards above total ${parts.join(" across ")}, for every revision.${body}`;
}

function versionUsageNotes({
  attribution,
  baselineEntry,
  entry,
  isError,
  kind,
  settled,
  supported,
}: {
  attribution: AgentComponentUsageAttribution | undefined;
  baselineEntry: Parameters<typeof versionUsageMetrics>[1];
  entry: Parameters<typeof versionUsageMetrics>[1];
  isError: boolean;
  kind: AgentComponentKind;
  settled: boolean;
  supported: boolean;
}) {
  if (!(supported && settled) || isError) {
    return null;
  }
  const ratioCaveat =
    sampledLocPerDollarCaveat(kind, entry) ??
    sampledLocPerDollarCaveat(kind, baselineEntry);
  const spendCaveat =
    sessionLevelAttributionCaveat(kind, entry) ??
    sessionLevelAttributionCaveat(kind, baselineEntry);
  return (
    <>
      <p className="text-muted-foreground text-xs">
        {unversionedDisclosure(attribution) ?? UNVERSIONED_UNAVAILABLE_COPY}
      </p>
      {ratioCaveat === null ? null : (
        <p className="text-muted-foreground text-xs">{ratioCaveat}</p>
      )}
      {spendCaveat === null ? null : (
        <p className="text-muted-foreground text-xs">{spendCaveat}</p>
      )}
    </>
  );
}

function compareSelection({
  compareEnabled,
  offered,
  options,
  pickedBaseline,
  selectedHash,
}: {
  compareEnabled: boolean;
  offered: ReadonlySet<string>;
  options: readonly ComponentVersion[];
  pickedBaseline: string | null;
  selectedHash: string | null;
}): {
  baselineHash: string | null;
  comparePossible: boolean;
  comparing: boolean;
} {
  const comparePossible = options.length > 1;
  const held =
    pickedBaseline !== null &&
    offered.has(pickedBaseline) &&
    pickedBaseline !== selectedHash;
  const baselineHash = held
    ? pickedBaseline
    : defaultCompareBaselineHash(options, selectedHash);
  return {
    baselineHash,
    comparePossible,
    comparing:
      comparePossible &&
      compareEnabled &&
      selectedHash !== null &&
      baselineHash !== null,
  };
}

function versionsRequested(
  candidateHash: string | null,
  baselineHash: string | null
): readonly string[] {
  if (candidateHash === null) {
    return [];
  }
  return baselineHash === null
    ? [candidateHash]
    : [candidateHash, baselineHash];
}

function isMeasuredCount(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
