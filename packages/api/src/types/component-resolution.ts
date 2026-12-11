import { NORMALIZER_CONTRACT_VERSION } from "../definition-fingerprint";
import {
  ComponentResolvedState,
  type SourceOccurrence,
} from "./agent-component";

export const ComponentResolutionDisplayState = {
  Resolved: "resolved",
  Unresolved: "unresolved",
  StaleDefinition: "stale-definition",
  ContractMismatch: "contract-mismatch",
  Unavailable: "unavailable",
  Malformed: "malformed",
} as const;
export type ComponentResolutionDisplayState =
  (typeof ComponentResolutionDisplayState)[keyof typeof ComponentResolutionDisplayState];

export type ComponentResolutionLabel = {
  state: ComponentResolutionDisplayState;
  label: string;
  description: string;
  tone: "positive" | "neutral" | "warning" | "danger";
};

export const COMPONENT_RESOLUTION_LABELS: Record<
  ComponentResolutionDisplayState,
  ComponentResolutionLabel
> = {
  [ComponentResolutionDisplayState.Resolved]: {
    state: ComponentResolutionDisplayState.Resolved,
    label: "Resolved",
    description: "Backed by an exact definition this org can read.",
    tone: "positive",
  },
  [ComponentResolutionDisplayState.Unresolved]: {
    state: ComponentResolutionDisplayState.Unresolved,
    label: "Unresolved",
    description:
      "Name-only reference — no definition has been captured for this component.",
    tone: "neutral",
  },
  [ComponentResolutionDisplayState.StaleDefinition]: {
    state: ComponentResolutionDisplayState.StaleDefinition,
    label: "Stale definition",
    description:
      "The captured revision differs from the component's current definition.",
    tone: "warning",
  },
  [ComponentResolutionDisplayState.ContractMismatch]: {
    state: ComponentResolutionDisplayState.ContractMismatch,
    label: "Contract mismatch",
    description:
      "Fingerprinted under a normalizer contract this client does not understand.",
    tone: "warning",
  },
  [ComponentResolutionDisplayState.Unavailable]: {
    state: ComponentResolutionDisplayState.Unavailable,
    label: "Unavailable",
    description:
      "The definition body could not be read (permission-denied or removed); last-known-good is preserved.",
    tone: "danger",
  },
  [ComponentResolutionDisplayState.Malformed]: {
    state: ComponentResolutionDisplayState.Malformed,
    label: "Malformed",
    description:
      "The resolution metadata was not a recognized shape and cannot be trusted.",
    tone: "danger",
  },
};

export type ComponentResolutionInput = {
  resolvedState: ComponentResolvedState | string | null | undefined;
  observedDefinitionHash?: string | null;
  currentDefinitionHash?: string | null;
  normalizerContractVersion?: number | null;
};

const RAW_RESOLVED_STATES: ReadonlySet<string> = new Set<string>(
  Object.values(ComponentResolvedState)
);

export function deriveResolutionDisplay(
  input: ComponentResolutionInput
): ComponentResolutionDisplayState {
  const raw = input.resolvedState;

  if (typeof raw !== "string" || !RAW_RESOLVED_STATES.has(raw)) {
    return ComponentResolutionDisplayState.Malformed;
  }

  if (
    raw === ComponentResolvedState.Inaccessible ||
    raw === ComponentResolvedState.Missing
  ) {
    return ComponentResolutionDisplayState.Unavailable;
  }

  if (raw === ComponentResolvedState.Unresolved) {
    return ComponentResolutionDisplayState.Unresolved;
  }

  if (
    input.normalizerContractVersion != null &&
    input.normalizerContractVersion !== NORMALIZER_CONTRACT_VERSION
  ) {
    return ComponentResolutionDisplayState.ContractMismatch;
  }

  if (
    input.observedDefinitionHash != null &&
    input.currentDefinitionHash != null &&
    input.observedDefinitionHash !== input.currentDefinitionHash
  ) {
    return ComponentResolutionDisplayState.StaleDefinition;
  }

  return ComponentResolutionDisplayState.Resolved;
}

export function resolutionLabel(
  input: ComponentResolutionInput
): ComponentResolutionLabel {
  return COMPONENT_RESOLUTION_LABELS[deriveResolutionDisplay(input)];
}

export const RESOLVED_STATE_PRECEDENCE: Record<ComponentResolvedState, number> =
  {
    [ComponentResolvedState.Resolved]: 3,
    [ComponentResolvedState.Inaccessible]: 2,
    [ComponentResolvedState.Unresolved]: 1,
    [ComponentResolvedState.Missing]: 0,
  };

export function foldResolvedState(
  a: ComponentResolvedState,
  b: ComponentResolvedState
): ComponentResolvedState {
  return RESOLVED_STATE_PRECEDENCE[b] > RESOLVED_STATE_PRECEDENCE[a] ? b : a;
}

export function reduceResolvedState(
  states: Iterable<ComponentResolvedState>
): ComponentResolvedState {
  let best: ComponentResolvedState = ComponentResolvedState.Unresolved;
  let bestRank = -1;
  for (const state of states) {
    const rank = RESOLVED_STATE_PRECEDENCE[state];
    if (rank > bestRank) {
      bestRank = rank;
      best = state;
    }
  }
  return best;
}

export type SourceOccurrenceListResponse = {
  items: SourceOccurrence[];
  total: number;
  hasMore: boolean;
};
