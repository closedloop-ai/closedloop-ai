import { SessionDetailErrorKind } from "./agent-session-detail-states";

export const SessionDetailAbsence = {
  Loading: "loading",
  ProviderError: "provider_error",
  ErroredAbsent: "errored_absent",
  UnresolvedAbsent: "unresolved_absent",
} as const;

export type SessionDetailAbsence =
  (typeof SessionDetailAbsence)[keyof typeof SessionDetailAbsence];

export type SessionDetailAbsenceInputs = {
  isLoading: boolean;
  isError: boolean;
  errorKind: SessionDetailErrorKind | undefined;
};

export function resolveSessionDetailAbsence(
  inputs: SessionDetailAbsenceInputs
): SessionDetailAbsence {
  if (inputs.isLoading) {
    return SessionDetailAbsence.Loading;
  }
  if (inputs.isError) {
    return inputs.errorKind === SessionDetailErrorKind.ProviderError
      ? SessionDetailAbsence.ProviderError
      : SessionDetailAbsence.ErroredAbsent;
  }
  return SessionDetailAbsence.UnresolvedAbsent;
}
