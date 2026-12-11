import { z } from "zod";
import type { AgentComponentFindingsIngestDisposition } from "./agent-component-findings-disposition.ts";
import {
  isAgentComponentFindingsDispositionConsistentWithFunnel,
  isAgentComponentFindingsIngestDisposition,
} from "./agent-component-findings-disposition.ts";
import {
  AgentComponentFindingsProvenance,
  isAgentComponentFindingsIngestRoute,
  isAgentComponentFindingsProvenance,
} from "./agent-component-findings-provenance.ts";

export type AgentComponentFindingsFunnel = {
  findingsEmitted: number;
  findingsInvalidated: number;
  findingsProvenance: AgentComponentFindingsProvenance;
};

export type AgentComponentFindingsStoredFunnel = Omit<
  AgentComponentFindingsFunnel,
  "findingsProvenance"
> & {
  findingsProvenance?: unknown;
};

export const AgentComponentFindingsFunnelState = {
  Unknown: "unknown",
  Measured: "measured",
  NotApplicable: "not_applicable",
} as const;
export type AgentComponentFindingsFunnelState =
  (typeof AgentComponentFindingsFunnelState)[keyof typeof AgentComponentFindingsFunnelState];

export type AgentComponentFindingsFunnelReading =
  | { state: typeof AgentComponentFindingsFunnelState.Unknown }
  | { state: typeof AgentComponentFindingsFunnelState.NotApplicable }
  | {
      state: typeof AgentComponentFindingsFunnelState.Measured;
      findingsEmitted: number;
      findingsInvalidated: number;
      findingsConfirmed: number;
      findingsProvenance: AgentComponentFindingsProvenance;
    };

export type AgentComponentFindingsProvenanceTally = {
  reportingComponents: number;
  findingsEmitted: number;
  findingsInvalidated: number;
  representable: boolean;
};

export type AgentComponentFindingsProvenanceBreakdown = Record<
  AgentComponentFindingsProvenance,
  AgentComponentFindingsProvenanceTally
>;

export type AgentComponentFindingsInvalidationRate =
  | {
      known: false;
      reportingComponents: number;
      populationComponents: number;
      bySource: AgentComponentFindingsProvenanceBreakdown;
    }
  | {
      known: true;
      rate: number;
      findingsEmitted: number;
      findingsInvalidated: number;
      reportingComponents: number;
      populationComponents: number;
      bySource: AgentComponentFindingsProvenanceBreakdown;
    };

const agentComponentFindingsCountSchema = z
  .number()
  .refine((value) => Number.isSafeInteger(value) && value >= 0);

const agentComponentFindingsProvenanceSchema =
  z.custom<AgentComponentFindingsProvenance>((value) =>
    isAgentComponentFindingsIngestRoute(value)
  );

const agentComponentFindingsFunnelShape: {
  [Key in keyof AgentComponentFindingsFunnel]: z.ZodType<
    AgentComponentFindingsFunnel[Key]
  >;
} = {
  findingsEmitted: agentComponentFindingsCountSchema,
  findingsInvalidated: agentComponentFindingsCountSchema,
  findingsProvenance: agentComponentFindingsProvenanceSchema,
};

export const AGENT_COMPONENT_FINDINGS_FUNNEL_INGEST_KEYS: readonly (keyof AgentComponentFindingsFunnel)[] =
  Object.keys(
    agentComponentFindingsFunnelShape
  ) as readonly (keyof AgentComponentFindingsFunnel)[];

export const AGENT_COMPONENT_FINDINGS_FUNNEL_COUNT_KEYS: readonly Exclude<
  keyof AgentComponentFindingsFunnel,
  "findingsProvenance"
>[] = AGENT_COMPONENT_FINDINGS_FUNNEL_INGEST_KEYS.filter(
  (key) => key !== "findingsProvenance"
) as readonly Exclude<
  keyof AgentComponentFindingsFunnel,
  "findingsProvenance"
>[];

function invalidatedWithinEmitted(funnel: {
  findingsEmitted: number;
  findingsInvalidated: number;
}): boolean {
  return funnel.findingsInvalidated <= funnel.findingsEmitted;
}

const agentComponentFindingsFunnelObject = z.object(
  agentComponentFindingsFunnelShape
);

const agentComponentFindingsFunnelSchema =
  agentComponentFindingsFunnelObject.refine(invalidatedWithinEmitted);

const agentComponentFindingsStoredFunnelSchema =
  agentComponentFindingsFunnelObject
    .omit({ findingsProvenance: true })
    .extend({ findingsProvenance: z.unknown().optional() })
    .refine(invalidatedWithinEmitted);

export function isAgentComponentFindingsFunnel(
  value: unknown
): value is AgentComponentFindingsFunnel {
  return agentComponentFindingsFunnelSchema.safeParse(value).success;
}

export function isAgentComponentFindingsStoredFunnel(
  value: unknown
): value is AgentComponentFindingsStoredFunnel {
  return agentComponentFindingsStoredFunnelSchema.safeParse(value).success;
}

export function agentComponentFindingsConfirmed(
  funnel: Pick<
    AgentComponentFindingsFunnel,
    "findingsEmitted" | "findingsInvalidated"
  >
): number {
  return funnel.findingsEmitted - funnel.findingsInvalidated;
}

export function readAgentComponentFindingsFunnel(
  funnel: AgentComponentFindingsStoredFunnel | null | undefined,
  kindDeclaresNoFindingsOutput = false
): AgentComponentFindingsFunnelReading {
  const parsed = agentComponentFindingsStoredFunnelSchema.safeParse(funnel);
  if (!parsed.success) {
    return {
      state: kindDeclaresNoFindingsOutput
        ? AgentComponentFindingsFunnelState.NotApplicable
        : AgentComponentFindingsFunnelState.Unknown,
    };
  }
  return {
    state: AgentComponentFindingsFunnelState.Measured,
    findingsEmitted: parsed.data.findingsEmitted,
    findingsInvalidated: parsed.data.findingsInvalidated,
    findingsConfirmed: agentComponentFindingsConfirmed(parsed.data),
    findingsProvenance: isAgentComponentFindingsProvenance(
      parsed.data.findingsProvenance
    )
      ? parsed.data.findingsProvenance
      : AgentComponentFindingsProvenance.Unresolved,
  };
}

export function agentComponentFindingsInvalidationRate(
  readings: readonly AgentComponentFindingsFunnelReading[]
): AgentComponentFindingsInvalidationRate {
  let findingsEmitted = 0;
  let findingsInvalidated = 0;
  let reportingComponents = 0;
  const bySource = emptyAgentComponentFindingsProvenanceBreakdown();
  for (const reading of readings) {
    if (reading.state !== AgentComponentFindingsFunnelState.Measured) {
      continue;
    }
    reportingComponents += 1;
    findingsEmitted += reading.findingsEmitted;
    findingsInvalidated += reading.findingsInvalidated;
    const tally = bySource[reading.findingsProvenance];
    tally.reportingComponents += 1;
    tally.findingsEmitted += reading.findingsEmitted;
    tally.findingsInvalidated += reading.findingsInvalidated;
    tally.representable =
      Number.isSafeInteger(tally.findingsEmitted) &&
      Number.isSafeInteger(tally.findingsInvalidated);
  }
  const aggregateIsRepresentable =
    Number.isSafeInteger(findingsEmitted) &&
    Number.isSafeInteger(findingsInvalidated);
  if (!aggregateIsRepresentable || findingsEmitted === 0) {
    return {
      known: false,
      reportingComponents,
      populationComponents: readings.length,
      bySource,
    };
  }
  return {
    known: true,
    rate: findingsInvalidated / findingsEmitted,
    findingsEmitted,
    findingsInvalidated,
    reportingComponents,
    populationComponents: readings.length,
    bySource,
  };
}

function emptyAgentComponentFindingsProvenanceBreakdown(): AgentComponentFindingsProvenanceBreakdown {
  return {
    [AgentComponentFindingsProvenance.PluginEmitted]: emptyProvenanceTally(),
    [AgentComponentFindingsProvenance.TranscriptRecovered]:
      emptyProvenanceTally(),
    [AgentComponentFindingsProvenance.Unresolved]: emptyProvenanceTally(),
  };
}

function emptyProvenanceTally(): AgentComponentFindingsProvenanceTally {
  return {
    reportingComponents: 0,
    findingsEmitted: 0,
    findingsInvalidated: 0,
    representable: true,
  };
}

function findingsCountFromCell(
  value: number | bigint | string | null | undefined
): number | undefined {
  if (value == null) {
    return;
  }
  if (typeof value === "string" && value.trim().length === 0) {
    return;
  }
  const parsed = agentComponentFindingsCountSchema.safeParse(Number(value));
  return parsed.success ? parsed.data : undefined;
}

export const AgentComponentFindingsCellsReading = {
  Absent: "absent",
  Invalid: "invalid",
  Measured: "measured",
} as const;
export type AgentComponentFindingsCellsReading =
  (typeof AgentComponentFindingsCellsReading)[keyof typeof AgentComponentFindingsCellsReading];

export type AgentComponentFindingsCellsResult =
  | { reading: typeof AgentComponentFindingsCellsReading.Absent }
  | { reading: typeof AgentComponentFindingsCellsReading.Invalid }
  | {
      reading: typeof AgentComponentFindingsCellsReading.Measured;
      funnel: AgentComponentFindingsStoredFunnel;
    };

export function readStoredAgentComponentFindingsCells(
  emittedCell: number | bigint | string | null | undefined,
  invalidatedCell: number | bigint | string | null | undefined
): AgentComponentFindingsCellsResult {
  if (emittedCell == null && invalidatedCell == null) {
    return { reading: AgentComponentFindingsCellsReading.Absent };
  }
  const findingsEmitted = findingsCountFromCell(emittedCell);
  const findingsInvalidated = findingsCountFromCell(invalidatedCell);
  if (findingsEmitted === undefined || findingsInvalidated === undefined) {
    return { reading: AgentComponentFindingsCellsReading.Invalid };
  }
  const funnel = { findingsEmitted, findingsInvalidated };
  if (!isAgentComponentFindingsStoredFunnel(funnel)) {
    return { reading: AgentComponentFindingsCellsReading.Invalid };
  }
  return { reading: AgentComponentFindingsCellsReading.Measured, funnel };
}

export function storedAgentComponentFindingsFunnel(
  emittedCell: number | bigint | string | null | undefined,
  invalidatedCell: number | bigint | string | null | undefined
): AgentComponentFindingsStoredFunnel | null {
  const result = readStoredAgentComponentFindingsCells(
    emittedCell,
    invalidatedCell
  );
  return result.reading === AgentComponentFindingsCellsReading.Measured
    ? result.funnel
    : null;
}

export type AgentComponentFindingsWireProjection = {
  findingsEmitted?: number;
  findingsInvalidated?: number;
  findingsDisposition?: AgentComponentFindingsIngestDisposition;
};

export function storedAgentComponentFindingsWireProjection(
  emittedCell: number | bigint | string | null | undefined,
  invalidatedCell: number | bigint | string | null | undefined,
  dispositionCell: unknown
): AgentComponentFindingsWireProjection {
  const funnel = storedAgentComponentFindingsFunnel(
    emittedCell,
    invalidatedCell
  );
  const projected: AgentComponentFindingsWireProjection =
    funnel === null
      ? {}
      : {
          findingsEmitted: funnel.findingsEmitted,
          findingsInvalidated: funnel.findingsInvalidated,
        };
  if (!isAgentComponentFindingsIngestDisposition(dispositionCell)) {
    return projected;
  }
  return isAgentComponentFindingsDispositionConsistentWithFunnel(
    dispositionCell,
    projected.findingsEmitted !== undefined
  )
    ? { ...projected, findingsDisposition: dispositionCell }
    : projected;
}
