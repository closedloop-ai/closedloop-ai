import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CRASH_RELOADS } from "../src/main/ipc/renderer-ipc.js";
import { DesktopWindow } from "../src/main/window.js";
import {
  BUNDLED_RENDERER_URL,
  flushAsync,
  latestWindow,
  desktopWindowMocks as m,
  resetDesktopWindowMocks,
} from "./helpers/desktop-window-mock-state.js";
import {
  type FakeBrowserWindow,
  fakeNativeEvent,
} from "./helpers/fake-desktop-browser-window.js";

vi.mock("electron", async () => {
  const { desktopWindowMocks } = await import(
    "./helpers/desktop-window-mock-state.js"
  );
  return {
    app: {
      isPackaged: false,
      getPath: () => "/nonexistent-user-data",
      focus: desktopWindowMocks.appFocus,
      on: desktopWindowMocks.appOn,
      off: desktopWindowMocks.appOff,
    },
    protocol: { handle: desktopWindowMocks.protocolHandle },
    screen: { getDisplayMatching: desktopWindowMocks.getDisplayMatching },
    powerMonitor: {
      on: desktopWindowMocks.powerMonitorOn,
      off: desktopWindowMocks.powerMonitorOff,
    },
    shell: { openExternal: vi.fn() },
  };
});

vi.mock("../src/main/lifecycle/create-desktop-browser-window.js", async () => {
  const { desktopWindowMocks } = await import(
    "./helpers/desktop-window-mock-state.js"
  );
  return {
    GOLDEN_WINDOW_TITLE: "golden-title",
    createDesktopBrowserWindow: desktopWindowMocks.createDesktopBrowserWindow,
  };
});

vi.mock("../src/main/logging/gateway-logger.js", async () => {
  const { desktopWindowMocks } = await import(
    "./helpers/desktop-window-mock-state.js"
  );
  return { gatewayLog: desktopWindowMocks.log };
});

vi.mock("../src/main/telemetry/renderer-health-telemetry.js", async () => {
  const { desktopWindowMocks } = await import(
    "./helpers/desktop-window-mock-state.js"
  );
  return {
    createRendererHealthReporter: (
      options: (typeof desktopWindowMocks.reporterOptions)[number]
    ) => {
      desktopWindowMocks.reporterOptions.push(options);
      return desktopWindowMocks.reporter;
    },
  };
});

const CRASHED_URL = `${BUNDLED_RENDERER_URL}#/sessions`;
const GOLDEN_TITLE = "golden-title";

function gone(window: FakeBrowserWindow, reason: string): void {
  window.webContents.emit("render-process-gone", fakeNativeEvent(), {
    reason,
  });
}

async function startedWindow(): Promise<{
  desktopWindow: DesktopWindow;
  window: FakeBrowserWindow;
}> {
  const desktopWindow = new DesktopWindow();
  desktopWindow.init();
  await flushAsync();
  const window = latestWindow();
  window.webContents.url = CRASHED_URL;
  window.loadURL.mockClear();
  return { desktopWindow, window };
}

beforeEach(() => {
  resetDesktopWindowMocks();
});

describe("DesktopWindow render-process-gone recovery", () => {
  it("reloads at the crashed hash and counts the reload", async () => {
    const { window } = await startedWindow();
    gone(window, "crashed");
    expect(m.log.warn).toHaveBeenCalledWith(
      "renderer-recovery",
      "Renderer process gone (reason=crashed); reloading (attempt 1)"
    );
    expect(window.loadURL).toHaveBeenCalledWith(CRASHED_URL);
    expect(m.reporterOptions[0]?.getReloadsInWindow()).toBe(1);
  });

  it("skips a second crash while the first reload is in flight", async () => {
    const { window } = await startedWindow();
    let finishReload = (): void => undefined;
    window.loadURL.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishReload = resolve;
        })
    );
    gone(window, "crashed");
    gone(window, "oom");
    expect(m.log.warn).toHaveBeenLastCalledWith(
      "renderer-recovery",
      "Renderer process gone (reason=oom); skipping — recovery already in flight"
    );
    expect(window.loadURL).toHaveBeenCalledTimes(1);
    finishReload();
    await flushAsync();
    gone(window, "killed");
    expect(window.loadURL).toHaveBeenCalledTimes(2);
  });

  it("does not reload a clean exit and reports no exhaustion", async () => {
    const { window } = await startedWindow();
    gone(window, "clean-exit");
    expect(m.log.warn).toHaveBeenCalledWith(
      "renderer-recovery",
      "Renderer process gone (reason=clean-exit); not reloading"
    );
    expect(window.loadURL).not.toHaveBeenCalled();
    expect(m.reporter.reportReloadBudgetExhausted).not.toHaveBeenCalled();
  });

  it("reports the exhausted budget once the breaker trips", async () => {
    const { window } = await startedWindow();
    for (let attempt = 0; attempt < MAX_CRASH_RELOADS; attempt += 1) {
      gone(window, "crashed");
      await flushAsync();
    }
    gone(window, "crashed");
    expect(window.loadURL).toHaveBeenCalledTimes(MAX_CRASH_RELOADS);
    expect(m.reporter.reportReloadBudgetExhausted).toHaveBeenCalledWith(
      MAX_CRASH_RELOADS
    );
  });

  it("ignores a crash from a window that was already suspended", async () => {
    const { window } = await startedWindow();
    window.emit("close", fakeNativeEvent());
    gone(window, "crashed");
    expect(window.loadURL).not.toHaveBeenCalled();
    expect(m.log.warn).not.toHaveBeenCalled();
  });
});

describe("DesktopWindow frame-disposal recovery", () => {
  it("reloads a disposed frame on focus at the current hash", async () => {
    const { window } = await startedWindow();
    window.webContents.frameDestroyed = true;
    window.emit("focus");
    await flushAsync();
    expect(m.log.warn).toHaveBeenCalledWith(
      "renderer-recovery",
      "Render frame disposed; reloading (attempt 1)"
    );
    expect(window.loadURL).toHaveBeenCalledWith(CRASHED_URL);
  });

  it("does nothing on show when the frame is alive", async () => {
    const { window } = await startedWindow();
    window.emit("show");
    await flushAsync();
    expect(window.loadURL).not.toHaveBeenCalled();
    expect(m.log.warn).not.toHaveBeenCalled();
  });

  it("checks the frame on system resume through the power monitor", async () => {
    const { window } = await startedWindow();
    const resume = m.powerMonitorOn.mock.calls.find(
      ([event]) => event === "resume"
    )?.[1];
    window.webContents.frameDestroyed = true;
    resume?.();
    await flushAsync();
    expect(window.loadURL).toHaveBeenCalledTimes(1);
  });

  it("warns without reloading while a reload is already in flight", async () => {
    const { window } = await startedWindow();
    window.loadURL.mockImplementationOnce(
      () => new Promise<void>(() => undefined)
    );
    window.webContents.frameDestroyed = true;
    window.emit("focus");
    window.emit("focus");
    await flushAsync();
    expect(m.log.warn).toHaveBeenLastCalledWith(
      "renderer-recovery",
      "Render frame disposed; not reloading (breaker tripped or recovery in flight)"
    );
    expect(window.loadURL).toHaveBeenCalledTimes(1);
    expect(m.reporter.reportReloadBudgetExhausted).not.toHaveBeenCalled();
  });

  it("reports the exhausted budget when frame reloads trip the breaker", async () => {
    const { window } = await startedWindow();
    window.webContents.frameDestroyed = true;
    for (let attempt = 0; attempt < MAX_CRASH_RELOADS; attempt += 1) {
      window.emit("focus");
      await flushAsync();
    }
    window.emit("focus");
    await flushAsync();
    expect(window.loadURL).toHaveBeenCalledTimes(MAX_CRASH_RELOADS);
    expect(m.reporter.reportReloadBudgetExhausted).toHaveBeenCalledWith(
      MAX_CRASH_RELOADS
    );
  });

  it("ignores focus on a window that was already suspended", async () => {
    const { window } = await startedWindow();
    window.emit("close", fakeNativeEvent());
    window.webContents.frameDestroyed = true;
    window.emit("focus");
    await flushAsync();
    expect(window.loadURL).not.toHaveBeenCalled();
    expect(m.log.warn).not.toHaveBeenCalled();
  });
});

describe("DesktopWindow golden title", () => {
  it("re-asserts the golden title on load and on renderer retitles", () => {
    new DesktopWindow({ golden: true }).init();
    const window = latestWindow();
    window.webContents.emit("did-finish-load");
    expect(window.setTitle).toHaveBeenCalledWith(GOLDEN_TITLE);
    const retitle = fakeNativeEvent();
    window.emit("page-title-updated", retitle);
    expect(retitle.defaultPrevented).toBe(true);
    expect(window.setTitle).toHaveBeenCalledTimes(2);
  });

  it("still blocks retitles on a suspended golden window without setting a title", () => {
    new DesktopWindow({ golden: true }).init();
    const window = latestWindow();
    window.emit("close", fakeNativeEvent());
    window.webContents.emit("did-finish-load");
    const retitle = fakeNativeEvent();
    window.emit("page-title-updated", retitle);
    expect(retitle.defaultPrevented).toBe(true);
    expect(window.setTitle).not.toHaveBeenCalled();
  });

  it("leaves a non-golden window's title to the page", () => {
    new DesktopWindow().init();
    const window = latestWindow();
    window.webContents.emit("did-finish-load");
    const retitle = fakeNativeEvent();
    window.emit("page-title-updated", retitle);
    expect(retitle.defaultPrevented).toBe(false);
    expect(window.setTitle).not.toHaveBeenCalled();
  });
});
