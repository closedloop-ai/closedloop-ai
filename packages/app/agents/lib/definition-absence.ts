import {
  ComponentResolutionDisplayState,
  type ComponentResolutionInput,
  deriveResolutionDisplay,
} from "@repo/api/src/types/component-resolution";

export const DefinitionAbsenceReason = {
  NeverRecorded: "never-recorded",
  Unavailable: "unavailable",
  CapturedEmpty: "captured-empty",
} as const;
export type DefinitionAbsenceReason =
  (typeof DefinitionAbsenceReason)[keyof typeof DefinitionAbsenceReason];

export type DefinitionAbsenceCopy = {
  reason: DefinitionAbsenceReason;
  title: string;
  description: string;
};

const REASON_BY_DISPLAY_STATE: Record<
  ComponentResolutionDisplayState,
  DefinitionAbsenceReason
> = {
  [ComponentResolutionDisplayState.Unresolved]:
    DefinitionAbsenceReason.NeverRecorded,
  [ComponentResolutionDisplayState.Unavailable]:
    DefinitionAbsenceReason.Unavailable,
  [ComponentResolutionDisplayState.Malformed]:
    DefinitionAbsenceReason.Unavailable,
  [ComponentResolutionDisplayState.Resolved]:
    DefinitionAbsenceReason.Unavailable,
  [ComponentResolutionDisplayState.StaleDefinition]:
    DefinitionAbsenceReason.Unavailable,
  [ComponentResolutionDisplayState.ContractMismatch]:
    DefinitionAbsenceReason.Unavailable,
};

const IS_RESOLVED_FAMILY: Record<ComponentResolutionDisplayState, boolean> = {
  [ComponentResolutionDisplayState.Resolved]: true,
  [ComponentResolutionDisplayState.StaleDefinition]: true,
  [ComponentResolutionDisplayState.ContractMismatch]: true,
  [ComponentResolutionDisplayState.Unresolved]: false,
  [ComponentResolutionDisplayState.Unavailable]: false,
  [ComponentResolutionDisplayState.Malformed]: false,
};

const TITLE_BY_REASON: Record<DefinitionAbsenceReason, string> = {
  [DefinitionAbsenceReason.NeverRecorded]: "No definition recorded",
  [DefinitionAbsenceReason.Unavailable]: "Definition unavailable",
  [DefinitionAbsenceReason.CapturedEmpty]: "Definition is empty",
};

const DESCRIPTION_BY_REASON: Record<DefinitionAbsenceReason, string> = {
  [DefinitionAbsenceReason.NeverRecorded]:
    "This component is referenced by name only, so no device has a copy of its text.",
  [DefinitionAbsenceReason.Unavailable]:
    "We couldn't load this component's definition. The resolution badge above names the current state.",
  [DefinitionAbsenceReason.CapturedEmpty]:
    "This component's definition was captured and contains no text.",
};

export function deriveDefinitionAbsence(
  resolution: ComponentResolutionInput,
  bodyCaptured = false
): DefinitionAbsenceCopy {
  const displayState = deriveResolutionDisplay(resolution);
  const reason =
    bodyCaptured && IS_RESOLVED_FAMILY[displayState]
      ? DefinitionAbsenceReason.CapturedEmpty
      : REASON_BY_DISPLAY_STATE[displayState];

  return {
    reason,
    title: TITLE_BY_REASON[reason],
    description: DESCRIPTION_BY_REASON[reason],
  };
}
