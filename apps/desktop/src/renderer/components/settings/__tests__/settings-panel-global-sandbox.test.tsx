import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAppPanel } from "../../../settings-v2/panels/desktop-app-panel";
import { desktopAppPanelMountReads } from "./desktop-app-panel-mount-reads";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const GLOBAL_SANDBOX = "/workspace/current";
const EDITED_SANDBOX = "/workspace/edited";
const MISSING_SANDBOX = "/workspace/gone";
const MISSING_DIRECTORY_RE = /this folder does not exist/i;
const SAVE_FAILED_RE = /failed to update sandbox directory/i;
const SAVED_RE = /^Saved$/;
const NOT_SET_RE = /^Not set$/;

type DesktopApiOverrides = Record<string, ReturnType<typeof vi.fn>>;

function defaultInspect(targetPath: string) {
  return {
    path: targetPath,
    isGitRepo: false,
    suggestedPath: undefined,
    isRisky: false,
    exists: true,
  };
}

function installDesktopApi(overrides: DesktopApiOverrides = {}): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      ...desktopAppPanelMountReads(),
      getSettings: vi.fn(async () => ({
        sandboxBaseDirectory: GLOBAL_SANDBOX,
        savedConfigs: [],
      })),
      inspectSandboxPath: vi.fn(async (targetPath: string) =>
        defaultInspect(targetPath)
      ),
      pickSandboxDirectory: vi.fn(async () => defaultInspect(EDITED_SANDBOX)),
      updateSettings: vi.fn(async () => undefined),
      ...overrides,
    },
  });
}

async function awaitSecuritySection(): Promise<void> {
  await screen.findByText("Security Settings");
}

function getSandboxInput(): HTMLInputElement {
  return screen.getByRole("textbox", {
    name: "Sandbox Directory",
  }) as HTMLInputElement;
}

afterEach(() => {
  cleanup();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("Settings global sandbox card (ISS-4577)", () => {
  it("renders the current global sandbox path from settings", async () => {
    installDesktopApi();
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
  });

  it("saves an edited value through the existing updateSettings IPC", async () => {
    const updateSettings = vi.fn(async () => ({
      sandboxBaseDirectory: EDITED_SANDBOX,
      savedConfigs: [],
    }));
    installDesktopApi({ updateSettings });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    fireEvent.change(getSandboxInput(), {
      target: { value: EDITED_SANDBOX },
    });
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({
        sandboxBaseDirectory: EDITED_SANDBOX,
      });
    });
  });

  it("treats the updateSettings response as authoritative and does not re-read via getSettings (shafty review)", async () => {
    let rejectReads = false;
    const getSettings = vi.fn(() => {
      if (rejectReads) {
        return Promise.reject(new Error("transient readback failure"));
      }
      return Promise.resolve({
        sandboxBaseDirectory: GLOBAL_SANDBOX,
        savedConfigs: [],
      });
    });
    const updateSettings = vi.fn(async () => ({
      sandboxBaseDirectory: EDITED_SANDBOX,
      savedConfigs: [],
    }));
    installDesktopApi({ getSettings, updateSettings });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    rejectReads = true;
    const getSettingsCallsAfterHydration = getSettings.mock.calls.length;
    fireEvent.change(getSandboxInput(), {
      target: { value: EDITED_SANDBOX },
    });
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({
        sandboxBaseDirectory: EDITED_SANDBOX,
      });
    });
    expect(getSettings.mock.calls.length).toBe(getSettingsCallsAfterHydration);
    expect(screen.queryByText(SAVE_FAILED_RE)).toBeNull();
  });

  it("blocks save while the inspection for the current value has not settled", async () => {
    const updateSettings = vi.fn(async () => undefined);
    installDesktopApi({
      updateSettings,
      inspectSandboxPath: vi.fn(async (targetPath: string) => ({
        path: targetPath,
        isGitRepo: false,
        suggestedPath: undefined,
        isRisky: false,
        exists: targetPath !== MISSING_SANDBOX,
      })),
    });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    fireEvent.change(getSandboxInput(), {
      target: { value: MISSING_SANDBOX },
    });

    const saveButton = screen.getByRole("button", {
      name: "Save",
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    fireEvent.click(saveButton);
    expect(updateSettings).not.toHaveBeenCalled();

    await screen.findByText(MISSING_DIRECTORY_RE);
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("shows the missing-directory error and blocks save for a non-existent path", async () => {
    const updateSettings = vi.fn(async () => undefined);
    installDesktopApi({
      updateSettings,
      inspectSandboxPath: vi.fn(async (targetPath: string) => ({
        path: targetPath,
        isGitRepo: false,
        suggestedPath: undefined,
        isRisky: false,
        exists: false,
      })),
    });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    fireEvent.change(getSandboxInput(), {
      target: { value: MISSING_SANDBOX },
    });

    await screen.findByText(MISSING_DIRECTORY_RE);
    const saveButton = screen.getByRole("button", {
      name: "Save",
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    fireEvent.click(saveButton);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("does not clobber the edited value while an in-flight save resolves (shafty review)", async () => {
    let resolveUpdate: (() => void) | undefined;
    const updateSettings = vi.fn(
      () =>
        new Promise<{
          sandboxBaseDirectory: string;
          savedConfigs: never[];
        }>((resolve) => {
          resolveUpdate = () =>
            resolve({
              sandboxBaseDirectory: EDITED_SANDBOX,
              savedConfigs: [],
            });
        })
    );
    installDesktopApi({ updateSettings });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    fireEvent.change(getSandboxInput(), {
      target: { value: EDITED_SANDBOX },
    });
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(getSandboxInput().disabled).toBe(true);
    });
    expect(getSandboxInput().value).toBe(EDITED_SANDBOX);
    expect(updateSettings).toHaveBeenCalledWith({
      sandboxBaseDirectory: EDITED_SANDBOX,
    });

    await act(async () => {
      resolveUpdate?.();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getSandboxInput().disabled).toBe(false);
    });
    expect(getSandboxInput().value).toBe(EDITED_SANDBOX);
  });

  it("shows a Saved confirmation after a successful save (whitlockk review)", async () => {
    const updateSettings = vi.fn(async () => ({
      sandboxBaseDirectory: EDITED_SANDBOX,
      savedConfigs: [],
    }));
    installDesktopApi({ updateSettings });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await waitFor(() => {
      expect(getSandboxInput().value).toBe(GLOBAL_SANDBOX);
    });
    expect(screen.queryByText(SAVED_RE)).toBeNull();
    fireEvent.change(getSandboxInput(), {
      target: { value: EDITED_SANDBOX },
    });
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText(SAVED_RE);

    fireEvent.change(getSandboxInput(), {
      target: { value: GLOBAL_SANDBOX },
    });
    await waitFor(() => {
      expect(screen.queryByText(SAVED_RE)).toBeNull();
    });
  });

  it("shows Not set (never a placeholder path) when the stored value is empty", async () => {
    installDesktopApi({
      getSettings: vi.fn(async () => ({
        sandboxBaseDirectory: "",
        savedConfigs: [],
      })),
    });
    render(<DesktopAppPanel />);
    await awaitSecuritySection();

    await screen.findByText(NOT_SET_RE);
    await waitFor(() => {
      expect(getSandboxInput().value).toBe("");
    });
    expect(getSandboxInput().getAttribute("placeholder")).toBeNull();
  });
});
