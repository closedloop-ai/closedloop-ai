export const AgentComponentFindingsProvenance = {
  PluginEmitted: "plugin-emitted",
  TranscriptRecovered: "transcript-recovered",
  Unresolved: "unresolved",
} as const;

export type AgentComponentFindingsProvenance =
  (typeof AgentComponentFindingsProvenance)[keyof typeof AgentComponentFindingsProvenance];

type AgentComponentFindingsProvenanceDescriptor = {
  label: string;
  producerStated: boolean;
  declarableAtIngest: boolean;
};

const AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS: Record<
  AgentComponentFindingsProvenance,
  AgentComponentFindingsProvenanceDescriptor
> = {
  [AgentComponentFindingsProvenance.PluginEmitted]: {
    label: "Plugin-emitted",
    producerStated: true,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsProvenance.TranscriptRecovered]: {
    label: "Transcript-recovered",
    producerStated: false,
    declarableAtIngest: true,
  },
  [AgentComponentFindingsProvenance.Unresolved]: {
    label: "Source unknown",
    producerStated: false,
    declarableAtIngest: false,
  },
};

export function isAgentComponentFindingsProvenance(
  value: unknown
): value is AgentComponentFindingsProvenance {
  return (
    typeof value === "string" &&
    Object.hasOwn(AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS, value)
  );
}

export const AGENT_COMPONENT_FINDINGS_PROVENANCE_VALUES: readonly AgentComponentFindingsProvenance[] =
  Object.keys(AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS).filter(
    isAgentComponentFindingsProvenance
  );

export function agentComponentFindingsProvenanceLabel(
  provenance: AgentComponentFindingsProvenance
): string {
  return AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS[provenance].label;
}

export function isAgentComponentFindingsProducerStated(
  provenance: AgentComponentFindingsProvenance
): boolean {
  return AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS[provenance]
    .producerStated;
}

export function isAgentComponentFindingsIngestRoute(
  value: unknown
): value is AgentComponentFindingsProvenance {
  return (
    isAgentComponentFindingsProvenance(value) &&
    AGENT_COMPONENT_FINDINGS_PROVENANCE_DESCRIPTORS[value].declarableAtIngest
  );
}
