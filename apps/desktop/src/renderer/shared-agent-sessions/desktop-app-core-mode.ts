import { createContext } from "react";
import { DesktopAuthStatus } from "../../shared/contracts";

export const DesktopAppCoreMode = {
  Local: "local",
  Cloud: "cloud",
} as const;

export type DesktopAppCoreMode =
  (typeof DesktopAppCoreMode)[keyof typeof DesktopAppCoreMode];

export const DesktopLocalReadReason = {
  SignedOut: "signed_out",
  Offline: "offline",
} as const;

export type DesktopLocalReadReason =
  (typeof DesktopLocalReadReason)[keyof typeof DesktopLocalReadReason];

export const DESKTOP_LOCAL_READ_REASON_COPY: Record<
  DesktopLocalReadReason,
  string
> = {
  [DesktopLocalReadReason.SignedOut]: "You're signed out.",
  [DesktopLocalReadReason.Offline]: "You're offline.",
};

export type DesktopAppCoreModeInput = {
  status: DesktopAuthStatus;
  isOnline: boolean;
};

export function resolveDesktopAppCoreMode(
  input: DesktopAppCoreModeInput
): DesktopAppCoreMode {
  const readsCloud =
    input.status === DesktopAuthStatus.Authenticated && input.isOnline;
  return readsCloud ? DesktopAppCoreMode.Cloud : DesktopAppCoreMode.Local;
}

export function resolveDesktopLocalReadReason(
  input: DesktopAppCoreModeInput
): DesktopLocalReadReason | undefined {
  if (resolveDesktopAppCoreMode(input) === DesktopAppCoreMode.Cloud) {
    return undefined;
  }
  if (input.status !== DesktopAuthStatus.Authenticated) {
    return DesktopLocalReadReason.SignedOut;
  }
  return DesktopLocalReadReason.Offline;
}

export const DesktopAppCoreModeContext = createContext<DesktopAppCoreMode>(
  DesktopAppCoreMode.Local
);
