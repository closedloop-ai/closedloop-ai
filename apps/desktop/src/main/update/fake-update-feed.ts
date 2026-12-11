export const FAKE_UPDATE_FEED_ENV = "CL_DESKTOP_FAKE_UPDATE_FEED";

export const FAKE_UPDATE_HANDOFF_MARKER =
  "[fake-update-feed] finishUpdateInstall handoff complete";

export function getFakeUpdateFeedUrl(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const raw = env[FAKE_UPDATE_FEED_ENV];
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isPackagedUpdateFlowActive(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (isPackaged) {
    return true;
  }
  return getFakeUpdateFeedUrl(env) !== null;
}

export function isFakeUpdateFeedActive(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return !isPackaged && getFakeUpdateFeedUrl(env) !== null;
}

export type FakeFeedAutoUpdater = {
  forceDevUpdateConfig: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(options: { provider: "generic"; url: string }): void;
};

export function configureFakeUpdateFeed(
  autoUpdater: FakeFeedAutoUpdater,
  feedUrl: string
): void {
  autoUpdater.forceDevUpdateConfig = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.setFeedURL({ provider: "generic", url: feedUrl });
}
