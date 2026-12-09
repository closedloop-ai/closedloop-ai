import type { WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WindowRevealReason,
  WindowShowIntent,
} from "../src/main/lifecycle/initial-window-reveal-gate.js";
import { SUPPRESSED_APP_ACTIVATIONS_KEY } from "../src/main/lifecycle/window-reveal-suppression.js";
import { DesktopWindow } from "../src/main/window.js";
import { DesktopRendererEventChannel } from "../src/shared/desktop-renderer-event-channel.js";
import { RendererReadyPhase } from "../src/shared/renderer-ready-phase.js";
import {
  BUNDLED_RENDERER_URL,
  flushAsync,
  latestWindow,
  desktopWindowMocks as m,
  resetDesktopWindowMocks,
  WORK_AREA,
} from "./helpers/desktop-window-mock-state.js";
import { fakeNativeEvent } from "./helpers/fake-desktop-browser-window.js";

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

vi.mock("../src/main/auth/activate-after-sign-in.js", async () => {
  const { desktopWindowMocks } = await import(
    "./helpers/desktop-window-mock-state.js"
  );
  return { activateAfterSignIn: desktopWindowMocks.activateAfterSignIn };
});

const DEV_RENDERER_URL = "http://localhost:5173/";
const DEV_ARG = `--closedloop-renderer-url=${DEV_RENDERER_URL}`;
const NO_REVEAL_ARG = "--e2e-no-reveal";
const PRELOAD_PATH_PATTERN = /preload-design-system\.cjs$/;

let savedArgv: string[] = [];

function webContentsOf(desktopWindow: DesktopWindow): WebContents {
  const browserWindow = desktopWindow.getWindow();
  if (!browserWindow) {
    throw new Error("DesktopWindow has no window");
  }
  return browserWindow.webContents;
}

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
} {
  let resolve = (): void => undefined;
  let reject = (_error: Error): void => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  savedArgv = [...process.argv];
  resetDesktopWindowMocks();
});

afterEach(() => {
  process.argv = savedArgv;
  Reflect.deleteProperty(globalThis, SUPPRESSED_APP_ACTIVATIONS_KEY);
});

describe("DesktopWindow creation and load", () => {
  it("logs an initial load that rejects, and retries registration next load", async () => {
    m.protocolHandle.mockImplementationOnce(() => {
      throw new Error("handle boom");
    });
    const failing = new DesktopWindow();
    failing.init();
    await flushAsync();
    expect(m.log.error).toHaveBeenCalledWith(
      "renderer-load",
      "Initial renderer load failed unexpectedly: handle boom"
    );
    expect(latestWindow().loadURL).not.toHaveBeenCalled();

    new DesktopWindow().init();
    await flushAsync();
    expect(m.protocolHandle).toHaveBeenCalledTimes(2);
    expect(latestWindow().loadURL).toHaveBeenCalledWith(BUNDLED_RENDERER_URL);
  });

  it("creates a non-golden, revealable window and loads the bundled renderer", async () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.init();
    desktopWindow.init();
    await flushAsync();
    expect(m.createDesktopBrowserWindow).toHaveBeenCalledTimes(1);
    expect(latestWindow().createOptions).toEqual({
      bounds: null,
      golden: false,
      preloadPath: expect.stringMatching(PRELOAD_PATH_PATTERN),
      revealSuppressed: false,
    });
    expect(latestWindow().loadURL).toHaveBeenCalledWith(BUNDLED_RENDERER_URL);
    expect(m.reporter.installListeners).toHaveBeenCalledWith(
      latestWindow().webContents
    );
    expect(m.reporterOptions[0]?.getRecoveredLoadUrl()).toBeNull();
    expect(m.reporterOptions[0]?.getReloadsInWindow()).toBe(0);
  });

  it("passes golden and reveal suppression through to the native window", () => {
    process.argv = [...savedArgv, NO_REVEAL_ARG];
    new DesktopWindow({ golden: true }).init();
    expect(latestWindow().createOptions).toMatchObject({
      golden: true,
      revealSuppressed: true,
    });
  });

  it("prefers the dev renderer and only allows navigation to it", async () => {
    process.argv = [...savedArgv, DEV_ARG];
    new DesktopWindow().init();
    await flushAsync();
    const created = latestWindow();
    expect(created.loadURL).toHaveBeenCalledWith(DEV_RENDERER_URL);
    expect(m.reporterOptions[0]?.getRecoveredLoadUrl()).toBe(DEV_RENDERER_URL);

    const allowed = fakeNativeEvent();
    created.webContents.emit("will-navigate", allowed, DEV_RENDERER_URL);
    expect(allowed.defaultPrevented).toBe(false);
    const foreign = fakeNativeEvent();
    created.webContents.emit("will-navigate", foreign, BUNDLED_RENDERER_URL);
    expect(foreign.defaultPrevented).toBe(true);
    const unparsable = fakeNativeEvent();
    created.webContents.emit("will-navigate", unparsable, "not a url");
    expect(unparsable.defaultPrevented).toBe(true);
  });

  it("skips the bundled fallback when the window was replaced mid-load", async () => {
    process.argv = [...savedArgv, DEV_ARG];
    const devLoad = deferred();
    m.firstLoad = () => devLoad.promise;
    new DesktopWindow().init();
    const first = latestWindow();
    first.emit("close", fakeNativeEvent());
    devLoad.reject(new Error("dev down"));
    await flushAsync();
    expect(first.loadURL).toHaveBeenCalledTimes(1);
    const navigation = fakeNativeEvent();
    first.webContents.emit("will-navigate", navigation, BUNDLED_RENDERER_URL);
    expect(navigation.defaultPrevented).toBe(true);
  });
});

describe("DesktopWindow close and suspension", () => {
  it("lets a quitting window close without suspending it", () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.init();
    desktopWindow.setQuitting();
    expect(m.reporterOptions[0]?.isTearingDown()).toBe(true);
    const event = fakeNativeEvent();
    latestWindow().emit("close", event);
    expect(event.defaultPrevented).toBe(false);
    expect(desktopWindow.getWindow()).not.toBeNull();
    desktopWindow.show();
    expect(m.createDesktopBrowserWindow).toHaveBeenCalledTimes(1);
    expect(latestWindow().show).not.toHaveBeenCalled();
  });

  it("suspends on close and restores bounds, hash, and maximize on reopen", async () => {
    const onRendererReleased = vi.fn();
    const desktopWindow = new DesktopWindow({ onRendererReleased });
    desktopWindow.init();
    await flushAsync();
    const first = latestWindow();
    first.webContents.url = `${BUNDLED_RENDERER_URL}#/sessions`;
    first.bounds = { x: -50, y: 10, width: 2000, height: 300 };
    first.maximized = true;
    const event = fakeNativeEvent();
    first.emit("close", event);
    expect(event.defaultPrevented).toBe(true);
    expect(first.destroyed).toBe(true);
    expect(desktopWindow.getWindow()).toBeNull();
    expect(desktopWindow.isRendererWindowGone()).toBe(true);
    expect(onRendererReleased).toHaveBeenCalledTimes(1);
    expect(m.reporter.dispose).toHaveBeenCalledTimes(1);

    const stale = fakeNativeEvent();
    first.emit("close", stale);
    expect(stale.defaultPrevented).toBe(false);

    desktopWindow.show();
    await flushAsync();
    const second = latestWindow();
    expect(m.getDisplayMatching).toHaveBeenCalledWith(first.bounds);
    expect(second.createOptions).toMatchObject({
      bounds: { x: 0, y: 10, width: WORK_AREA.width, height: 300 },
    });
    expect(second.loadURL).toHaveBeenCalledWith(
      `${BUNDLED_RENDERER_URL}#/sessions`
    );
    expect(second.maximize).toHaveBeenCalledTimes(1);
    expect(second.setFullScreen).not.toHaveBeenCalled();
    expect(second.show).toHaveBeenCalledTimes(2);
    expect(second.focus).toHaveBeenCalledTimes(1);
  });

  it("warns when the window state cannot be captured and reopens unrestored", () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.init();
    latestWindow().captureError = "capture gone";
    latestWindow().emit("close", fakeNativeEvent());
    expect(m.log.warn).toHaveBeenCalledWith(
      "renderer-suspension",
      "Unable to capture renderer window state: capture gone"
    );
    desktopWindow.show();
    expect(latestWindow().createOptions).toMatchObject({ bounds: null });
    expect(m.getDisplayMatching).not.toHaveBeenCalled();
  });

  it("keeps the window when destroy fails and reports the error", () => {
    const onRendererReleased = vi.fn();
    const desktopWindow = new DesktopWindow({ onRendererReleased });
    desktopWindow.init();
    const first = latestWindow();
    first.captureError = new Error("capture boom");
    first.destroyError = new Error("destroy boom");
    first.emit("close", fakeNativeEvent());
    expect(m.log.warn).toHaveBeenCalledWith(
      "renderer-suspension",
      "Unable to capture renderer window state: capture boom"
    );
    expect(m.log.error).toHaveBeenCalledWith(
      "renderer-suspension",
      "Unable to destroy renderer window: destroy boom"
    );
    expect(desktopWindow.getWindow()).not.toBeNull();
    expect(desktopWindow.isTrustedSender(webContentsOf(desktopWindow))).toBe(
      true
    );
    expect(onRendererReleased).not.toHaveBeenCalled();

    first.destroyError = "plain destroy failure";
    first.emit("close", fakeNativeEvent());
    expect(m.log.error).toHaveBeenLastCalledWith(
      "renderer-suspension",
      "Unable to destroy renderer window: plain destroy failure"
    );
  });

  it("dispose destroys the window, tears down listeners, and allows a rebuild", () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.init();
    const first = latestWindow();
    const resumeHandler = m.powerMonitorOn.mock.calls[0]?.[1];
    desktopWindow.dispose();
    expect(first.destroyed).toBe(true);
    expect(desktopWindow.getWindow()).toBeNull();
    expect(m.reporter.dispose).toHaveBeenCalledTimes(1);
    expect(m.powerMonitorOff).toHaveBeenCalledWith("resume", resumeHandler);
    expect(m.reporterOptions[0]?.isTearingDown()).toBe(false);
    desktopWindow.init();
    expect(m.createDesktopBrowserWindow).toHaveBeenCalledTimes(2);
  });
});

describe("DesktopWindow reveal", () => {
  it("reveals unfocused on the Shell phase and resolves initial-show waiters", async () => {
    const onRendererMounted = vi.fn();
    const desktopWindow = new DesktopWindow({ onRendererMounted });
    desktopWindow.init();
    const waiter = vi.fn();
    const shown = desktopWindow.whenInitiallyShown().then(waiter);
    desktopWindow.handleRendererReady(
      webContentsOf(desktopWindow),
      RendererReadyPhase.Shell
    );
    await flushAsync();
    expect(onRendererMounted).not.toHaveBeenCalled();
    expect(m.log.info).toHaveBeenCalledWith(
      "startup",
      `Desktop window visible reason=${WindowRevealReason.RendererReady}`
    );
    expect(latestWindow().show).toHaveBeenCalledTimes(1);
    expect(latestWindow().focus).not.toHaveBeenCalled();
    expect(waiter).toHaveBeenCalledTimes(1);
    await shown;
    const late = vi.fn();
    await desktopWindow.whenInitiallyShown().then(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("ignores a readiness signal from a foreign renderer", async () => {
    const onRendererMounted = vi.fn();
    const desktopWindow = new DesktopWindow({ onRendererMounted });
    desktopWindow.init();
    const other = new DesktopWindow();
    other.init();
    desktopWindow.handleRendererReady(
      webContentsOf(other),
      RendererReadyPhase.Mounted
    );
    await flushAsync();
    expect(desktopWindow.isTrustedSender(webContentsOf(other))).toBe(false);
    expect(onRendererMounted).not.toHaveBeenCalled();
    expect(m.log.info).not.toHaveBeenCalled();
  });

  it("reports Mounted and reveals with the readiness reason", async () => {
    const onRendererMounted = vi.fn();
    const desktopWindow = new DesktopWindow({
      onRendererMounted,
      waitForInitialRevealReadiness: () =>
        Promise.resolve(WindowRevealReason.AppMounted),
    });
    desktopWindow.init();
    desktopWindow.handleRendererReady(
      webContentsOf(desktopWindow),
      RendererReadyPhase.Mounted
    );
    await flushAsync();
    expect(onRendererMounted).toHaveBeenCalledTimes(1);
    expect(m.log.info).toHaveBeenCalledWith(
      "startup",
      `Desktop window visible reason=${WindowRevealReason.AppMounted}`
    );
  });

  it("warns and reveals anyway when the readiness wait rejects", async () => {
    const desktopWindow = new DesktopWindow({
      waitForInitialRevealReadiness: () =>
        Promise.reject(new Error("wait boom")),
    });
    desktopWindow.init();
    desktopWindow.show(WindowShowIntent.AppActivated);
    await flushAsync();
    expect(m.log.warn).toHaveBeenCalledWith(
      "startup",
      "Initial window readiness wait failed, revealing anyway: wait boom"
    );
    expect(latestWindow().show).toHaveBeenCalledTimes(2);
    expect(latestWindow().focus).toHaveBeenCalledTimes(1);
  });

  it("does not put a destroyed window on screen when the reveal lands", async () => {
    const readiness = deferred();
    const desktopWindow = new DesktopWindow({
      waitForInitialRevealReadiness: () =>
        readiness.promise.then(() => WindowRevealReason.RendererReady),
    });
    desktopWindow.init();
    desktopWindow.handleRendererReady(
      webContentsOf(desktopWindow),
      RendererReadyPhase.Shell
    );
    latestWindow().destroyed = true;
    readiness.resolve();
    await desktopWindow.whenInitiallyShown();
    expect(m.log.info).toHaveBeenCalledTimes(1);
    expect(latestWindow().show).not.toHaveBeenCalled();
  });

  it("keeps a suppressed launch off screen, resolves waiters, and records the activation instead of running it", async () => {
    process.argv = [...savedArgv, NO_REVEAL_ARG];
    const desktopWindow = new DesktopWindow();
    desktopWindow.returnFromBrowserSignIn();
    await desktopWindow.whenInitiallyShown();
    expect(latestWindow().show).not.toHaveBeenCalled();
    expect(m.activateAfterSignIn).toHaveBeenCalledWith({
      window: desktopWindow.getWindow(),
      activateApp: expect.any(Function),
    });
    m.activateAfterSignIn.mock.calls[0]?.[0]?.activateApp();
    expect(m.appFocus).not.toHaveBeenCalled();
    expect(suppressedAppActivations()).toBe(1);
  });

  it("activates the app after a browser sign-in", () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.returnFromBrowserSignIn();
    expect(latestWindow().show).toHaveBeenCalledTimes(2);
    expect(m.activateAfterSignIn).toHaveBeenCalledWith({
      window: desktopWindow.getWindow(),
      activateApp: expect.any(Function),
    });
    m.activateAfterSignIn.mock.calls[0]?.[0]?.activateApp();
    expect(m.appFocus).toHaveBeenCalledWith({ steal: true });
    expect(suppressedAppActivations()).toBe(0);
  });
});

describe("DesktopWindow renderer events and routes", () => {
  it("holds a route until NavigationReady, then delivers events live", () => {
    const onRendererNavigationReady = vi.fn();
    const desktopWindow = new DesktopWindow({ onRendererNavigationReady });
    desktopWindow.init();
    const contents = latestWindow().webContents;
    expect(
      desktopWindow.sendToRenderer(DesktopRendererEventChannel.DbChanged, 1)
    ).toBe(false);
    desktopWindow.showRoute("/branches", WindowShowIntent.AppActivated);
    expect(contents.sent).toEqual([]);
    desktopWindow.handleRendererReady(
      webContentsOf(desktopWindow),
      RendererReadyPhase.NavigationReady
    );
    expect(contents.sent).toEqual([
      { channel: DesktopRendererEventChannel.NavigateTab, args: ["/branches"] },
    ]);
    expect(onRendererNavigationReady).toHaveBeenCalledTimes(1);
    expect(
      desktopWindow.sendToRenderer(DesktopRendererEventChannel.DbChanged, 2)
    ).toBe(true);
    expect(contents.sent.at(-1)).toEqual({
      channel: DesktopRendererEventChannel.DbChanged,
      args: [2],
    });
  });

  it("opens a route in the URL hash when no window is live", async () => {
    const desktopWindow = new DesktopWindow();
    desktopWindow.showRoute("agents");
    await flushAsync();
    expect(latestWindow().loadURL).toHaveBeenCalledWith(
      `${BUNDLED_RENDERER_URL}#/agents`
    );
    expect(latestWindow().focus).toHaveBeenCalledTimes(1);
    expect(latestWindow().webContents.sent).toEqual([]);
  });
});

function suppressedAppActivations(): number {
  const recorded: number | undefined = Reflect.get(
    globalThis,
    SUPPRESSED_APP_ACTIVATIONS_KEY
  );
  return recorded ?? 0;
}
