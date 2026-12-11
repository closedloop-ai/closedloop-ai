import {
  Alert,
  AlertDescription,
} from "@closedloop-ai/design-system/components/ui/alert";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@closedloop-ai/design-system/components/ui/tabs";
import { BackfillSection } from "@repo/app/diagnostics/components/backfill-section";
import { CoverageSection } from "@repo/app/diagnostics/components/coverage-section";
import { DIAGNOSTICS_SURFACE_DESCRIPTION } from "@repo/app/diagnostics/components/diagnostics-surface-v2";
import { LinksSection } from "@repo/app/diagnostics/components/links-section";
import { ReposSection } from "@repo/app/diagnostics/components/repos-section";
import { WithheldSection } from "@repo/app/diagnostics/components/withheld-section";
import {
  DEFAULT_DIAGNOSTICS_SECTION_ID,
  DiagnosticsSectionId,
} from "@repo/app/diagnostics/lib/diagnostics-sections";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACTIVITY_COVERAGE_AXIS_LABELS,
  type DiagnosticsData,
} from "../../../shared/diagnostics-contract";
import {
  DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY,
  DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY,
} from "../../../shared/feature-flags-labs-detail";
import { cleanIpcError } from "../../clean-ipc-error";
import { useCancelledRef } from "../../hooks/use-cancelled-ref";
import { pageTitleForNav } from "../../navigation/nav-config";
import { NavId } from "../../navigation/route-table";
import { PageShell } from "../layout/page-shell";
import { LogsPanel } from "./LogsPanel";

const AUTO_REFRESH_MS = 5000;
const DEFAULT_TAB: string = DEFAULT_DIAGNOSTICS_SECTION_ID;
const COVERAGE_TAB: string = DiagnosticsSectionId.Coverage;

function DiagnosticsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-[200px] w-full" />
      <Skeleton className="h-[150px] w-full" />
    </div>
  );
}

function renderTabContent(
  loading: boolean,
  data: DiagnosticsData | null,
  tab: string,
  coverageSettled: boolean
): React.ReactNode {
  if (loading && !data) {
    return <DiagnosticsSkeleton />;
  }
  if (!data) {
    return null;
  }
  if (tab === COVERAGE_TAB && !coverageSettled) {
    return <DiagnosticsSkeleton />;
  }
  switch (tab) {
    case DiagnosticsSectionId.Repos:
      return <ReposSection repos={data.repos} />;
    case DiagnosticsSectionId.Backfill:
      return <BackfillSection backfill={data.backfill} />;
    case DiagnosticsSectionId.Links:
      return (
        <LinksSection linkStats={data.linkStats} linkTotals={data.linkTotals} />
      );
    case DiagnosticsSectionId.Withheld:
      return (
        <WithheldSection
          scans={data.opencodeWithheldScans}
          withheld={data.opencodeWithheld}
        />
      );
    case COVERAGE_TAB:
      return (
        <CoverageSection
          axisLabels={ACTIVITY_COVERAGE_AXIS_LABELS}
          coverage={data.activityCoverage}
        />
      );
    default:
      return null;
  }
}

export function DiagnosticsLegacyBody({
  isActive = true,
}: Readonly<{ isActive?: boolean }>) {
  const [data, setData] = useState<DiagnosticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const loadingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const cancelled = useCancelledRef();
  const [lastLoad, setLastLoad] = useState<{
    seq: number;
    withCoverage: boolean;
  } | null>(null);
  const withheldEnabled = useFeatureFlagEnabled(
    DESKTOP_OPENCODE_WITHHELD_DIAGNOSTICS_FEATURE_FLAG_KEY
  );
  const coverageEnabled = useFeatureFlagEnabled(
    DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY
  );
  const [tab, setTab] = useState(DEFAULT_TAB);
  const wantCoverage = coverageEnabled && tab === COVERAGE_TAB;

  const load = useCallback(async () => {
    if (loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    const settleLoad = () => {
      loadSeqRef.current += 1;
      setLastLoad({ seq: loadSeqRef.current, withCoverage: wantCoverage });
    };
    try {
      const result = await window.desktopApi.db.getDiagnostics({
        includeActivityCoverage: wantCoverage,
      });
      if (!cancelled.current) {
        setData(result);
        settleLoad();
      }
    } catch (loadError) {
      if (!cancelled.current) {
        setError(cleanIpcError(loadError, "Failed to load diagnostics"));
        settleLoad();
      }
    } finally {
      if (!cancelled.current) {
        setLoading(false);
      }
      loadingRef.current = false;
    }
  }, [cancelled, wantCoverage]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    load().catch(() => {});
  }, [isActive, load]);

  useEffect(() => {
    if (
      isActive &&
      lastLoad !== null &&
      lastLoad.withCoverage !== wantCoverage
    ) {
      load().catch(() => {});
    }
  }, [isActive, lastLoad, wantCoverage, load]);

  useEffect(() => {
    if (!(isActive && autoRefresh)) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = () => {
      timer = setTimeout(async () => {
        await load();
        if (!cancelled) {
          tick();
        }
      }, AUTO_REFRESH_MS);
    };

    tick();

    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [isActive, autoRefresh, load]);

  const coverageSettled = lastLoad?.withCoverage === true;

  const handleRefresh = useCallback(() => {
    load().catch(() => {});
  }, [load]);

  return (
    <PageShell
      actions={
        <div className="flex items-center gap-2">
          <Button
            onClick={() => setAutoRefresh((v) => !v)}
            size="sm"
            variant="outline"
          >
            {autoRefresh ? "Pause" : "Resume"}
          </Button>
          <Button
            disabled={loading}
            onClick={handleRefresh}
            size="sm"
            variant="outline"
          >
            Refresh
          </Button>
        </div>
      }
      description={DIAGNOSTICS_SURFACE_DESCRIPTION}
      title={pageTitleForNav(NavId.Diagnostics)}
    >
      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Tabs onValueChange={setTab} value={tab}>
        <TabsList>
          <TabsTrigger value={DiagnosticsSectionId.Repos}>Repos</TabsTrigger>
          <TabsTrigger value={DiagnosticsSectionId.Backfill}>
            Backfill
          </TabsTrigger>
          <TabsTrigger value={DiagnosticsSectionId.Links}>Links</TabsTrigger>
          {withheldEnabled && (
            <TabsTrigger value={DiagnosticsSectionId.Withheld}>
              Withheld
            </TabsTrigger>
          )}
          {coverageEnabled && (
            <TabsTrigger value={COVERAGE_TAB}>Coverage</TabsTrigger>
          )}
          <TabsTrigger value={DiagnosticsSectionId.Logs}>
            Gateway Logs
          </TabsTrigger>
        </TabsList>

        <TabsContent value={DiagnosticsSectionId.Repos}>
          {renderTabContent(
            loading,
            data,
            DiagnosticsSectionId.Repos,
            coverageSettled
          )}
        </TabsContent>

        <TabsContent value={DiagnosticsSectionId.Backfill}>
          {renderTabContent(
            loading,
            data,
            DiagnosticsSectionId.Backfill,
            coverageSettled
          )}
        </TabsContent>

        <TabsContent value={DiagnosticsSectionId.Links}>
          {renderTabContent(
            loading,
            data,
            DiagnosticsSectionId.Links,
            coverageSettled
          )}
        </TabsContent>

        {withheldEnabled && (
          <TabsContent value={DiagnosticsSectionId.Withheld}>
            {renderTabContent(
              loading,
              data,
              DiagnosticsSectionId.Withheld,
              coverageSettled
            )}
          </TabsContent>
        )}

        {coverageEnabled && (
          <TabsContent value={COVERAGE_TAB}>
            {renderTabContent(loading, data, COVERAGE_TAB, coverageSettled)}
          </TabsContent>
        )}

        <TabsContent value={DiagnosticsSectionId.Logs}>
          <LogsPanel />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
