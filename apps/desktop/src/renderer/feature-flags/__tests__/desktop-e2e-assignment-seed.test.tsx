import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../../test/deferred.js";
import {
  DesktopFeatureFlagProvider,
  useDesktopFeatureFlagsResolved,
} from "../desktop-feature-flag-provider";

const CUTOVER_FLAG_KEY = "desktopPosthogFlags";
const SEEDED_FLAG_KEY = "harnessSeededGateNoRegistryEntryDeclares";
const HARNESS_SUBJECT = "e2e-harness";

const SEEDED_ASSIGNMENT: DesktopFeatureFlagAssignment = {
  userId: HARNESS_SUBJECT,
  resolved: true,
  flags: { [SEEDED_FLAG_KEY]: true },
};

let originalDesktopApiDescriptor: PropertyDescriptor | undefined;

describe("DesktopFeatureFlagProvider — ISS-8753 E2E assignment seam", () => {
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

  it("opens a seeded gate for a signed-out launch, without ever asking the cloud", async () => {
    const bridge = installDesktopApi({ seed: SEEDED_ASSIGNMENT });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("seeded").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
    expect(bridge.getDesktopFeatureFlags).not.toHaveBeenCalled();
  });

  it("changes nothing when there is no seed — a signed-out launch is still closed", async () => {
    installDesktopApi({ seed: null });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("seeded").textContent).toBe("disabled");
  });

  it("is inert on a build whose preload does not expose the seam at all", async () => {
    installDesktopApi({ seed: null, exposeSeam: false });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("seeded").textContent).toBe("disabled");
  });

  it("settles disabled when the seam bridge rejects", async () => {
    installDesktopApi({
      seed: () => Promise.reject(new Error("no handler")),
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("seeded").textContent).toBe("disabled");
  });

  it("opens nothing on a malformed seed, and still settles", async () => {
    installDesktopApi({
      seed: { userId: HARNESS_SUBJECT, flags: { [SEEDED_FLAG_KEY]: "yes" } },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("seeded").textContent).toBe("disabled");
  });

  it("opens nothing on a seed with resolved:false, even when the flag is true", async () => {
    installDesktopApi({
      seed: {
        userId: HARNESS_SUBJECT,
        resolved: false,
        flags: { [SEEDED_FLAG_KEY]: true },
      },
    });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("resolved").textContent).toBe("resolved")
    );
    expect(screen.getByTestId("seeded").textContent).toBe("disabled");
  });

  it("reports UNRESOLVED while the seam is in flight, never resolved-closed", async () => {
    const gate = deferred<DesktopFeatureFlagAssignment | null>();
    installDesktopApi({ seed: () => gate.promise });

    renderProbes();

    await waitFor(() =>
      expect(screen.getByTestId("seeded").textContent).toBe("disabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("pending");

    gate.resolve(SEEDED_ASSIGNMENT);

    await waitFor(() =>
      expect(screen.getByTestId("seeded").textContent).toBe("enabled")
    );
    expect(screen.getByTestId("resolved").textContent).toBe("resolved");
  });
});

function renderProbes() {
  return render(
    <DesktopFeatureFlagProvider>
      <FlagProbe flagKey={SEEDED_FLAG_KEY} testId="seeded" />
      <ResolvedProbe />
    </DesktopFeatureFlagProvider>
  );
}

function FlagProbe({ flagKey, testId }: { flagKey: string; testId: string }) {
  const enabled = useFeatureFlagEnabled(flagKey);
  return <div data-testid={testId}>{enabled ? "enabled" : "disabled"}</div>;
}

function ResolvedProbe() {
  const resolved = useDesktopFeatureFlagsResolved();
  return <div data-testid="resolved">{resolved ? "resolved" : "pending"}</div>;
}

function installDesktopApi({
  seed,
  exposeSeam = true,
}: {
  seed: unknown | (() => Promise<DesktopFeatureFlagAssignment | null>);
  exposeSeam?: boolean;
}) {
  const getE2eSeededFeatureFlags = vi.fn(() =>
    typeof seed === "function"
      ? (seed as () => Promise<DesktopFeatureFlagAssignment | null>)()
      : Promise.resolve(seed ?? null)
  );
  const bridge: Record<string, unknown> = {
    getAllFlags: vi.fn(() =>
      Promise.resolve({ flags: [{ key: CUTOVER_FLAG_KEY, value: true }] })
    ),
    getRuntimeStatus: vi.fn(() => Promise.resolve({ isPackaged: false })),
    onFlagsChanged: vi.fn(() => () => {}),
    getDesktopAuthState: vi.fn(() =>
      Promise.resolve({
        status: "signed_out",
        userId: null,
        organizationId: null,
      })
    ),
    onDesktopAuthStateChanged: vi.fn(() => () => {}),
    getDesktopFeatureFlags: vi.fn(() => Promise.resolve(null)),
  };
  if (exposeSeam) {
    bridge.getE2eSeededFeatureFlags = getE2eSeededFeatureFlags;
  }
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: bridge,
  });
  return bridge as {
    getDesktopFeatureFlags: ReturnType<typeof vi.fn>;
    getE2eSeededFeatureFlags?: ReturnType<typeof vi.fn>;
  };
}
