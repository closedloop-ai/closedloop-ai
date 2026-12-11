import { describe, expect, it } from "vitest";
import { DesktopGitHubConnectState } from "../../components/branches/use-desktop-github-connect";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectFailureMessage,
  desktopGitHubConnectMessage,
} from "../desktop-github-connect-copy";
import { listSurfacePageNounsNamedIn } from "./connect-status-page-noun-fixture";

const SURFACES = Object.values(DesktopGitHubConnectSurface);
const LIST_SURFACES = SURFACES.filter(
  (surface) => surface !== DesktopGitHubConnectSurface.Panel
);
const ALL_STATES = Object.values(DesktopGitHubConnectState);
const PRODUCT_NAME_RE = /closedloop/i;
const SIGN_IN_REQUIRED_OPENING = "GitHub sign-up was not completed.";
const SIGN_IN_REQUIRED_OPENING_RE = /^GitHub sign-up was not completed\./;

describe("desktopGitHubConnectMessage", () => {
  it.each([DesktopGitHubConnectState.Idle, DesktopGitHubConnectState.Pending])(
    "says nothing for the non-terminal %s state",
    (state) => {
      expect(
        desktopGitHubConnectMessage(state, DesktopGitHubConnectSurface.List)
      ).toBeNull();
    }
  );

  it.each(SURFACES)(
    "gives every surface ONE spelling of sign-in-required (%s)",
    (surface) => {
      const content = desktopGitHubConnectMessage(
        DesktopGitHubConnectState.SignInRequired,
        surface
      );

      expect(content?.tone).toBe("warning");
      expect(content?.message).toMatch(SIGN_IN_REQUIRED_OPENING_RE);
      expect(content?.message.length).toBeGreaterThan(
        SIGN_IN_REQUIRED_OPENING.length
      );
    }
  );

  it("keeps a retained-data continuation on a failed open, named for no one page", () => {
    expect(
      desktopGitHubConnectMessage(
        DesktopGitHubConnectState.Failed,
        DesktopGitHubConnectSurface.List
      )
    ).toEqual({
      tone: "error",
      message:
        "GitHub connect could not be opened. Local data remains available.",
    });
  });

  it("reports the opened handoff as success, pointing at the page in hand", () => {
    expect(
      desktopGitHubConnectMessage(
        DesktopGitHubConnectState.Opened,
        DesktopGitHubConnectSurface.List
      )
    ).toEqual({
      tone: "success",
      message:
        "Continue in the browser to connect GitHub. This page updates when the connection is available.",
    });
  });

  it.each(LIST_SURFACES)(
    "never names one page in any %s continuation",
    (surface) => {
      const spoken = ALL_STATES.map((state) => ({
        state,
        message: desktopGitHubConnectMessage(state, surface)?.message,
      })).filter((entry) => entry.message !== undefined);

      expect(spoken.map((entry) => entry.state)).toEqual([
        DesktopGitHubConnectState.Opened,
        DesktopGitHubConnectState.SignInRequired,
        DesktopGitHubConnectState.Failed,
      ]);
      for (const entry of spoken) {
        expect(listSurfacePageNounsNamedIn(entry.message)).toEqual([]);
      }
    }
  );

  it("withholds the retained-data line from the stalled list, and keeps it on the populated one", () => {
    expect(
      desktopGitHubConnectMessage(
        DesktopGitHubConnectState.Failed,
        DesktopGitHubConnectSurface.StalledList
      )?.message
    ).toBe("GitHub connect could not be opened. Try again.");
    expect(
      desktopGitHubConnectMessage(
        DesktopGitHubConnectState.Failed,
        DesktopGitHubConnectSurface.List
      )?.message
    ).toBe("GitHub connect could not be opened. Local data remains available.");
  });

  it("gives both surfaces the same pending-connection continuation", () => {
    const list = desktopGitHubConnectMessage(
      DesktopGitHubConnectState.Opened,
      DesktopGitHubConnectSurface.List
    )?.message;
    const panel = desktopGitHubConnectMessage(
      DesktopGitHubConnectState.Opened,
      DesktopGitHubConnectSurface.Panel
    )?.message;

    expect((list ?? "").trim().length).toBeGreaterThan(0);
    expect(panel).toBe(list);
  });

  it.each(SURFACES)("never miscases the product name on %s", (surface) => {
    for (const state of Object.values(DesktopGitHubConnectState)) {
      const message =
        desktopGitHubConnectMessage(state, surface)?.message ?? "";
      const mention = message.match(PRODUCT_NAME_RE);
      expect(message).not.toContain("ClosedLoop");
      expect(mention === null || mention[0] === "Closedloop").toBe(true);
    }
  });
});

describe("desktopGitHubConnectFailureMessage", () => {
  it("stays silent on the successful handoff", () => {
    expect(
      desktopGitHubConnectFailureMessage(
        DesktopGitHubConnectState.Opened,
        DesktopGitHubConnectSurface.Panel
      )
    ).toBeNull();
  });

  it.each([
    [
      DesktopGitHubConnectState.Failed,
      "GitHub connect could not be opened. Try again.",
    ],
    [
      DesktopGitHubConnectState.SignInRequired,
      "GitHub sign-up was not completed. Try again.",
    ],
  ] as const)("reports %s on a panel surface", (state, expected) => {
    expect(
      desktopGitHubConnectFailureMessage(
        state,
        DesktopGitHubConnectSurface.Panel
      )
    ).toBe(expected);
  });
});
