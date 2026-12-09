// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  type DesktopDownloadHrefs,
  DesktopOs,
  DetectedPlatform,
} from "../../lib/desktop-platform-availability";
import { DesktopDownloadAction } from "../desktop-download-action";

const DOWNLOAD_HREFS = {
  [DesktopOs.Linux]: "https://downloads.test/Closedloop-linux-x64.AppImage",
  [DesktopOs.Mac]: "https://downloads.test/Closedloop-universal.dmg",
  [DesktopOs.Windows]: null,
} as const;

const NO_INSTALLER_NAME = "no-installer-exit";
const POST_INSTALL_NAME = "post-install-exit";
const MAC_INSTALL_NAME = "Download Mac Desktop App";
const LINUX_INSTALL_NAME = "Download Linux Desktop App";

const PLATFORMS = [
  null,
  DetectedPlatform.Unrecognized,
  DesktopOs.Mac,
  DesktopOs.Windows,
] as const;

const NO_INSTALLER_HREFS = {
  [DesktopOs.Linux]: null,
  [DesktopOs.Mac]: null,
  [DesktopOs.Windows]: null,
} as const;

function renderAction({
  detectedOs,
  downloaded,
  downloadHrefs = DOWNLOAD_HREFS,
}: {
  detectedOs: (typeof PLATFORMS)[number];
  downloaded: boolean;
  downloadHrefs?: DesktopDownloadHrefs;
}) {
  return render(
    <DesktopDownloadAction
      detectedOs={detectedOs}
      downloaded={downloaded}
      downloadHrefs={downloadHrefs}
      noInstallerAction={<button type="button">{NO_INSTALLER_NAME}</button>}
      onDownload={vi.fn()}
      postInstallAction={<button type="button">{POST_INSTALL_NAME}</button>}
    />
  );
}

function forwardControlNames(): string[] {
  return [
    ...screen.queryAllByRole("button"),
    ...screen.queryAllByRole("link"),
  ].map((control) => control.textContent ?? "");
}

const HREF_MAPS = [
  { hrefs: DOWNLOAD_HREFS, label: "macOS published" },
  { hrefs: NO_INSTALLER_HREFS, label: "no installer published" },
] as const;

describe("DesktopDownloadAction forward-control invariant (ISS-11261)", () => {
  for (const { hrefs, label } of HREF_MAPS) {
    for (const detectedOs of PLATFORMS) {
      for (const downloaded of [false, true]) {
        it(`carries at least one pressable control for ${String(detectedOs)} / downloaded=${downloaded} / ${label}`, () => {
          renderAction({ detectedOs, downloaded, downloadHrefs: hrefs });

          expect(forwardControlNames().length).toBeGreaterThan(0);
        });
      }
    }
  }

  it("withholds the installer but not the way out before detection answers", () => {
    renderAction({ detectedOs: null, downloaded: false });

    expect(
      screen.getByRole("button", { name: NO_INSTALLER_NAME })
    ).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.queryByRole("button", { name: POST_INSTALL_NAME })
    ).toBeNull();
  });

  it("states the gap and offers the no-installer exit for an unpublished platform", () => {
    renderAction({ detectedOs: DesktopOs.Windows, downloaded: false });

    expect(screen.getByText("Not available for Windows yet")).toBeDefined();
    expect(
      screen.getByRole("button", { name: NO_INSTALLER_NAME })
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("keeps the gap arm for an unpublished platform that claims an install", () => {
    renderAction({ detectedOs: DesktopOs.Windows, downloaded: true });

    expect(screen.getByText("Not available for Windows yet")).toBeDefined();
    expect(screen.queryByText("Windows · x64 installer")).toBeNull();
  });

  it("offers the named installer for a published platform", () => {
    renderAction({ detectedOs: DesktopOs.Mac, downloaded: false });

    expect(
      screen.getByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", DOWNLOAD_HREFS[DesktopOs.Mac]);
    expect(screen.getByText("macOS · Universal installer")).toBeDefined();
    expect(
      screen.queryByRole("button", { name: POST_INSTALL_NAME })
    ).toBeNull();
  });

  it("replaces the installer with the post-install exit once it is taken", () => {
    renderAction({ detectedOs: DesktopOs.Mac, downloaded: true });

    expect(
      screen.getByRole("button", { name: POST_INSTALL_NAME })
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
  });

  it("names every platform for an agent it could not read", () => {
    renderAction({
      detectedOs: DetectedPlatform.Unrecognized,
      downloaded: false,
    });

    expect(
      screen.getByRole("link", { name: MAC_INSTALL_NAME })
    ).toHaveAttribute("href", DOWNLOAD_HREFS[DesktopOs.Mac]);
    expect(
      screen.getByRole("link", { name: LINUX_INSTALL_NAME })
    ).toHaveAttribute("href", DOWNLOAD_HREFS[DesktopOs.Linux]);
    expect(screen.getByText("Not available for Windows yet")).toBeDefined();
  });

  it("offers a single post-install exit to an unreadable agent that installed", () => {
    renderAction({
      detectedOs: DetectedPlatform.Unrecognized,
      downloaded: true,
    });

    expect(
      screen.getAllByRole("button", { name: POST_INSTALL_NAME })
    ).toHaveLength(1);
    expect(screen.queryByRole("link", { name: MAC_INSTALL_NAME })).toBeNull();
    expect(screen.queryByText("Not available for Windows yet")).toBeNull();
  });

  it("gives an unreadable agent one exit when no platform has an installer", () => {
    renderAction({
      detectedOs: DetectedPlatform.Unrecognized,
      downloaded: false,
      downloadHrefs: NO_INSTALLER_HREFS,
    });

    expect(
      screen.getAllByRole("button", { name: NO_INSTALLER_NAME })
    ).toHaveLength(1);
    expect(screen.getByText("Not available for Windows yet")).toBeDefined();
    expect(screen.getByText("Not available for Linux yet")).toBeDefined();
    expect(screen.getByText("Not available for macOS yet")).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("withholds the no-installer exit when a platform does resolve", () => {
    renderAction({
      detectedOs: DetectedPlatform.Unrecognized,
      downloaded: false,
    });

    expect(screen.getByRole("link", { name: MAC_INSTALL_NAME })).toBeDefined();
    expect(
      screen.queryByRole("button", { name: NO_INSTALLER_NAME })
    ).toBeNull();
  });
});

describe("DesktopDownloadAction installer-gap follow-up (ISS-12364)", () => {
  function renderWithFollowUp(detectedOs: (typeof PLATFORMS)[number]) {
    const followUp = vi.fn((os: DesktopOs) => (
      <p data-testid="gap-follow-up">{`follow-up:${os}`}</p>
    ));
    render(
      <DesktopDownloadAction
        detectedOs={detectedOs}
        downloaded={false}
        downloadHrefs={DOWNLOAD_HREFS}
        installerGapFollowUp={followUp}
        noInstallerAction={<button type="button">{NO_INSTALLER_NAME}</button>}
        onDownload={vi.fn()}
        postInstallAction={<button type="button">{POST_INSTALL_NAME}</button>}
      />
    );
    return followUp;
  }

  it("renders it for the unpublished platform, above the no-installer exit", () => {
    const followUp = renderWithFollowUp(DesktopOs.Windows);

    expect(followUp).toHaveBeenCalledWith(DesktopOs.Windows);
    const rendered = screen.getByTestId("gap-follow-up");
    expect(rendered.textContent).toBe(`follow-up:${DesktopOs.Windows}`);
    const exit = screen.getByRole("button", { name: NO_INSTALLER_NAME });
    expect(rendered.compareDocumentPosition(exit)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  for (const detectedOs of [
    null,
    DetectedPlatform.Unrecognized,
    DesktopOs.Mac,
  ] as const) {
    it(`does not render it for ${String(detectedOs)}`, () => {
      const followUp = renderWithFollowUp(detectedOs);

      expect(followUp).not.toHaveBeenCalled();
      expect(screen.queryByTestId("gap-follow-up")).toBeNull();
    });
  }
});
