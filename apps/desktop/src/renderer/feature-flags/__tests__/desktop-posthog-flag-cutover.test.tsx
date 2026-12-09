import { DESKTOP_SESSION_REPLAY_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY } from "@repo/api/src/types/eligible-branch-navigation-flag";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../../test/deferred.js";
import { DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY } from "../../../shared/feature-flags";
import {
  DesktopFeatureFlagProvider,
  useDesktopFeatureFlagsResolved,
} from "../desktop-feature-flag-provider";
import { useDesktopPostHogFlagAssignment } from "../desktop-posthog-flag-assignment";

const CUTOVER_FLAG_KEY = "desktopPosthogFlags";
const UNREGISTERED_FLAG_KEY = "sharedFlagNoRegistryEntryDeclares";
const LABS_NAV_FLAG_KEY = "labsNav";
const SIGNED_IN_USER_ID = "user_desktop_1";

let originalDesktopApiDescriptor: PropertyDescriptor | undefined;

describe("DesktopFeatureFlagProvider — ISS-8753 PostHog is the only flag source", () => {
  beforeEach(() => {
    originalDesktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
  });

  afterEach(() => {
    if (originalDesktopApiDescriptor) {
      Object.defineProperty(window, "desktopApi", originalDesktopApiDescriptor);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
    vi.restoreAllMocks();
  });

  it("cannot be opened by a persisted Labs value, and never asks the local registry at all", async () => {
    const bridge = installDesktopApi({
      desktopFlags: {
        [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true,
        [CUTOVER_FLAG_KEY]: true,
        [LABS_NAV_FLAG_KEY]: true,
      },
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: { userId: SIGNED_IN_USER_ID, resolved: true, flags: {} },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
    expect(screen.getByTestId("cutover").textContent).toBe("disabled");
    expect(screen.getByTestId("labs-nav").textContent).toBe("disabled");
    expect(screen.getByTestId("unregistered").textContent).toBe("disabled");
    expect(bridge.getAllFlags).not.toHaveBeenCalled();
    expect(bridge.getRuntimeStatus).not.toHaveBeenCalled();
  });

  it("resolves from the signed-in user's PostHog assignment", async () => {
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("coaching").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });

  it("ISS-14561: resolves eligible Branch navigation from the PostHog assignment, not a persisted Desktop value", async () => {
    const bridge = installDesktopApi({
      desktopFlags: { [ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY]: false },
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY]: true },
      },
    });

    render(
      <DesktopFeatureFlagProvider>
        <FlagProbe
          flagKey={ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY}
          testId="eligible-branch-navigation"
        />
      </DesktopFeatureFlagProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("eligible-branch-navigation").textContent).toBe(
        "enabled"
      )
    );
    expect(bridge.getAllFlags).not.toHaveBeenCalled();
  });

  it("holds an unregistered key CLOSED in an unpackaged dev build — no dev fail-open on the PostHog path", async () => {
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: { userId: SIGNED_IN_USER_ID, resolved: true, flags: {} },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("unregistered").textContent).toBe("disabled");
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
  });

  it("stays closed but UNSETTLED through the resolution window, so no gated UI flashes", async () => {
    const pending = deferred<DesktopFeatureFlagAssignment | null>();
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: pending.promise,
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("pending")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");

    pending.resolve({
      userId: SIGNED_IN_USER_ID,
      resolved: true,
      flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
    });

    await waitFor(() =>
      expect(screen.getByTestId("coaching").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });

  it("resolves pre-auth CLOSED and SETTLED, then adopts only the anonymous allow-list", async () => {
    const anonymous = deferred<DesktopFeatureFlagAssignment | null>();
    const bridge = installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: null,
      assignment: anonymous.promise,
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("replay").textContent).toBe("disabled");
    await waitFor(() =>
      expect(bridge.getDesktopFeatureFlags).toHaveBeenCalledTimes(1)
    );

    anonymous.resolve({
      userId: SIGNED_IN_USER_ID,
      resolved: true,
      flags: {
        [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true,
        [DESKTOP_SESSION_REPLAY_FLAG_KEY]: true,
      },
    });

    await waitFor(() =>
      expect(screen.getByTestId("replay").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });

  it("never publishes a resolved-closed frame before the authenticated user is known", async () => {
    const authGate = deferred<void>();
    const bridge = installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      authStateGate: authGate.promise,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() => expect(bridge.getDesktopAuthState).toHaveBeenCalled());
    expect(screen.getByTestId("resolved").textContent).toBe("pending");
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
    expect(bridge.getDesktopFeatureFlags).not.toHaveBeenCalled();

    authGate.resolve();

    await waitFor(() =>
      expect(screen.getByTestId("coaching").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });

  it("resolves offline CLOSED and SETTLED, without asking the cloud", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const bridge = installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
    expect(bridge.getDesktopFeatureFlags).not.toHaveBeenCalled();
  });

  it("asks the cloud and opens the gate when a launched-offline session comes back online", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const bridge = installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
    expect(bridge.getDesktopFeatureFlags).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() =>
      expect(screen.getByTestId("coaching").textContent).toBe("enabled")
    );
    expect(bridge.getDesktopFeatureFlags).toHaveBeenCalled();
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });

  it("commits no frame of the previous account's gates when the signed-in account changes", async () => {
    const NEXT_USER_ID = "user_desktop_2";
    const frames: boolean[] = [];
    const bridge = installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    render(
      <AssignmentProbe
        flagKey={DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY}
        frames={frames}
      />
    );

    await waitFor(() => expect(frames.at(-1)).toBe(true));

    frames.length = 0;
    act(() => {
      bridge.pushAuthState({
        status: "authenticated",
        userId: NEXT_USER_ID,
        organizationId: "org_2",
      });
    });

    expect(frames).not.toContain(true);
    await waitFor(() =>
      expect(bridge.getDesktopFeatureFlags).toHaveBeenCalledTimes(2)
    );
    expect(frames).not.toContain(true);
  });

  it("refuses an assignment evaluated for a DIFFERENT user", async () => {
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: "user_someone_else",
        resolved: true,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
  });

  it("treats an UNAVAILABLE flag service as closed, never as an assignment of all-off it could act on", async () => {
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: {
        userId: SIGNED_IN_USER_ID,
        resolved: false,
        flags: { [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
  });

  it("settles closed when the assignment fetch rejects", async () => {
    installDesktopApi({
      desktopFlags: {},
      isPackaged: false,
      authedUserId: SIGNED_IN_USER_ID,
      assignment: () => Promise.reject(new Error("offline")),
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("coaching").textContent).toBe("disabled");
  });
});

function renderProbes() {
  return render(
    <DesktopFeatureFlagProvider>
      <FlagProbe
        flagKey={DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY}
        testId="coaching"
      />
      <FlagProbe flagKey={UNREGISTERED_FLAG_KEY} testId="unregistered" />
      <FlagProbe flagKey={DESKTOP_SESSION_REPLAY_FLAG_KEY} testId="replay" />
      <FlagProbe flagKey={LABS_NAV_FLAG_KEY} testId="labs-nav" />
      <FlagProbe flagKey={CUTOVER_FLAG_KEY} testId="cutover" />
      <ResolvedProbe />
    </DesktopFeatureFlagProvider>
  );
}

function FlagProbe({ flagKey, testId }: { flagKey: string; testId: string }) {
  const enabled = useFeatureFlagEnabled(flagKey);
  return <div data-testid={testId}>{enabled ? "enabled" : "disabled"}</div>;
}

function AssignmentProbe({
  flagKey,
  frames,
}: {
  flagKey: string;
  frames: boolean[];
}) {
  const assignment = useDesktopPostHogFlagAssignment();
  frames.push(assignment.flags[flagKey] === true);
  return null;
}

function ResolvedProbe() {
  const resolved = useDesktopFeatureFlagsResolved();
  return <div data-testid="resolved">{resolved ? "resolved" : "pending"}</div>;
}

function installDesktopApi({
  desktopFlags,
  isPackaged,
  authedUserId,
  assignment,
  authStateGate,
}: {
  desktopFlags: Record<string, boolean>;
  isPackaged: boolean;
  authedUserId?: string | null;
  assignment?:
    | DesktopFeatureFlagAssignment
    | null
    | Promise<DesktopFeatureFlagAssignment | null>
    | (() => Promise<DesktopFeatureFlagAssignment | null>);
  authStateGate?: Promise<unknown>;
}) {
  const authListeners: Array<(next: unknown) => void> = [];
  const getDesktopFeatureFlags = vi.fn(() =>
    typeof assignment === "function"
      ? assignment()
      : Promise.resolve(assignment ?? null)
  );
  const bridge = {
    getAllFlags: vi.fn(() =>
      Promise.resolve({
        flags: Object.entries(desktopFlags).map(([key, value]) => ({
          key,
          value,
        })),
      })
    ),
    getRuntimeStatus: vi.fn(() => Promise.resolve({ isPackaged })),
    onFlagsChanged: vi.fn(() => () => {}),
    getDesktopAuthState: vi.fn(async () => {
      await authStateGate;
      return authedUserId
        ? {
            status: "authenticated",
            userId: authedUserId,
            organizationId: "org_1",
          }
        : { status: "signed_out", userId: null, organizationId: null };
    }),
    onDesktopAuthStateChanged: vi.fn((onChange: (next: unknown) => void) => {
      authListeners.push(onChange);
      return () => {
        authListeners.splice(authListeners.indexOf(onChange), 1);
      };
    }),
    getDesktopFeatureFlags,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: bridge,
  });
  return {
    ...bridge,
    pushAuthState(next: {
      status: string;
      userId: string | null;
      organizationId: string | null;
    }) {
      for (const listener of [...authListeners]) {
        listener(next);
      }
    },
  };
}
