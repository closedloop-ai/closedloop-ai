export const AgentComponentFindingsDisposition = {
  MeasuredThisRun: "measured-this-run",
  CarriedForward: "carried-forward",
  WithheldCountCapped: "withheld-count-capped",
  WithheldByteGated: "withheld-byte-gated",
  WithheldUnreadable: "withheld-unreadable",
  WithheldAmbiguousReason: "withheld-ambiguous-reason",
  Unrecorded: "unrecorded",
} as const;

export type AgentComponentFindingsDisposition =
  (typeof AgentComponentFindingsDisposition)[keyof typeof AgentComponentFindingsDisposition];

export type AgentComponentFindingsIngestDisposition = Exclude<
  AgentComponentFindingsDisposition,
  typeof AgentComponentFindingsDisposition.Unrecorded
>;

type AgentComponentFindingsDispositionDescriptor = {
  label: string;
  statesThisRunMeasured: boolean;
  statesFunnelCarriedForward: boolean;
  statesFunnelWithheld: boolean;
  declarableAtIngest: boolean;
};

const AGENT_COMPONENT_FINDINGS_DISPOSITION_DESCRIPTORS: Record<
  AgentComponentFindingsDisposition,
  AgentComponentFindingsDispositionDescriptor
> = {
  [AgentComponentFindingsDisposition.MeasuredThisRun]: {
    label: "Measured this run",
    statesThisRunMeasured: true,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: false,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.CarriedForward]: {
    label: "Carried forward from an earlier run",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: true,
    statesFunnelWithheld: false,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.WithheldCountCapped]: {
    label: "Withheld this pass — too many findings to fold",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: true,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.WithheldByteGated]: {
    label: "Withheld this pass — evidence too large to open",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: true,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.WithheldUnreadable]: {
    label: "Withheld this pass — evidence unreadable",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: true,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.WithheldAmbiguousReason]: {
    label: "Withheld this pass — more than one reason applied",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: true,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsDisposition.Unrecorded]: {
    label: "Disposition not recorded",
    statesThisRunMeasured: false,
    statesFunnelCarriedForward: false,
    statesFunnelWithheld: false,
    declarableAtIngest: false,
  },
};

export type AgentComponentFindingsWithholdingReasons = {
  countCapped: boolean;
  byteGated: boolean;
  unreadable: boolean;
};

const WITHHOLDING_REASON_DISPOSITIONS: Record<
  keyof AgentComponentFindingsWithholdingReasons,
  AgentComponentFindingsDisposition
> = {
  countCapped: AgentComponentFindingsDisposition.WithheldCountCapped,
  byteGated: AgentComponentFindingsDisposition.WithheldByteGated,
  unreadable: AgentComponentFindingsDisposition.WithheldUnreadable,
};

export function isAgentComponentFindingsDisposition(
  value: unknown
): value is AgentComponentFindingsDisposition {
  return (
    typeof value === "string" &&
    Object.hasOwn(AGENT_COMPONENT_FINDINGS_DISPOSITION_DESCRIPTORS, value)
  );
}

export function isAgentComponentFindingsIngestDisposition(
  value: unknown
): value is AgentComponentFindingsIngestDisposition {
  return (
    isAgentComponentFindingsDisposition(value) &&
    AGENT_COMPONENT_FINDINGS_DISPOSITION_DESCRIPTORS[value].declarableAtIngest
  );
}

export function agentComponentFindingsDispositionLabel(
  disposition: AgentComponentFindingsDisposition
): string {
  return AGENT_COMPONENT_FINDINGS_DISPOSITION_DESCRIPTORS[disposition].label;
}

export function agentComponentFindingsWithheldDisposition(
  reasons: AgentComponentFindingsWithholdingReasons
): AgentComponentFindingsDisposition | undefined {
  const applied = (
    Object.keys(
      WITHHOLDING_REASON_DISPOSITIONS
    ) as (keyof AgentComponentFindingsWithholdingReasons)[]
  ).filter((reason) => reasons[reason]);
  const [only] = applied;
  if (only === undefined) {
    return;
  }
  return applied.length === 1
    ? WITHHOLDING_REASON_DISPOSITIONS[only]
    : AgentComponentFindingsDisposition.WithheldAmbiguousReason;
}

export function isAgentComponentFindingsDispositionConsistentWithFunnel(
  disposition: AgentComponentFindingsDisposition,
  funnelPresent: boolean
): boolean {
  const descriptor =
    AGENT_COMPONENT_FINDINGS_DISPOSITION_DESCRIPTORS[disposition];
  if (descriptor.statesFunnelWithheld) {
    return !funnelPresent;
  }
  if (
    descriptor.statesThisRunMeasured ||
    descriptor.statesFunnelCarriedForward
  ) {
    return funnelPresent;
  }
  return true;
}

export function readAgentComponentFindingsDisposition(
  value: unknown
): AgentComponentFindingsDisposition {
  return isAgentComponentFindingsDisposition(value)
    ? value
    : AgentComponentFindingsDisposition.Unrecorded;
}
