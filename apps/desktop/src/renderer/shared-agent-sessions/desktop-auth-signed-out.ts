import { DesktopAuthStatus } from "../../shared/contracts";

export function isDesktopAuthSignedOut(status: DesktopAuthStatus): boolean {
  return (
    status === DesktopAuthStatus.SignedOut ||
    status === DesktopAuthStatus.RefreshFailed
  );
}

export function isDesktopAuthSettled(status: DesktopAuthStatus): boolean {
  return (
    status === DesktopAuthStatus.Authenticated ||
    status === DesktopAuthStatus.SignedOut ||
    status === DesktopAuthStatus.RefreshFailed
  );
}
