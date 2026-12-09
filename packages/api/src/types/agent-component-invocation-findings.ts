import {
  type AgentComponentFindingsIngestDisposition,
  isAgentComponentFindingsDispositionConsistentWithFunnel,
  isAgentComponentFindingsIngestDisposition,
} from "./agent-component-findings-disposition.ts";
import {
  type AgentComponentFindingsFunnelReading,
  AgentComponentFindingsFunnelState,
  type AgentComponentFindingsInvalidationRate,
  type AgentComponentFindingsProvenanceBreakdown,
  type AgentComponentFindingsStoredFunnel,
  agentComponentFindingsInvalidationRate,
  readAgentComponentFindingsFunnel,
} from "./agent-component-findings-funnel.ts";

export type AgentComponentInvocationFindingsState =
  | typeof AgentComponentFindingsFunnelState.Measured
  | typeof AgentComponentFindingsFunnelState.NotApplicable;

export type AgentComponentInvocationFindingsReadFields = {
  findingsState?: AgentComponentInvocationFindingsState;
  findingsEmitted?: number;
  findingsInvalidated?: number;
  findingsDisposition?: AgentComponentFindingsIngestDisposition;
};

export const AGENT_COMPONENT_INVOCATION_FINDINGS_READ_KEYS = [
  "findingsState",
  "findingsEmitted",
  "findingsInvalidated",
  "findingsDisposition",
] as const satisfies readonly (keyof AgentComponentInvocationFindingsReadFields)[];

type UnlistedFindingsReadKey = Exclude<
  keyof AgentComponentInvocationFindingsReadFields,
  (typeof AGENT_COMPONENT_INVOCATION_FINDINGS_READ_KEYS)[number]
>;
type AssertNoUnlistedFindingsReadKey<T extends never> = T;
export type FindingsReadKeysAreCovered =
  AssertNoUnlistedFindingsReadKey<UnlistedFindingsReadKey>;

export type AgentComponentInvocationFindingsSource = {
  funnel?: AgentComponentFindingsStoredFunnel | null;
  kindDeclaresNoFindingsOutput?: boolean;
  disposition?: unknown;
};

export function agentComponentInvocationFindingsFields(
  source: AgentComponentInvocationFindingsSource
): AgentComponentInvocationFindingsReadFields {
  const { funnel, kindDeclaresNoFindingsOutput = false } = source;
  const reading = readAgentComponentFindingsFunnel(
    funnel,
    kindDeclaresNoFindingsOutput
  );
  const measured = reading.state === AgentComponentFindingsFunnelState.Measured;
  const disposition = projectedFindingsDisposition(
    source.disposition,
    measured
  );
  if (measured) {
    return {
      findingsState: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: reading.findingsEmitted,
      findingsInvalidated: reading.findingsInvalidated,
      ...disposition,
    };
  }
  if (reading.state === AgentComponentFindingsFunnelState.NotApplicable) {
    return {
      findingsState: AgentComponentFindingsFunnelState.NotApplicable,
      ...disposition,
    };
  }
  return { ...disposition };
}

function projectedFindingsDisposition(
  cell: unknown,
  funnelPresent: boolean
): Pick<AgentComponentInvocationFindingsReadFields, "findingsDisposition"> {
  if (!isAgentComponentFindingsIngestDisposition(cell)) {
    return {};
  }
  return isAgentComponentFindingsDispositionConsistentWithFunnel(
    cell,
    funnelPresent
  )
    ? { findingsDisposition: cell }
    : {};
}

export function readAgentComponentInvocationFindings(
  row: AgentComponentInvocationFindingsReadFields
): AgentComponentFindingsFunnelReading {
  if (
    row.findingsEmitted !== undefined &&
    row.findingsInvalidated !== undefined
  ) {
    const reading = readAgentComponentFindingsFunnel({
      findingsEmitted: row.findingsEmitted,
      findingsInvalidated: row.findingsInvalidated,
    });
    if (reading.state === AgentComponentFindingsFunnelState.Measured) {
      return reading;
    }
  }
  if (row.findingsState === AgentComponentFindingsFunnelState.NotApplicable) {
    return { state: AgentComponentFindingsFunnelState.NotApplicable };
  }
  return { state: AgentComponentFindingsFunnelState.Unknown };
}

export type AgentComponentInvocationFindingsInvalidationRate =
  | {
      known: false;
      reportingInvocations: number;
      populationInvocations: number;
      bySource: AgentComponentFindingsProvenanceBreakdown;
    }
  | {
      known: true;
      rate: number;
      findingsEmitted: number;
      findingsInvalidated: number;
      reportingInvocations: number;
      populationInvocations: number;
      bySource: AgentComponentFindingsProvenanceBreakdown;
    };

export function agentComponentInvocationFindingsInvalidationRate(
  rows: readonly AgentComponentInvocationFindingsReadFields[]
): AgentComponentInvocationFindingsInvalidationRate {
  const rate: AgentComponentFindingsInvalidationRate =
    agentComponentFindingsInvalidationRate(
      rows.map(readAgentComponentInvocationFindings)
    );
  const population = {
    reportingInvocations: rate.reportingComponents,
    populationInvocations: rate.populationComponents,
    bySource: rate.bySource,
  };
  if (!rate.known) {
    return { known: false, ...population };
  }
  return {
    known: true,
    rate: rate.rate,
    findingsEmitted: rate.findingsEmitted,
    findingsInvalidated: rate.findingsInvalidated,
    ...population,
  };
}
