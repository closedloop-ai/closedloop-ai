import { DASHBOARD_DESKTOP_FOCUS_FLAG_KEY } from "@repo/api/src/types/dashboard-desktop-focus-flag";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { FEATURE_FLAG_RESOLUTION_DEADLINE_MS } from "../../../shared/feature-flags/use-feature-flag-enabled";
import { DESKTOP_OPEN_LABEL } from "../../lib/desktop-open-copy";
import {
  DesktopOs,
  type DetectedPlatform,
  describeDesktopInstallerGap,
} from "../../lib/desktop-platform-availability";
import { DesktopDownloadEmptyStateAction } from "../desktop-download-empty-state-action";

const MAC_INSTALL_NAME = "Download Mac Desktop App";
const PROBING_COPY = "Looking for Closedloop Desktop…";
const CHECK_AGAIN = /check again/i;

const detectionState = vi.hoisted(() => ({
  detected: false,
  exhausted: false,
}));
const detectionCalls = vi.hoisted(() => [] as unknown[][]);
const rearmMock = vi.hoisted(() => vi.fn());
vi.mock("@repo/shared-platform/detection-store", () => ({
  isGatewayDetectionExhausted: (state?: { checkedAt: number }) => {
    if (state === undefined) {
      throw new Error("exhaustion must be read from the render snapshot");
    }
    return detectionState.exhausted;
  },
  rearmGatewayDetection: rearmMock,
  useGatewayDetection: (...args: unknown[]) => {
    detectionCalls.push(args);
    return {
      checkedAt: 1,
      detected: detectionState.detected,
      loading: false,
      version: null,
    };
  },
}));

const openDesktopAppMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/desktop-deep-link-navigation", () => ({
  openDesktopApp: openDesktopAppMock,
}));

const detectedOs = vi.hoisted(() => ({ value: "mac" as DetectedPlatform }));
vi.mock("../../hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => detectedOs.value,
}));

function renderAction(enabledFlags: readonly string[]) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <DesktopDownloadEmptyStateAction />
    </FeatureFlagAdapterProvider>
  );
}

beforeEach(() => {
  detectionState.detected = false;
  detectionState.exhausted = false;
  detectedOs.value = DesktopOs.Mac;
  detectionCalls.length = 0;
  rearmMock.mockClear();
  openDesktopAppMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DesktopDownloadEmptyStateAction — flag off", () => {
  it("keeps today's download offer and never probes for a running desktop", () => {
    detectionState.detected = true;

    renderAction([]);

    expect(
      screen.getByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", expect.stringContaining(".dmg"));
    expect(
      screen.queryByRole("button", { name: DESKTOP_OPEN_LABEL })
    ).toBeNull();
    expect(detectionCalls).toEqual([]);
  });
});

describe("DesktopDownloadEmptyStateAction — ISS-11458 flag on", () => {
  const flags: readonly string[] = [DASHBOARD_DESKTOP_FOCUS_FLAG_KEY];

  it("focuses a running desktop through the payload-free deep link instead of offering a download", () => {
    detectionState.detected = true;

    renderAction(flags);
    fireEvent.click(screen.getByRole("button", { name: DESKTOP_OPEN_LABEL }));

    expect(openDesktopAppMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("offers nothing until the flag resolves, so a running desktop never sees the download first", () => {
    detectionState.detected = true;
    let resolved = false;
    const adapter = {
      useFeatureFlagEnabled: (key: string) => resolved && flags.includes(key),
      useFeatureFlagResolved: () => resolved,
    };
    const tree = () => (
      <FeatureFlagAdapterProvider adapter={adapter}>
        <DesktopDownloadEmptyStateAction />
      </FeatureFlagAdapterProvider>
    );
    const { rerender } = render(tree());

    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
    resolved = true;
    rerender(tree());
    expect(
      screen.getByRole("button", { name: DESKTOP_OPEN_LABEL })
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("keeps a deadline-fallback download through a late flag, swapping only to Open", () => {
    vi.useFakeTimers();
    let resolved = false;
    const adapter = {
      useFeatureFlagEnabled: (key: string) => resolved && flags.includes(key),
      useFeatureFlagResolved: () => resolved,
    };
    const tree = () => (
      <FeatureFlagAdapterProvider adapter={adapter}>
        <DesktopDownloadEmptyStateAction />
      </FeatureFlagAdapterProvider>
    );
    const { rerender } = render(tree());

    act(() => {
      vi.advanceTimersByTime(FEATURE_FLAG_RESOLUTION_DEADLINE_MS);
    });
    expect(screen.getByRole("link", { name: MAC_INSTALL_NAME })).toBeDefined();

    resolved = true;
    rerender(tree());
    expect(screen.getByRole("link", { name: MAC_INSTALL_NAME })).toBeDefined();

    detectionState.detected = true;
    rerender(tree());
    expect(
      screen.getByRole("button", { name: DESKTOP_OPEN_LABEL })
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("withholds the download while the probe is still looking", () => {
    renderAction(flags);

    expect(screen.getByText(PROBING_COPY)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
    expect(
      screen.queryByRole("button", { name: DESKTOP_OPEN_LABEL })
    ).toBeNull();
  });

  it("offers the download once the probe has given up, with a re-check", () => {
    detectionState.exhausted = true;

    renderAction(flags);

    expect(
      screen.getByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", expect.stringContaining(".dmg"));
    expect(screen.getByRole("button", { name: CHECK_AGAIN })).toBeEnabled();
  });

  it("keeps the installer-gap arm for a platform with no published installer", () => {
    detectionState.exhausted = true;
    detectedOs.value = DesktopOs.Windows;

    renderAction(flags);

    expect(
      screen.getByText(describeDesktopInstallerGap(DesktopOs.Windows).headline)
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("keeps the download in place while a user-started re-check runs", () => {
    vi.useFakeTimers();
    detectionState.exhausted = true;
    const { rerender } = renderAction(flags);

    fireEvent.click(screen.getByRole("button", { name: CHECK_AGAIN }));
    detectionState.exhausted = false;
    rerender(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: flags })}
      >
        <DesktopDownloadEmptyStateAction />
      </FeatureFlagAdapterProvider>
    );

    expect(rearmMock).toHaveBeenCalledWith({ userInitiated: true });
    expect(screen.getByRole("link", { name: MAC_INSTALL_NAME })).toBeDefined();
    expect(screen.queryByText(PROBING_COPY)).toBeNull();
  });
});
