"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { MonitorOffIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import {
  readBackfillSection,
  readCoverageSection,
  readLinksSection,
  readReposSection,
  readWithheldSection,
} from "../lib/diagnostics-payload-guard";
import {
  DEFAULT_DIAGNOSTICS_SECTION_ID,
  DIAGNOSTICS_OPTIONAL_READ_SECTION_IDS,
  DIAGNOSTICS_SECTIONS,
  DiagnosticsSectionId,
  visibleDiagnosticsSections,
} from "../lib/diagnostics-sections";
import {
  type DiagnosticsSource,
  DiagnosticsTransportStatus,
} from "../lib/diagnostics-source";
import { BackfillSection } from "./backfill-section";
import { CoverageSection } from "./coverage-section";
import type { DiagnosticsSurfaceV2Props } from "./diagnostics-surface-v2-props";
import { LinksSection } from "./links-section";
import { ReposSection } from "./repos-section";
import { WithheldSection } from "./withheld-section";

export function DiagnosticsSurfaceV2({
  coverageAxisLabels,
  description,
  logs,
  source,
  title,
}: DiagnosticsSurfaceV2Props) {
  const [sectionId, setSectionId] = useState<string>(
    DEFAULT_DIAGNOSTICS_SECTION_ID
  );
  const { onSectionChange } = source;
  const handleSectionChange = useCallback(
    (next: string) => {
      setSectionId(next);
      onSectionChange(next as DiagnosticsSectionId);
    },
    [onSectionChange]
  );

  const availableSectionIds: DiagnosticsSectionId[] =
    source.availableSections.filter((id) => id !== DiagnosticsSectionId.Logs);
  if (logs !== null) {
    availableSectionIds.push(DiagnosticsSectionId.Logs);
  }
  const sections = visibleDiagnosticsSections(availableSectionIds);

  return (
    <div
      className="flex w-full flex-col gap-6"
      data-testid={DIAGNOSTICS_SURFACE_V2_TEST_ID}
    >
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-semibold text-[1.75rem] text-[var(--foreground)] tracking-tight">
            {title}
          </h1>
          <p className="text-[var(--muted-foreground)] text-sm">
            {description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {source.autoRefresh === null ? null : (
            <Button
              onClick={source.autoRefresh.toggle}
              size="sm"
              variant="outline"
            >
              {source.autoRefresh.enabled ? "Pause" : "Resume"}
            </Button>
          )}
          {source.unservableReason === null ? (
            <Button
              disabled={source.refresh.busy}
              onClick={source.refresh.run}
              size="sm"
              variant="outline"
            >
              {DIAGNOSTICS_REFRESH_LABEL}
            </Button>
          ) : null}
        </div>
      </section>

      {source.status === DiagnosticsTransportStatus.Unavailable &&
      source.errorMessage !== null ? (
        <Alert
          data-testid={DIAGNOSTICS_SURFACE_V2_UNAVAILABLE_TEST_ID}
          variant={source.unservableReason === null ? "error" : "info"}
        >
          <AlertDescription>{source.errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <Tabs onValueChange={handleSectionChange} value={sectionId}>
        <TabsList>
          {sections.map((section) => (
            <TabsTrigger key={section.id} value={section.id}>
              {section.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {sections.map((section) => (
          <TabsContent key={section.id} value={section.id}>
            {sectionBody({
              coverageAxisLabels,
              logs,
              sectionId: section.id,
              source,
            })}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

function DiagnosticsSkeleton() {
  return (
    <div
      className="space-y-4"
      data-testid={DIAGNOSTICS_SURFACE_V2_LOADING_TEST_ID}
    >
      <Skeleton className="h-[200px] w-full" />
      <Skeleton className="h-[150px] w-full" />
    </div>
  );
}

function MalformedSection({ label }: { label: string }) {
  const titleId = `${DIAGNOSTICS_SURFACE_V2_MALFORMED_TEST_ID}-${label.toLowerCase()}`;
  return (
    <Alert
      aria-labelledby={titleId}
      data-testid={DIAGNOSTICS_SURFACE_V2_MALFORMED_TEST_ID}
      variant="warning"
    >
      <AlertTitle id={titleId}>{label} could not be read</AlertTitle>
      <AlertDescription>
        This build received {label} data it cannot interpret, so nothing is
        shown for it. The other sections are unaffected.
      </AlertDescription>
    </Alert>
  );
}

function UnservableSection({
  label,
  reason,
}: {
  label: string;
  reason: string;
}) {
  return (
    <div data-testid={DIAGNOSTICS_SURFACE_V2_UNSERVABLE_TEST_ID}>
      <EmptyState
        description={reason}
        icon={MonitorOffIcon}
        size="compact"
        title={`${label} is not collected here`}
        titleAs="h2"
      />
    </div>
  );
}

function diagnosticsSectionLabel(sectionId: DiagnosticsSectionId): string {
  return (
    DIAGNOSTICS_SECTIONS.find((section) => section.id === sectionId)?.label ??
    sectionId
  );
}

function sectionBody({
  coverageAxisLabels,
  logs,
  sectionId,
  source,
}: {
  coverageAxisLabels: DiagnosticsSurfaceV2Props["coverageAxisLabels"];
  logs: ReactNode | null;
  sectionId: DiagnosticsSectionId;
  source: DiagnosticsSource;
}): ReactNode {
  if (sectionId === DiagnosticsSectionId.Logs) {
    return logs;
  }
  if (source.unservableReason !== null) {
    return (
      <UnservableSection
        label={diagnosticsSectionLabel(sectionId)}
        reason={source.unservableReason}
      />
    );
  }
  const { payload } = source;
  if (payload === null) {
    return source.status === DiagnosticsTransportStatus.Loading ? (
      <DiagnosticsSkeleton />
    ) : null;
  }
  if (
    DIAGNOSTICS_OPTIONAL_READ_SECTION_IDS.includes(sectionId) &&
    !source.settledSections.includes(sectionId)
  ) {
    return <DiagnosticsSkeleton />;
  }

  switch (sectionId) {
    case DiagnosticsSectionId.Repos: {
      const repos = readReposSection(payload);
      return repos === null ? (
        <MalformedSection label="Repos" />
      ) : (
        <ReposSection repos={repos} />
      );
    }
    case DiagnosticsSectionId.Backfill: {
      const backfill = readBackfillSection(payload);
      return backfill === null ? (
        <MalformedSection label="Backfill" />
      ) : (
        <BackfillSection backfill={backfill} />
      );
    }
    case DiagnosticsSectionId.Links: {
      const links = readLinksSection(payload);
      return links === null ? (
        <MalformedSection label="Links" />
      ) : (
        <LinksSection
          linkStats={links.linkStats}
          linkTotals={links.linkTotals}
        />
      );
    }
    case DiagnosticsSectionId.Withheld: {
      const withheld = readWithheldSection(payload);
      return withheld === null ? (
        <MalformedSection label="Withheld" />
      ) : (
        <WithheldSection scans={withheld.scans} withheld={withheld.withheld} />
      );
    }
    case DiagnosticsSectionId.Coverage: {
      const coverage = readCoverageSection(payload);
      return coverage === null ? (
        <MalformedSection label="Coverage" />
      ) : (
        <CoverageSection
          axisLabels={coverageAxisLabels}
          coverage={coverage.coverage}
        />
      );
    }
    default: {
      const unreachable: never = sectionId;
      return unreachable;
    }
  }
}

export const DIAGNOSTICS_SURFACE_DESCRIPTION =
  "Gateway health, logs, backfill state and withheld data.";

export const DIAGNOSTICS_SURFACE_V2_TEST_ID = "diagnostics-surface-v2";

export const DIAGNOSTICS_SURFACE_V2_UNAVAILABLE_TEST_ID =
  "diagnostics-surface-v2-unavailable";
export const DIAGNOSTICS_SURFACE_V2_MALFORMED_TEST_ID =
  "diagnostics-surface-v2-malformed";
export const DIAGNOSTICS_SURFACE_V2_LOADING_TEST_ID =
  "diagnostics-surface-v2-loading";
export const DIAGNOSTICS_SURFACE_V2_UNSERVABLE_TEST_ID =
  "diagnostics-surface-v2-unservable";

export const DIAGNOSTICS_REFRESH_LABEL = "Refresh";
