import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackagedUpdateInstallBlockedReason } from "../../../shared/packaged-update-install-blocked-reason";
import { UpdateBanner } from "../UpdateBanner";
import { UPDATE_BANNER_READY_TEST_ID } from "../update-banner-state";

const MOVE_AND_UPDATE_LABEL = /Move & Update/i;
const MOVE_FAILED_MESSAGE = /Couldn't move automatically/i;
const RELAUNCH_LABEL = /^Relaunch$/i;
const NEW_VERSION_MESSAGE = /A new version is available\./i;
const UPDATE_ERROR_PREFIX = /Update error:/i;
const UPDATES_PAUSED_MESSAGE = /Updates are paused/i;

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

type DesktopUpdateApiMocks = {
  applyUpdate: ReturnType<typeof vi.fn>;
  moveToApplications: ReturnType<typeof vi.fn>;
};

function installUpdateApi({
  applyUpdate = vi.fn(async () => undefined),
  moveToApplications = vi.fn(async () => true),
}: Partial<DesktopUpdateApiMocks> = {}): DesktopUpdateApiMocks {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { applyUpdate, moveToApplications },
  });
  return { applyUpdate, moveToApplications };
}

function dispatchDesktopEvent(name: string, detail: unknown): void {
  act(() => {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  });
}

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("UpdateBanner update IPC wiring", () => {
  it("stays hidden until an actionable update event arrives", () => {
    installUpdateApi();
    render(<UpdateBanner />);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a downloading strip on a desktop:update-status downloading event", () => {
    installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "downloading",
      updateAvailable: true,
      percent: 40,
      version: "1.2.3",
    });

    expect(screen.getByRole("status").textContent).toContain(
      "Downloading update"
    );
  });

  it("escalates to a Relaunch action on a downloaded status and calls applyUpdate on click", async () => {
    const { applyUpdate } = installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "downloaded",
      updateAvailable: true,
      readyToInstall: true,
      version: "1.2.3",
    });

    fireEvent.click(screen.getByRole("button", { name: RELAUNCH_LABEL }));

    await waitFor(() => expect(applyUpdate).toHaveBeenCalled());
  });

  it("renders a read-only install block as a warning Move & Update action", async () => {
    const { applyUpdate, moveToApplications } = installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "error",
      updateAvailable: true,
      readyToInstall: false,
      error: "should not be shown",
      installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
    });

    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(UPDATES_PAUSED_MESSAGE);
    expect(status.textContent).not.toMatch(UPDATE_ERROR_PREFIX);
    expect(status.className).toContain("warning");
    expect(status.className).not.toContain("destructive");
    expect(screen.queryByRole("button", { name: RELAUNCH_LABEL })).toBeNull();

    const moveButton = screen.getByRole("button", {
      name: MOVE_AND_UPDATE_LABEL,
    });
    fireEvent.click(moveButton);

    await waitFor(() => expect(moveToApplications).toHaveBeenCalled());
    await waitFor(() =>
      expect((moveButton as HTMLButtonElement).disabled).toBe(false)
    );
    expect(applyUpdate).not.toHaveBeenCalled();
  });

  it("keeps the blocked warning when an update-available nudge follows", () => {
    installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "error",
      updateAvailable: true,
      readyToInstall: false,
      error: "move the app",
      installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
    });
    dispatchDesktopEvent("desktop:update-available", {
      updateAvailable: true,
      version: "2.0.0",
    });

    expect(screen.getByRole("status").textContent).toMatch(
      UPDATES_PAUSED_MESSAGE
    );
    expect(screen.queryByRole("button", { name: RELAUNCH_LABEL })).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: MOVE_AND_UPDATE_LABEL,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);
  });

  it("shows manual guidance when the Move & Update action returns false", async () => {
    const { moveToApplications } = installUpdateApi({
      moveToApplications: vi.fn(async () => false),
    });
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "error",
      updateAvailable: true,
      readyToInstall: false,
      installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
    });

    fireEvent.click(
      screen.getByRole("button", { name: MOVE_AND_UPDATE_LABEL })
    );

    await waitFor(() => expect(moveToApplications).toHaveBeenCalled());
    expect(screen.getByRole("status").textContent).toMatch(MOVE_FAILED_MESSAGE);
  });

  it("shows manual guidance when the Move & Update action rejects", async () => {
    const { moveToApplications } = installUpdateApi({
      moveToApplications: vi.fn(() =>
        Promise.reject(new Error("native move failed"))
      ),
    });
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "error",
      updateAvailable: true,
      readyToInstall: false,
      installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
    });

    fireEvent.click(
      screen.getByRole("button", { name: MOVE_AND_UPDATE_LABEL })
    );

    await waitFor(() => expect(moveToApplications).toHaveBeenCalled());
    expect(screen.getByRole("status").textContent).toMatch(MOVE_FAILED_MESSAGE);
  });

  it("keeps generic update errors destructive without the move CTA", () => {
    installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-status", {
      status: "error",
      updateAvailable: false,
      readyToInstall: false,
      error: "download failed",
    });

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Update error: download failed");
    expect(status.className).toContain("destructive");
    expect(
      screen.queryByRole("button", { name: MOVE_AND_UPDATE_LABEL })
    ).toBeNull();
  });

  it("surfaces the available state from a desktop:update-available nudge", () => {
    installUpdateApi();
    render(<UpdateBanner />);

    dispatchDesktopEvent("desktop:update-available", {
      updateAvailable: true,
      version: "2.0.0",
    });

    expect(screen.getByRole("status").textContent).toContain("available");
  });
});

describe("UpdateBanner banner weight (ISS-5367)", () => {
  it("paints the relaunch strip in the same tint idiom as its sibling states", () => {
    installUpdateApi();
    const relaunch = render(<UpdateBanner />);
    dispatchDesktopEvent("desktop:update-status", {
      status: "downloaded",
      updateAvailable: true,
      readyToInstall: true,
      version: "1.2.3",
    });
    const relaunchPaint = paintOf(
      within(relaunch.container).getByTestId(UPDATE_BANNER_READY_TEST_ID)
    );

    const informational = render(<UpdateBanner />);
    dispatchDesktopEvent("desktop:update-available", {
      updateAvailable: true,
      version: "2.0.0",
    });
    const informationalPaint = paintOf(
      within(informational.container).getByRole("status")
    );

    expect(relaunchPaint).toEqual(informationalPaint);

    expect(relaunchPaint.background).not.toBeNull();
    expect(relaunchPaint.textColor).not.toBeNull();
    expect(relaunchPaint.justification).not.toBeNull();
    expect(relaunchPaint.hasBottomRule).toBe(true);

    expect(relaunchPaint.background).toContain("/");

    expect(relaunchPaint.textColor).not.toContain("primary-foreground");
  });

  it("carries the relaunch action as a button inside the strip, not as the strip", () => {
    installUpdateApi();
    const { getByRole, getByTestId } = render(<UpdateBanner />);
    dispatchDesktopEvent("desktop:update-status", {
      status: "downloaded",
      updateAvailable: true,
      readyToInstall: true,
      version: "1.2.3",
    });

    const strip = getByTestId(UPDATE_BANNER_READY_TEST_ID);
    const relaunch = getByRole("button", { name: RELAUNCH_LABEL });

    expect(strip.tagName).toBe("DIV");
    expect(strip.getAttribute("role")).toBe("status");
    expect(relaunch).not.toBe(strip);
    expect(strip.contains(relaunch)).toBe(true);

    expect(strip.textContent).toMatch(NEW_VERSION_MESSAGE);
  });

  it("holds the sentence while the relaunch is in flight and blocks a second apply", async () => {
    const { applyUpdate } = installUpdateApi();
    const { getByRole, getByTestId } = render(<UpdateBanner />);
    dispatchDesktopEvent("desktop:update-status", {
      status: "downloaded",
      updateAvailable: true,
      readyToInstall: true,
      version: "1.2.3",
    });

    fireEvent.click(getByRole("button", { name: RELAUNCH_LABEL }));

    await waitFor(() =>
      expect(
        (getByRole("button", { name: RESTARTING_LABEL }) as HTMLButtonElement)
          .disabled
      ).toBe(true)
    );
    expect(getByTestId(UPDATE_BANNER_READY_TEST_ID).textContent).toMatch(
      NEW_VERSION_MESSAGE
    );

    fireEvent.click(getByRole("button", { name: RESTARTING_LABEL }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });
});

const RESTARTING_LABEL = /^Restarting\.\.\.$/i;
const BACKGROUND_UTILITY = /(?:^|\s)(bg-\S+)/;
const THEME_TEXT_COLOUR_UTILITY = /(?:^|\s)(text-\[var\(--[^\])]+\)\])/;
const BOTTOM_RULE_UTILITY = /(?:^|\s)border-b(?:\s|$)/;
const JUSTIFICATION_UTILITY = /(?:^|\s)(justify-\S+)/;

type BannerPaint = {
  background: string | null;
  textColor: string | null;
  justification: string | null;
  hasBottomRule: boolean;
};

function paintOf(element: Element): BannerPaint {
  const className = element.className;
  return {
    background: BACKGROUND_UTILITY.exec(className)?.[1] ?? null,
    textColor: THEME_TEXT_COLOUR_UTILITY.exec(className)?.[1] ?? null,
    justification: JUSTIFICATION_UTILITY.exec(className)?.[1] ?? null,
    hasBottomRule: BOTTOM_RULE_UTILITY.test(className),
  };
}
