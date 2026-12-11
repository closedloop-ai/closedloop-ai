import { describe, expect, it } from "vitest";
import { DesktopAuthStatus } from "../../../../../shared/contracts";
import { isDesktopAuthHandoffPending } from "../use-tour-arming";

const EXPECTED_PENDING: Record<DesktopAuthStatus, boolean> = {
  [DesktopAuthStatus.Loading]: false,
  [DesktopAuthStatus.SignedOut]: false,
  [DesktopAuthStatus.OpeningBrowser]: true,
  [DesktopAuthStatus.AwaitingRedirect]: true,
  [DesktopAuthStatus.Exchanging]: true,
  [DesktopAuthStatus.Authenticated]: false,
  [DesktopAuthStatus.RefreshFailed]: false,
};

describe("isDesktopAuthHandoffPending", () => {
  for (const [status, pending] of Object.entries(EXPECTED_PENDING)) {
    it(`${pending ? "holds" : "releases"} on ${status}`, () => {
      expect(isDesktopAuthHandoffPending(status as DesktopAuthStatus)).toBe(
        pending
      );
    });
  }
});
