import { useEffect } from "react";
import { PackagedUpdateInstallBlockedReason } from "../../shared/packaged-update-install-blocked-reason";
import { UpdateBanner } from "./UpdateBanner";
import type { UpdateBannerState } from "./update-banner-state";

const meta = {
  title: "Composites v1.0/Desktop Shell/Update Banner",
  tags: ["deprecated"],
  component: UpdateBanner,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const Hidden = {
  render: () =>
    renderScenario({
      caption: "Idle - no banner.",
      status: {
        status: "idle",
        updateAvailable: false,
        readyToInstall: false,
      },
    }),
};

export const Available = {
  render: () =>
    renderScenario({
      caption: "Available - informational strip, no action yet.",
      status: {
        status: "available",
        updateAvailable: true,
        readyToInstall: false,
        version: "1.42.0",
      },
    }),
};

export const Downloading = {
  render: () =>
    renderScenario({
      caption: "Downloading - progress is in the message, not a spinner.",
      status: {
        status: "downloading",
        updateAvailable: true,
        readyToInstall: false,
        version: "1.42.0",
        percent: 63,
      },
    }),
};

export const ReadyToInstall = {
  render: () =>
    renderScenario({
      caption: "Downloaded - a status line with a Relaunch button.",
      status: {
        status: "downloaded",
        updateAvailable: true,
        readyToInstall: true,
        version: "1.42.0",
      },
    }),
};

export const UpdateFailed = {
  render: () =>
    renderScenario({
      caption: "Error - destructive wash, retries automatically.",
      status: {
        status: "error",
        updateAvailable: false,
        readyToInstall: false,
        error: "net::ERR_CONNECTION_RESET",
      },
    }),
};

export const InstallBlockedReadOnlyVolume = {
  render: () =>
    renderScenario({
      caption: "Read-only volume - the strip offers Move & Update.",
      status: {
        status: "error",
        updateAvailable: true,
        readyToInstall: false,
        installBlockedReason: PackagedUpdateInstallBlockedReason.ReadOnlyVolume,
      },
    }),
};

type UpdateBannerScenario = {
  caption: string;
  status: UpdateBannerState;
};

function UpdateBannerScenarioView({ caption, status }: UpdateBannerScenario) {
  useEffect(() => {
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        applyUpdate: () => Promise.resolve(),
        moveToApplications: () => Promise.resolve(true),
      },
      writable: true,
    });
    window.dispatchEvent(
      new CustomEvent("desktop:update-status", { detail: status })
    );
  }, [status]);

  return (
    <div className="flex flex-col">
      <UpdateBanner />
      <p className="px-4 py-3 text-muted-foreground text-sm">{caption}</p>
    </div>
  );
}

function renderScenario(scenario: UpdateBannerScenario) {
  return <UpdateBannerScenarioView {...scenario} />;
}
