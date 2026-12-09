import type { BrowserWindow, WebContents } from "electron";
import { gatewayLog } from "../logging/gateway-logger.js";

export const MAX_CRASH_RELOADS = 3;
export const CRASH_RELOAD_WINDOW_MS = 60_000;

export function isFrameDisposed(window: BrowserWindow | null): boolean {
  if (!window || window.isDestroyed()) {
    return false;
  }
  try {
    const contents = window.webContents;
    if (contents.isDestroyed()) {
      return false;
    }
    return contents.mainFrame.isDestroyed();
  } catch {
    return true;
  }
}

export function sendToRendererWindow(
  window: BrowserWindow | null,
  channel: string,
  ...args: unknown[]
): boolean {
  if (!window || window.isDestroyed()) {
    return false;
  }
  let contents: WebContents;
  try {
    contents = window.webContents;
  } catch (error) {
    warnDroppedSend(channel, error);
    return false;
  }
  return sendToRendererContents(contents, channel, ...args);
}

export type RenderProcessGoneDecision = {
  reload: boolean;
  budgetExhausted: boolean;
  reloadTimestamps: number[];
};

export function evaluateRenderProcessGone(input: {
  reason: string;
  disposing: boolean;
  quitting: boolean;
  now: number;
  reloadTimestamps: readonly number[];
}): RenderProcessGoneDecision {
  const pruned = input.reloadTimestamps.filter(
    (timestamp) => input.now - timestamp < CRASH_RELOAD_WINDOW_MS
  );
  if (input.disposing || input.quitting || input.reason === "clean-exit") {
    return { reload: false, budgetExhausted: false, reloadTimestamps: pruned };
  }
  if (pruned.length >= MAX_CRASH_RELOADS) {
    return { reload: false, budgetExhausted: true, reloadTimestamps: pruned };
  }
  return {
    reload: true,
    budgetExhausted: false,
    reloadTimestamps: [...pruned, input.now],
  };
}

export type FrameRecoveryDecision = {
  shouldReload: boolean;
  budgetExhausted: boolean;
  reloadTimestamps: number[];
};

export function evaluateFrameRecovery(input: {
  window: BrowserWindow | null;
  disposing: boolean;
  quitting: boolean;
  recovering: boolean;
  now: number;
  reloadTimestamps: readonly number[];
}): FrameRecoveryDecision {
  if (!input.window || input.window.isDestroyed()) {
    return declineFrameRecovery(input.reloadTimestamps);
  }
  if (input.disposing || input.quitting || input.recovering) {
    return declineFrameRecovery(input.reloadTimestamps);
  }
  if (!isFrameDisposed(input.window)) {
    return declineFrameRecovery(input.reloadTimestamps);
  }
  const decision = evaluateRenderProcessGone({
    reason: "frame-disposed",
    disposing: input.disposing,
    quitting: input.quitting,
    now: input.now,
    reloadTimestamps: input.reloadTimestamps,
  });
  return {
    shouldReload: decision.reload,
    budgetExhausted: decision.budgetExhausted,
    reloadTimestamps: decision.reloadTimestamps,
  };
}

function declineFrameRecovery(
  reloadTimestamps: readonly number[]
): FrameRecoveryDecision {
  return {
    shouldReload: false,
    budgetExhausted: false,
    reloadTimestamps: [...reloadTimestamps],
  };
}

export function isTrustedRendererSender(
  window: BrowserWindow | null,
  sender: WebContents
): boolean {
  if (!window || isRendererWindowGone(window)) {
    return false;
  }
  return sender === window.webContents;
}

export function isRendererWindowGone(window: BrowserWindow | null): boolean {
  return !window || window.isDestroyed();
}

export function sendToRendererContents(
  contents: WebContents,
  channel: string,
  ...args: unknown[]
): boolean {
  try {
    if (contents.isDestroyed()) {
      return false;
    }
    if (contents.mainFrame.isDestroyed()) {
      return false;
    }
    contents.send(channel, ...args);
    return true;
  } catch (error) {
    warnDroppedSend(channel, error);
    return false;
  }
}

function warnDroppedSend(channel: string, error: unknown): void {
  gatewayLog.warn(
    "renderer-ipc",
    `Dropped "${channel}": ${error instanceof Error ? error.message : String(error)}`
  );
}
