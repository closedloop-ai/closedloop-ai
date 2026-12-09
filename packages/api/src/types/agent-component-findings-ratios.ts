import { z } from "zod";
import {
  type AgentComponentFindingsFunnelReading,
  AgentComponentFindingsFunnelState,
} from "./agent-component-findings-funnel.ts";
import {
  AGENT_COMPONENT_INVOCATION_COST_FACTOR,
  AgentComponentInvocationUsageMeasurement,
  canonicalAgentComponentInvocationCost,
  isCanonicalAgentComponentInvocationCost,
} from "./agent-component-invocation.ts";

export const AgentComponentFindingsRatioOperand = {
  FindingsEmitted: "findingsEmitted",
  FindingsConfirmed: "findingsConfirmed",
  FindingsCarried: "findingsCarried",
  EstimatedCost: "estimatedCost",
} as const;
export type AgentComponentFindingsRatioOperand =
  (typeof AgentComponentFindingsRatioOperand)[keyof typeof AgentComponentFindingsRatioOperand];

export const AgentComponentFindingsRatioUnknownReason = {
  FunnelUnknown: "funnel_unknown",
  NoEmittedFindings: "no_emitted_findings",
  NoConfirmedFindings: "no_confirmed_findings",
  CarriedNotProduced: "carried_not_produced",
  CarriedInadmissible: "carried_inadmissible",
  NoAttributedCost: "no_attributed_cost",
  CostAccumulatorOverflow: "cost_accumulator_overflow",
} as const;
export type AgentComponentFindingsRatioUnknownReason =
  (typeof AgentComponentFindingsRatioUnknownReason)[keyof typeof AgentComponentFindingsRatioUnknownReason];

export type AgentComponentFindingsRatioUnknown = {
  known: false;
  reason: AgentComponentFindingsRatioUnknownReason;
  absentOperand: AgentComponentFindingsRatioOperand | null;
};

export type AgentComponentFindingsPrecision =
  | AgentComponentFindingsRatioUnknown
  | {
      known: true;
      precision: number;
      falsePositiveRate: number;
      findingsEmitted: number;
      findingsConfirmed: number;
      findingsInvalidated: number;
    };

export type AgentComponentFindingsCarriedRate =
  | AgentComponentFindingsRatioUnknown
  | {
      known: true;
      carriedRate: number;
      findingsCarried: number;
      findingsConfirmed: number;
    };

export type AgentComponentInvocationSpend = {
  estimatedCost: number;
  measurement: AgentComponentInvocationUsageMeasurement;
};

export type AgentComponentRefutedFindingWasteEntry = {
  funnel: AgentComponentFindingsFunnelReading;
  spend?: AgentComponentInvocationSpend;
  fullyAdjudicated: boolean;
};

export type AgentComponentRefutedFindingWasteShortfall = {
  invocationsWithUnknownFunnel: number;
  invocationsWithoutSpend: number;
  invocationsWithInadmissibleSpend: number;
  populationInvocations: number;
};

export type AgentComponentRefutedFindingWaste =
  | (AgentComponentFindingsRatioUnknown &
      AgentComponentRefutedFindingWasteShortfall)
  | ({
      known: true;
      whollyRefutedInvocations: number;
      whollyRefutedCostMeasured: number;
      whollyRefutedCostEstimated: number;
      boundedWasteInvocations: number;
      boundedWasteCostMeasured: number;
      boundedWasteCostEstimated: number;
      invocationsAwaitingVerdict: number;
      reportingInvocations: number;
    } & AgentComponentRefutedFindingWasteShortfall);

type AgentComponentFindingsFunnelMeasured = Extract<
  AgentComponentFindingsFunnelReading,
  { state: typeof AgentComponentFindingsFunnelState.Measured }
>;

function unknown(
  reason: AgentComponentFindingsRatioUnknownReason,
  absentOperand: AgentComponentFindingsRatioOperand | null
): AgentComponentFindingsRatioUnknown {
  return { known: false, reason, absentOperand };
}

const findingsCarriedSchema = z
  .number()
  .refine((value) => Number.isSafeInteger(value) && value >= 0);

function isAdmissibleSpend(value: unknown): value is number {
  return (
    typeof value === "number" && isCanonicalAgentComponentInvocationCost(value)
  );
}

export function agentComponentFindingsPrecision(
  reading: AgentComponentFindingsFunnelReading
): AgentComponentFindingsPrecision {
  if (reading.state !== AgentComponentFindingsFunnelState.Measured) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.FunnelUnknown,
      AgentComponentFindingsRatioOperand.FindingsEmitted
    );
  }
  if (reading.findingsEmitted === 0) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.NoEmittedFindings,
      null
    );
  }
  return {
    known: true,
    precision: reading.findingsConfirmed / reading.findingsEmitted,
    falsePositiveRate: reading.findingsInvalidated / reading.findingsEmitted,
    findingsEmitted: reading.findingsEmitted,
    findingsConfirmed: reading.findingsConfirmed,
    findingsInvalidated: reading.findingsInvalidated,
  };
}

export function agentComponentFindingsCarriedRate(
  reading: AgentComponentFindingsFunnelReading,
  findingsCarried?: number
): AgentComponentFindingsCarriedRate {
  if (reading.state !== AgentComponentFindingsFunnelState.Measured) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.FunnelUnknown,
      AgentComponentFindingsRatioOperand.FindingsConfirmed
    );
  }
  if (findingsCarried === undefined) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.CarriedNotProduced,
      AgentComponentFindingsRatioOperand.FindingsCarried
    );
  }
  if (
    !findingsCarriedSchema.safeParse(findingsCarried).success ||
    findingsCarried > reading.findingsConfirmed
  ) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.CarriedInadmissible,
      AgentComponentFindingsRatioOperand.FindingsCarried
    );
  }
  if (reading.findingsConfirmed === 0) {
    return unknown(
      AgentComponentFindingsRatioUnknownReason.NoConfirmedFindings,
      null
    );
  }
  return {
    known: true,
    carriedRate: findingsCarried / reading.findingsConfirmed,
    findingsCarried,
    findingsConfirmed: reading.findingsConfirmed,
  };
}

type WasteAccumulator = {
  whollyRefutedInvocations: number;
  whollyRefutedUnitsMeasured: number;
  whollyRefutedUnitsEstimated: number;
  boundedWasteInvocations: number;
  boundedWasteUnitsMeasured: number;
  boundedWasteUnitsEstimated: number;
  invocationsAwaitingVerdict: number;
  invocationsWithUnknownFunnel: number;
  invocationsWithoutSpend: number;
  invocationsWithInadmissibleSpend: number;
  reportingInvocations: number;
};

function emptyWaste(): WasteAccumulator {
  return {
    whollyRefutedInvocations: 0,
    whollyRefutedUnitsMeasured: 0,
    whollyRefutedUnitsEstimated: 0,
    boundedWasteInvocations: 0,
    boundedWasteUnitsMeasured: 0,
    boundedWasteUnitsEstimated: 0,
    invocationsAwaitingVerdict: 0,
    invocationsWithUnknownFunnel: 0,
    invocationsWithoutSpend: 0,
    invocationsWithInadmissibleSpend: 0,
    reportingInvocations: 0,
  };
}

function costUnits(estimatedCost: number): number {
  return Math.round(estimatedCost * AGENT_COMPONENT_INVOCATION_COST_FACTOR);
}

function addSpend(
  accumulator: WasteAccumulator,
  spend: AgentComponentInvocationSpend,
  wholly: boolean
): void {
  const estimated =
    spend.measurement === AgentComponentInvocationUsageMeasurement.Estimated;
  const units = costUnits(spend.estimatedCost);
  if (wholly) {
    accumulator.whollyRefutedInvocations += 1;
    if (estimated) {
      accumulator.whollyRefutedUnitsEstimated += units;
      return;
    }
    accumulator.whollyRefutedUnitsMeasured += units;
    return;
  }
  accumulator.boundedWasteInvocations += 1;
  if (estimated) {
    accumulator.boundedWasteUnitsEstimated += units;
    return;
  }
  accumulator.boundedWasteUnitsMeasured += units;
}

function classifySettlement(
  funnel: AgentComponentFindingsFunnelMeasured,
  fullyAdjudicated: boolean
): { contributes: boolean; wholly: boolean } {
  if (!fullyAdjudicated) {
    return { contributes: true, wholly: false };
  }
  if (funnel.findingsInvalidated === 0) {
    return { contributes: false, wholly: false };
  }
  return { contributes: true, wholly: funnel.findingsConfirmed === 0 };
}

function unitsOverflowed(accumulator: WasteAccumulator): boolean {
  return ![
    accumulator.whollyRefutedUnitsMeasured,
    accumulator.whollyRefutedUnitsEstimated,
    accumulator.boundedWasteUnitsMeasured,
    accumulator.boundedWasteUnitsEstimated,
  ].every(Number.isSafeInteger);
}

function dollars(units: number): number {
  return canonicalAgentComponentInvocationCost(
    units / AGENT_COMPONENT_INVOCATION_COST_FACTOR
  );
}

export function agentComponentRefutedFindingWaste(
  entries: readonly AgentComponentRefutedFindingWasteEntry[]
): AgentComponentRefutedFindingWaste {
  const accumulator = emptyWaste();
  for (const entry of entries) {
    if (entry.funnel.state !== AgentComponentFindingsFunnelState.Measured) {
      accumulator.invocationsWithUnknownFunnel += 1;
      continue;
    }
    const spend = entry.spend;
    if (spend === undefined) {
      accumulator.invocationsWithoutSpend += 1;
      continue;
    }
    if (!isAdmissibleSpend(spend.estimatedCost)) {
      accumulator.invocationsWithInadmissibleSpend += 1;
      continue;
    }
    accumulator.reportingInvocations += 1;
    const { contributes, wholly } = classifySettlement(
      entry.funnel,
      entry.fullyAdjudicated
    );
    if (!contributes) {
      continue;
    }
    if (!entry.fullyAdjudicated) {
      accumulator.invocationsAwaitingVerdict += 1;
    }
    addSpend(accumulator, spend, wholly);
  }
  const shortfall: AgentComponentRefutedFindingWasteShortfall = {
    invocationsWithUnknownFunnel: accumulator.invocationsWithUnknownFunnel,
    invocationsWithoutSpend: accumulator.invocationsWithoutSpend,
    invocationsWithInadmissibleSpend:
      accumulator.invocationsWithInadmissibleSpend,
    populationInvocations: entries.length,
  };
  if (accumulator.reportingInvocations === 0) {
    const everyEntryLackedAFunnel =
      entries.length > 0 &&
      accumulator.invocationsWithUnknownFunnel === entries.length;
    if (everyEntryLackedAFunnel) {
      return {
        ...unknown(
          AgentComponentFindingsRatioUnknownReason.FunnelUnknown,
          AgentComponentFindingsRatioOperand.FindingsEmitted
        ),
        ...shortfall,
      };
    }
    return {
      ...unknown(
        AgentComponentFindingsRatioUnknownReason.NoAttributedCost,
        AgentComponentFindingsRatioOperand.EstimatedCost
      ),
      ...shortfall,
    };
  }
  if (unitsOverflowed(accumulator)) {
    return {
      ...unknown(
        AgentComponentFindingsRatioUnknownReason.CostAccumulatorOverflow,
        null
      ),
      ...shortfall,
    };
  }
  return {
    known: true,
    whollyRefutedInvocations: accumulator.whollyRefutedInvocations,
    whollyRefutedCostMeasured: dollars(accumulator.whollyRefutedUnitsMeasured),
    whollyRefutedCostEstimated: dollars(
      accumulator.whollyRefutedUnitsEstimated
    ),
    boundedWasteInvocations: accumulator.boundedWasteInvocations,
    boundedWasteCostMeasured: dollars(accumulator.boundedWasteUnitsMeasured),
    boundedWasteCostEstimated: dollars(accumulator.boundedWasteUnitsEstimated),
    invocationsAwaitingVerdict: accumulator.invocationsAwaitingVerdict,
    reportingInvocations: accumulator.reportingInvocations,
    ...shortfall,
  };
}
