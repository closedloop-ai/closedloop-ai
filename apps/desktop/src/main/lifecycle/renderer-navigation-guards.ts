import { isPublicStorybookFrameUrl } from "@repo/api/src/types/storybook-origins";
import { type BrowserWindow, shell } from "electron";
import { openDocumentAssetDownload } from "../ipc/document-asset-proxy.js";
import { isAllowedRendererExternalUrl } from "../settings/external-url-allowlist.js";

type RendererNavigationGuardOptions = {
  browserWindow: BrowserWindow;
  isAllowedNavigation: (url: string) => boolean;
  isCurrentWindow: () => boolean;
};

export function installRendererNavigationGuards(
  options: RendererNavigationGuardOptions
): void {
  const { browserWindow } = options;
  browserWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!options.isCurrentWindow()) {
      return { action: "deny" };
    }
    if (
      openDocumentAssetDownload(url, (assetUrl) =>
        browserWindow.webContents.downloadURL(assetUrl)
      )
    ) {
      return { action: "deny" };
    }
    if (isAllowedRendererExternalUrl(url)) {
      shell.openExternal(url).catch(() => undefined);
    }
    return { action: "deny" };
  });

  browserWindow.webContents.on("will-navigate", (event, url) => {
    if (!options.isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });
  browserWindow.webContents.on("will-frame-navigate", (details) => {
    if (!details.isMainFrame && isPublicStorybookFrameUrl(details.url)) {
      return;
    }
    if (!options.isAllowedNavigation(details.url)) {
      details.preventDefault();
    }
  });
}
