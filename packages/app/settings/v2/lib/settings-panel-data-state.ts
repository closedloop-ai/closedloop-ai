import { ApiError } from "../../../shared/api/api-error";

export const SettingsPanelDataState = {
  Loading: "loading",
  Ready: "ready",
  Empty: "empty",
  Forbidden: "forbidden",
  Unavailable: "unavailable",
  Failed: "failed",
} as const;

export type SettingsPanelDataState =
  (typeof SettingsPanelDataState)[keyof typeof SettingsPanelDataState];

export type SettingsPanelReadInput = {
  isPending: boolean;
  error: unknown;
  hasData: boolean;
  isEmpty: boolean;
};

export function classifySettingsPanelError(
  error: unknown
): SettingsPanelDataState {
  if (error instanceof ApiError) {
    if (error.isForbidden()) {
      return SettingsPanelDataState.Forbidden;
    }
    if (error.isServiceUnavailable()) {
      return SettingsPanelDataState.Unavailable;
    }
  }
  return SettingsPanelDataState.Failed;
}

export function classifySettingsPanelRead(
  input: SettingsPanelReadInput
): SettingsPanelDataState {
  if (input.error !== null && input.error !== undefined) {
    return classifySettingsPanelError(input.error);
  }
  if (input.isPending) {
    return SettingsPanelDataState.Loading;
  }
  if (!input.hasData) {
    return SettingsPanelDataState.Failed;
  }
  return input.isEmpty
    ? SettingsPanelDataState.Empty
    : SettingsPanelDataState.Ready;
}

export function isStaleResourceError(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 404 || error.status === 409)
  );
}

export function resolveGatedSettingsPanelState(
  accessState: SettingsPanelDataState,
  readState: SettingsPanelDataState
): SettingsPanelDataState {
  return accessState === SettingsPanelDataState.Ready ? readState : accessState;
}
