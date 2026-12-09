export const MeshExitCode = {
  Ok: 0,
  Refused: 1,
  Usage: 2,
  DesktopUnavailable: 3,
  OutcomeUnknown: 75,
} as const;
export type MeshExitCode = (typeof MeshExitCode)[keyof typeof MeshExitCode];

export const MeshToolErrorCode = {
  Usage: "usage",
  RecipientRequired: "recipient_required",
  HandlerNotFound: "handler_not_found",
  CapabilitiesMissing: "capabilities_missing",
  OperationUnsupported: "operation_unsupported",
  RuntimeNotLive: "runtime_not_live",
  PersonUnsupported: "person_unsupported",
  HandlerUnavailable: "handler_unavailable",
  DesktopRefused: "desktop_refused",
  MalformedPage: "malformed_page",
  OutcomeUnknown: "outcome_unknown",
} as const;
export type MeshToolErrorCode =
  (typeof MeshToolErrorCode)[keyof typeof MeshToolErrorCode];
