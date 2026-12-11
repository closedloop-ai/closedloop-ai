"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { CellText } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import type {
  DetailsConfig,
  DetailsField,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  DetailsTabArtifactType,
  type DetailsTabConfig,
  DetailsTabFieldId as F,
  shippedDetailsTabConfig,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { automaticField } from "@repo/app/shared/lib/details-field-constructors";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { createElement } from "react";
import {
  formatCodexRateLimitWindow,
  formatCodexRateLimitWindowLabel,
} from "../../lib/codex-rate-limit-format";
import {
  type CodexRateLimitWindowView,
  extractCodexRuntimeMetadata,
} from "./codex-runtime-metadata";
import { deriveCacheWriteTtlBreakdown } from "./session-cache-write-ttl";
import {
  extractSessionLaunchAttribution,
  formatAttributedSkill,
  formatPromptSource,
  LAUNCH_THREAD_SOURCE_LABELS,
  LAUNCH_THREAD_SOURCE_UNKNOWN_EXPLANATION,
  SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL,
} from "./session-launch-attribution-view";
import { useSessionMetricEvidence } from "./session-metric-evidence";

export function sessionDetailsTabConfig(
  base: DetailsConfig,
  session: AgentSessionDetail
): DetailsTabConfig {
  const config = shippedDetailsTabConfig(DetailsTabArtifactType.Session, base);
  return {
    ...config,
    base: {
      ...config.base,
      core: [
        ...base.core,
        ...runtimeRows(session),
        ...launchRows(session),
        ...cacheRows(session),
        ...workRows(session),
      ],
    },
  };
}

function textRow(
  id: F,
  label: string,
  value: string,
  explanation?: string
): DetailsField<F> {
  return automaticField(id, label, {
    kind: "custom",
    render: () => (
      <CellText className="flex-wrap gap-x-2">
        <span className="min-w-0 break-words font-mono">{value}</span>
        {explanation ? (
          <span className="text-muted-foreground text-xs">{explanation}</span>
        ) : null}
      </CellText>
    ),
  });
}

function runtimeRows(session: AgentSessionDetail): DetailsField<F>[] {
  const runtime = extractCodexRuntimeMetadata(session.metadata);
  if (!runtime) {
    return [];
  }
  const fields: DetailsField<F>[] = [];
  if (runtime.modelContextWindow !== null) {
    const used = runtime.contextWindowUtilizationPercent;
    const utilization =
      used === null ? "" : ` | ${Math.round(used)}% used (latest turn)`;
    fields.push(
      textRow(
        F.ContextWindow,
        "Context window",
        `${formatNumber(runtime.modelContextWindow)} tokens${utilization}`
      )
    );
  }
  const tokens = runtime.latestTokenUsage;
  if (tokens !== null) {
    fields.push(
      textRow(
        F.LatestTurnTokens,
        "Latest turn tokens",
        `${formatNumber(tokens.input)} in | ${formatNumber(tokens.output)} out | ${formatNumber(tokens.cacheRead)} cache read | ${formatNumber(tokens.cacheWrite)} cache write`
      )
    );
  }
  fields.push(
    ...rateLimitRow(F.RateLimitPrimary, runtime.rateLimits?.primary),
    ...rateLimitRow(F.RateLimitSecondary, runtime.rateLimits?.secondary)
  );
  return fields;
}

function rateLimitRow(
  id: F,
  window: CodexRateLimitWindowView | null | undefined
): DetailsField<F>[] {
  if (!window) {
    return [];
  }
  const label = formatCodexRateLimitWindowLabel(window.windowMinutes);
  return [
    textRow(
      id,
      label ? `Rate limit (${label})` : "Rate limit",
      formatCodexRateLimitWindow(window)
    ),
  ];
}

function launchRows(session: AgentSessionDetail): DetailsField<F>[] {
  const launch = extractSessionLaunchAttribution(session.metadata);
  if (!launch) {
    return [];
  }
  const fields: DetailsField<F>[] = [];
  if (launch.threadSource !== null) {
    const depth = launch.depth === null ? "" : ` (depth ${launch.depth})`;
    fields.push(
      textRow(
        F.Thread,
        "Thread",
        `${LAUNCH_THREAD_SOURCE_LABELS[launch.threadSource]}${depth}`,
        launch.threadSource === LaunchThreadSource.Unknown
          ? LAUNCH_THREAD_SOURCE_UNKNOWN_EXPLANATION
          : undefined
      )
    );
  }
  if (launch.agentRole !== null) {
    const nickname =
      launch.agentNickname === null ? "" : ` (${launch.agentNickname})`;
    fields.push(
      textRow(F.AgentRole, "Agent role", `${launch.agentRole}${nickname}`)
    );
  }
  const skill = formatAttributedSkill(launch);
  if (skill) {
    fields.push(
      textRow(
        F.FirstSkill,
        SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL,
        skill.value,
        skill.explanation
      )
    );
  }
  if (launch.promptSource !== null) {
    fields.push(
      textRow(
        F.PromptSource,
        "Prompt source",
        formatPromptSource(launch.promptSource)
      )
    );
  }
  return fields;
}

function cacheRows(session: AgentSessionDetail): DetailsField<F>[] {
  const split = deriveCacheWriteTtlBreakdown(session.tokenUsageByModel);
  return split
    ? [
        textRow(
          F.CacheWriteTtl,
          "Cache Write",
          `${formatNumber(split.ephemeral5mInputTokens)} (5m TTL) | ${formatNumber(split.ephemeral1hInputTokens)} (1h TTL)`
        ),
      ]
    : [];
}

function workRows(session: AgentSessionDetail): DetailsField<F>[] {
  return [
    workRow(F.TurnCount, "Turns", session),
    workRow(F.SteerCount, "Steers", session),
  ];
}

function workRow(
  id: typeof F.TurnCount | typeof F.SteerCount,
  label: string,
  session: AgentSessionDetail
): DetailsField<F> {
  // ISS-13169: an unrecorded count draws its dash and sentence (ISS-5581).
  return automaticField(id, label, {
    kind: "custom",
    render: () => createElement(SessionWorkCountCell, { id, session }),
  });
}

function SessionWorkCountCell({
  id,
  session,
}: {
  id: typeof F.TurnCount | typeof F.SteerCount;
  session: AgentSessionDetail;
}) {
  const work = useSessionMetricEvidence(session).work;
  const value = id === F.TurnCount ? work.turns : work.steeringEpisodes;
  const explanation =
    id === F.TurnCount ? work.turnExplanation : work.steerExplanation;
  return (
    <CellText className="flex-wrap gap-x-2">
      {value == null ? <GridEmptyValue /> : formatNumber(value)}
      {explanation ? (
        <span className="text-muted-foreground text-xs">{explanation}</span>
      ) : null}
    </CellText>
  );
}
