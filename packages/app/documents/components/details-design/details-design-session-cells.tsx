"use client";

import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import {
  joinPropertySentences,
  resolveMetricProvenanceNote,
  SessionProvenanceMetric,
} from "@repo/app/agents/components/detail/session-metric-provenance";
import { SESSION_COST_POPULATION_NOTE } from "@repo/app/agents/components/detail/session-population-notes";
import { SessionCostValue } from "@repo/app/agents/components/detail/values/session-cost-value";
import {
  costLabelIsFigure,
  deriveCostAvailability,
  deriveSessionCostLabel,
  hasRecordedTokenUsage,
} from "@repo/app/agents/lib/cost-availability";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";

const SESSION = createAgentSessionDetailFixture({
  authoritativeCostUsd: 4.1,
  evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
});

function useDisclosures() {
  return {
    evidence: true,
    population:
      useFeatureFlagEnabledOptional(
        SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY
      ) === true,
  };
}

function Explained({
  children,
  explanation,
}: {
  children: ReactNode;
  explanation: string | undefined;
}) {
  if (!explanation) {
    return <span className="px-1">{children}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className="rounded px-1 text-left underline decoration-dotted underline-offset-4"
          type="button"
        >
          {children}
          <span className="sr-only"> {explanation}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm">{explanation}</TooltipContent>
    </Tooltip>
  );
}

const COST_PAIR_LAYOUT =
  "[&_.prd-cost-figure]:inline-flex [&_.prd-cost-figure]:items-baseline [&_.prd-cost-figure]:gap-1 [&_.prd-cost-pair]:inline-flex [&_.prd-cost-pair]:gap-3 [&_.prd-cost-source]:text-muted-foreground [&_.prd-cost-source]:text-xs";

export function SessionCostCell() {
  const disclose = useDisclosures();
  const figure = costLabelIsFigure(deriveCostAvailability(SESSION));
  return (
    <span className={COST_PAIR_LAYOUT}>
      <Explained
        explanation={joinPropertySentences(
          disclose.population && figure ? SESSION_COST_POPULATION_NOTE : null,
          resolveMetricProvenanceNote({
            disclosureEnabled: disclose.evidence,
            evidenceCoverage: SESSION.evidenceCoverage,
            metric: SessionProvenanceMetric.Cost,
            valueIsSourceBacked: figure && hasRecordedTokenUsage(SESSION),
          })
        )}
      >
        <SessionCostValue
          estimate={deriveSessionCostLabel(SESSION)}
          session={SESSION}
        />
      </Explained>
    </span>
  );
}
