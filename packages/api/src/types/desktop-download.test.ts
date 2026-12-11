import { describe, expect, it } from "vitest";
import {
  DESKTOP_LATEST_LINUX_APPIMAGE_URL,
  DESKTOP_LATEST_RELEASE_PAGE_URL,
} from "./desktop-download";
import {
  buildDesktopReleaseChannelPageUrl,
  DesktopPublicMirrorRepo,
  DesktopReleaseChannel,
  DesktopReleaseOwner,
} from "./desktop-release";

describe("DESKTOP_LATEST_RELEASE_PAGE_URL", () => {
  it("spells the channel page exactly as its builder does", () => {
    expect(DESKTOP_LATEST_RELEASE_PAGE_URL).toBe(
      buildDesktopReleaseChannelPageUrl(DesktopPublicMirrorRepo)
    );
  });
});

describe("DESKTOP_LATEST_LINUX_APPIMAGE_URL", () => {
  it("names the channel's fixed AppImage on the public mirror", () => {
    expect(DESKTOP_LATEST_LINUX_APPIMAGE_URL).toBe(
      `https://github.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${DesktopReleaseChannel}/Closedloop-linux-x64.AppImage`
    );
  });
});
