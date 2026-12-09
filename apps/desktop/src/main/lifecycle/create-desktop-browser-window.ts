import path from "node:path";
import { BrowserWindow, nativeImage } from "electron";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_WIDTH,
} from "../../shared/window-defaults.js";
import { resolveResourcesDir } from "../resources-dir.js";
import type { NativeWindowBounds } from "./renderer-window-session-state.js";
import { windowRevealSuppressedWebPreferences } from "./window-reveal-suppression.js";

const TRAFFIC_LIGHT_POSITION = { x: 19, y: 17 };
const INITIAL_WINDOW_BACKGROUND_COLOR = "#fbfbfb";
export const GOLDEN_WINDOW_TITLE = "Closedloop — GOLDEN";

export function createDesktopBrowserWindow(options: {
  bounds: NativeWindowBounds | null;
  golden: boolean;
  preloadPath: string;
  revealSuppressed: boolean;
}): BrowserWindow {
  return new BrowserWindow({
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    ...(options.bounds ?? {}),
    minWidth: MIN_WINDOW_WIDTH,
    show: false,
    backgroundColor: INITIAL_WINDOW_BACKGROUND_COLOR,
    ...(options.golden ? { title: GOLDEN_WINDOW_TITLE } : {}),
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: TRAFFIC_LIGHT_POSITION,
        }
      : {
          icon: nativeImage.createFromPath(
            path.join(resolveResourcesDir(), "icon-1024.png")
          ),
        }),
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      preload: options.preloadPath,
      additionalArguments: ["--closedloop-agent-dashboard-design-system"],
      ...windowRevealSuppressedWebPreferences(options.revealSuppressed),
    },
  });
}
