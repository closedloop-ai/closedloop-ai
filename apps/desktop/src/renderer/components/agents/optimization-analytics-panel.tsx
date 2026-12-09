import { Badge } from "@closedloop-ai/design-system/components/ui/badge";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import type {
  ComponentModelTrendResponse,
  SkillLoadedResponse,
  SubagentFrequencyResponse,
} from "@repo/api/src/types/agent-component";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { useEffect, useState } from "react";

const TREND_DAYS = 30;

export type OptimizationTarget = {
  kind: string;
  key: string;
  name: string;
  fingerprint?: string;
  shortFingerprint?: string;
};

function isVersionScoped(target: OptimizationTarget): boolean {
  return Boolean(target.fingerprint);
}

type Phase = "loading" | "ready" | "error";

export function OptimizationAnalyticsPanel({
  target,
}: {
  target: OptimizationTarget;
}) {
  return (
    <div
      className="flex flex-col gap-6 p-4"
      data-testid="optimization-analytics-panel"
    >
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold text-sm">Optimization · {target.name}</h2>
        <p className="text-muted-foreground text-xs">
          {target.shortFingerprint
            ? `This version · #${target.shortFingerprint}`
            : "All versions of this component"}
        </p>
      </div>
      {target.kind === "skill" ? <SkillLoadedCard target={target} /> : null}
      {target.kind === "subagent" ? (
        <SubagentFrequencyCard target={target} />
      ) : null}
      <ModelTrendCard target={target} />
    </div>
  );
}

function ModelTrendCard({ target }: { target: OptimizationTarget }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<ComponentModelTrendResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    const db = window.desktopApi?.db;
    const trend = target.fingerprint
      ? db?.getComponentModelTrend(
          target.kind,
          target.key,
          undefined,
          TREND_DAYS,
          target.fingerprint
        )
      : db?.getComponentModelTrend(
          target.kind,
          target.key,
          undefined,
          TREND_DAYS
        );
    trend
      ?.then((res) => {
        if (!cancelled) {
          setData(res);
          setPhase("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPhase("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target.kind, target.key, target.fingerprint]);

  const estimatedCostLabel = TOTAL_ESTIMATED_COST_LABEL;
  if (phase === "loading") {
    return <Skeleton className="h-24 w-full" data-testid="trend-loading" />;
  }
  if (phase === "error" || !data) {
    return (
      <p className="text-muted-foreground text-sm" data-testid="trend-error">
        Could not load token trend.
      </p>
    );
  }
  return (
    <section data-testid="model-trend-card">
      <h3 className="mb-2 font-medium text-xs">
        Token trend ({data.windowDays}d)
      </h3>
      {data.points.length === 0 ? (
        <p className="text-muted-foreground text-sm" data-testid="trend-empty">
          {isVersionScoped(target)
            ? `No usage for this version in the last ${data.windowDays} days.`
            : `No usage recorded in the last ${data.windowDays} days.`}
        </p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left">Day</th>
              <th className="text-left">Model</th>
              <th className="text-right">In</th>
              <th className="text-right">Out</th>
              <th className="text-right">{estimatedCostLabel}</th>
            </tr>
          </thead>
          <tbody data-testid="trend-rows">
            {data.points.map((p) => (
              <tr key={`${p.day}:${p.model}`}>
                <td>{p.day}</td>
                <td className="truncate">{p.model}</td>
                <td className="text-right">{p.inputTokens}</td>
                <td className="text-right">{p.outputTokens}</td>
                <td className="text-right">
                  {p.estimatedCostUsd === null
                    ? "—"
                    : `$${p.estimatedCostUsd.toFixed(2)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function SubagentFrequencyCard({ target }: { target: OptimizationTarget }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<SubagentFrequencyResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    const db = window.desktopApi?.db;
    const frequency = target.fingerprint
      ? db?.getSubagentFrequency(target.key, TREND_DAYS, target.fingerprint)
      : db?.getSubagentFrequency(target.key, TREND_DAYS);
    frequency
      ?.then((res) => {
        if (!cancelled) {
          setData(res);
          setPhase("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPhase("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target.key, target.fingerprint]);

  if (phase === "loading") {
    return <Skeleton className="h-16 w-full" data-testid="frequency-loading" />;
  }
  if (phase === "error" || !data) {
    return (
      <p
        className="text-muted-foreground text-sm"
        data-testid="frequency-error"
      >
        Could not load pull-in frequency.
      </p>
    );
  }
  const totalSessions = data.points.reduce((sum, p) => sum + p.sessionCount, 0);
  return (
    <section data-testid="subagent-frequency-card">
      <h3 className="mb-1 font-medium text-xs">Pull-in frequency</h3>
      <p className="text-muted-foreground text-sm">
        {isVersionScoped(target)
          ? `This version invoked across ${totalSessions} session${totalSessions === 1 ? "" : "s"} in the last ${data.windowDays} days.`
          : `Invoked across ${totalSessions} session${totalSessions === 1 ? "" : "s"} in the last ${data.windowDays} days.`}
      </p>
    </section>
  );
}

function SkillLoadedCard({ target }: { target: OptimizationTarget }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<SkillLoadedResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    const db = window.desktopApi?.db;
    const skillLoaded = target.fingerprint
      ? db?.isSkillLoaded(target.key, target.fingerprint)
      : db?.isSkillLoaded(target.key);
    skillLoaded
      ?.then((res) => {
        if (!cancelled) {
          setData(res);
          setPhase("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPhase("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target.key, target.fingerprint]);

  if (phase === "loading") {
    return <Skeleton className="h-8 w-40" data-testid="skill-loaded-loading" />;
  }
  if (phase === "error" || !data) {
    return null;
  }
  const skillBadge = resolveSkillBadge(data, isVersionScoped(target));
  return (
    <section data-testid="skill-loaded-card">
      <Badge variant={skillBadge.variant}>{skillBadge.label}</Badge>
      <span className="ml-2 text-muted-foreground text-xs">
        {data.totalInvocations} invocation
        {data.totalInvocations === 1 ? "" : "s"}
      </span>
    </section>
  );
}

function resolveSkillBadge(
  data: SkillLoadedResponse,
  versionScoped: boolean
): { variant: "success" | "warning" | "secondary"; label: string } {
  const loaded = data.existsInInventory && data.hasUsage;
  if (loaded) {
    return { variant: "success", label: "Skill loading" };
  }
  if (versionScoped) {
    return { variant: "secondary", label: "No usage for this version" };
  }
  return { variant: "warning", label: "Not loading" };
}
