import type { BrowserWindow } from "electron";
import { MIN_WINDOW_WIDTH } from "../../shared/window-defaults.js";

export type NativeWindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type RendererWindowSessionState = {
  bounds: NativeWindowBounds;
  hash: string;
  maximized: boolean;
  fullScreen: boolean;
};

export function captureRendererWindowSessionState(
  browserWindow: BrowserWindow
): RendererWindowSessionState {
  return {
    bounds: browserWindow.getNormalBounds(),
    hash: rendererHashFromUrl(browserWindow.webContents.getURL()),
    maximized: browserWindow.isMaximized(),
    fullScreen: browserWindow.isFullScreen(),
  };
}

export function tryCaptureRendererWindowSessionState(
  browserWindow: BrowserWindow
): { state: RendererWindowSessionState | null; error: unknown } {
  try {
    return {
      state: captureRendererWindowSessionState(browserWindow),
      error: null,
    };
  } catch (error) {
    return { state: null, error };
  }
}

export function tryDestroyRendererWindow(
  browserWindow: BrowserWindow
): unknown {
  try {
    browserWindow.destroy();
    return null;
  } catch (error) {
    return browserWindow.isDestroyed() ? null : error;
  }
}

export function applyWindowPresentation(
  browserWindow: BrowserWindow,
  state: RendererWindowSessionState | null
): void {
  if (state?.maximized) {
    browserWindow.maximize();
  }
  if (state?.fullScreen) {
    browserWindow.setFullScreen(true);
  }
}

export function clampWindowBounds(
  bounds: NativeWindowBounds,
  workArea: NativeWindowBounds
): NativeWindowBounds {
  const width = Math.min(
    Math.max(MIN_WINDOW_WIDTH, bounds.width),
    workArea.width
  );
  const height = Math.min(Math.max(1, bounds.height), workArea.height);
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;

  return {
    x: Math.min(Math.max(bounds.x, workArea.x), maxX),
    y: Math.min(Math.max(bounds.y, workArea.y), maxY),
    width,
    height,
  };
}

export function rendererUrlWithHash(url: string, hash: string): string {
  const parsed = new URL(url);
  parsed.hash = hash;
  return parsed.href;
}

export function rendererRouteHash(route: string): string {
  const normalized = route.startsWith("/") ? route : `/${route}`;
  return `#${normalized}`;
}

export function rendererRouteOpenDecision(
  hasLiveWindow: boolean,
  route: string
): { initialHash: string | null; queuedRoute: string | null } {
  return hasLiveWindow
    ? { initialHash: null, queuedRoute: route }
    : { initialHash: rendererRouteHash(route), queuedRoute: null };
}

export function rendererHashFromUrl(url: string): string {
  try {
    return new URL(url).hash;
  } catch {
    return "";
  }
}
