import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEATURE_FLAGS } from "../../../../shared/feature-flags";
import { DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags-collection";
import { DesktopAppPanel } from "../../../settings-v2/panels/desktop-app-panel";
import { desktopAppPanelMountReads } from "./desktop-app-panel-mount-reads";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

afterEach(() => {
  cleanup();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
    return;
  }
  Reflect.deleteProperty(window, "desktopApi");
});

type SettingsRecord = Record<string, unknown>;

function installDesktopApi(initial: SettingsRecord = {}): {
  updateSettings: ReturnType<typeof vi.fn>;
  settings: SettingsRecord;
} {
  const settings: SettingsRecord = { ...initial };
  const updateSettings = vi.fn((patch: SettingsRecord) => {
    Object.assign(settings, patch);
    return Promise.resolve(settings);
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      ...desktopAppPanelMountReads(),
      getSettings: vi.fn(async () => ({ ...settings })),
      getBinaryPaths: vi.fn(async () => ({ claude: "/usr/bin/claude" })),
      detectCliTools: vi.fn(async () => undefined),
      updateSettings,
    },
  });
  return { updateSettings, settings };
}

describe("Settings Data Collection toggles (FEA-3741)", () => {
  it("renders a per-tool collection switch, defaulting ON when the setting is absent", async () => {
    installDesktopApi({});
    render(<DesktopAppPanel />);

    expect(await screen.findByText("Data Collection")).toBeDefined();

    const claudeSwitch = await screen.findByRole("switch", {
      name: "Toggle Collect Claude Code sessions",
    });
    await waitFor(() =>
      expect(claudeSwitch.getAttribute("aria-checked")).toBe("true")
    );

    expect(
      screen.getByRole("switch", { name: "Toggle Collect Cursor sessions" })
    ).toBeDefined();
    expect(
      screen.getByRole("switch", {
        name: "Toggle Collect GitHub Copilot sessions",
      })
    ).toBeDefined();
  });

  it("reflects a persisted OFF value", async () => {
    installDesktopApi({ collectCursorEnabled: false });
    render(<DesktopAppPanel />);

    const cursorSwitch = await screen.findByRole("switch", {
      name: "Toggle Collect Cursor sessions",
    });
    await waitFor(() =>
      expect(cursorSwitch.getAttribute("aria-checked")).toBe("false")
    );
  });

  it("persists a toggle-off through the updateSettings IPC", async () => {
    const { updateSettings } = installDesktopApi({});
    render(<DesktopAppPanel />);

    const copilotSwitch = await screen.findByRole("switch", {
      name: "Toggle Collect GitHub Copilot sessions",
    });
    await waitFor(() =>
      expect(copilotSwitch.getAttribute("aria-checked")).toBe("true")
    );

    fireEvent.click(copilotSwitch);

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({
        collectCopilotEnabled: false,
      })
    );
    await waitFor(() =>
      expect(copilotSwitch.getAttribute("aria-checked")).toBe("false")
    );
  });

  it("surfaces an inline error and keeps the value when a toggle IPC rejects (privacy control)", async () => {
    const { settings } = installDesktopApi({});
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        ...window.desktopApi,
        getSettings: vi.fn(async () => ({ ...settings })),
        updateSettings: vi
          .fn()
          .mockRejectedValue(new Error("collection IPC failed")),
      },
    });
    render(<DesktopAppPanel />);

    const claudeSwitch = await screen.findByRole("switch", {
      name: "Toggle Collect Claude Code sessions",
    });
    await waitFor(() =>
      expect(claudeSwitch.getAttribute("aria-checked")).toBe("true")
    );

    fireEvent.click(claudeSwitch);

    await screen.findByText("collection IPC failed");
    expect(claudeSwitch.getAttribute("aria-checked")).toBe("true");
  });

  it("shows an error instead of a permanent skeleton when the initial read fails", async () => {
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        ...desktopAppPanelMountReads(),
        getSettings: vi.fn().mockRejectedValue(new Error("read failed")),
        detectCliTools: vi.fn(async () => undefined),
        updateSettings: vi.fn(async () => ({})),
      },
    });
    render(<DesktopAppPanel />);

    await screen.findByText(
      "Couldn't read your collection settings. Reopen Settings to try again."
    );
    expect(
      screen.queryByRole("switch", {
        name: "Toggle Collect Claude Code sessions",
      })
    ).toBeNull();
  });

  describe("ISS-13257: the Grok toggle follows the grok-session-collection key", () => {
    const grokLabel = FEATURE_FLAGS.find(
      (flag) => flag.key === DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY
    )?.label;

    function renderWithGrokFlag(enabled: boolean) {
      const adapter = {
        useFeatureFlagEnabled: (key: string) =>
          key === GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY && enabled,
      };
      render(
        <FeatureFlagAdapterProvider adapter={adapter}>
          <DesktopAppPanel />
        </FeatureFlagAdapterProvider>
      );
    }

    it("renders the Grok switch, defaulting ON, when the key is on", async () => {
      installDesktopApi({});
      renderWithGrokFlag(true);

      const grokSwitch = await screen.findByRole("switch", {
        name: `Toggle ${grokLabel}`,
      });
      await waitFor(() =>
        expect(grokSwitch.getAttribute("aria-checked")).toBe("true")
      );
    });

    it("renders no Grok switch when the key is off", async () => {
      installDesktopApi({});
      renderWithGrokFlag(false);

      await screen.findByRole("switch", {
        name: "Toggle Collect Claude Code sessions",
      });
      expect(
        screen.queryByRole("switch", { name: `Toggle ${grokLabel}` })
      ).toBeNull();
    });
  });
});
