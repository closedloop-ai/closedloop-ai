import { vi } from "vitest";
import { FakeBrowserWindow } from "./fake-desktop-browser-window.js";

export type HealthReporterOptions = {
  getReloadsInWindow: () => number;
  isTearingDown: () => boolean;
  getRecoveredLoadUrl: () => string | null;
};

export const WORK_AREA = { x: 0, y: 0, width: 1000, height: 700 };
export const BUNDLED_RENDERER_URL = "app://renderer/design-system/index.html";

export const desktopWindowMocks = {
  windows: [] as FakeBrowserWindow[],
  firstLoad: null as (() => Promise<void>) | null,
  createDesktopBrowserWindow: vi.fn((options: unknown) => {
    const created = new FakeBrowserWindow(options);
    const firstLoad = desktopWindowMocks.firstLoad;
    if (firstLoad) {
      created.loadURL.mockImplementationOnce(firstLoad);
      desktopWindowMocks.firstLoad = null;
    }
    desktopWindowMocks.windows.push(created);
    return created;
  }),
  protocolHandle: vi.fn(),
  appFocus: vi.fn(),
  appOn: vi.fn(),
  appOff: vi.fn(),
  powerMonitorOn: vi.fn<(event: string, handler: () => void) => void>(),
  powerMonitorOff: vi.fn(),
  getDisplayMatching: vi.fn(() => ({ workArea: WORK_AREA })),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  reporterOptions: [] as HealthReporterOptions[],
  reporter: {
    installListeners: vi.fn(),
    reportReloadBudgetExhausted: vi.fn(),
    dispose: vi.fn(),
  },
  activateAfterSignIn: vi.fn(),
};

export function latestWindow(): FakeBrowserWindow {
  const created = desktopWindowMocks.windows.at(-1);
  if (!created) {
    throw new Error("no BrowserWindow was created");
  }
  return created;
}

export function flushAsync(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export function resetDesktopWindowMocks(): void {
  desktopWindowMocks.windows.length = 0;
  desktopWindowMocks.reporterOptions.length = 0;
  desktopWindowMocks.firstLoad = null;
  vi.clearAllMocks();
}
