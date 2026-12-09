"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import {
  AppleIcon,
  MonitorDownIcon,
  MonitorIcon,
  TerminalIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  DESKTOP_OS_VALUES,
  type DesktopDownloadHrefs,
  DesktopOs,
  type DetectedPlatform,
  describeDesktopInstallerGap,
  isDesktopOs,
} from "../lib/desktop-platform-availability";

export type DesktopDownloadActionProps = {
  readonly detectedOs: DetectedPlatform | null;
  readonly downloadHrefs: DesktopDownloadHrefs;
  readonly downloaded: boolean;
  readonly installerGapFollowUp?: (os: DesktopOs) => ReactNode;
  readonly noInstallerAction?: ReactNode;
  readonly onDownload: () => void;
  readonly postInstallAction: ReactNode;
};

export function DesktopDownloadAction({
  detectedOs,
  downloadHrefs,
  downloaded,
  installerGapFollowUp,
  noInstallerAction,
  onDownload,
  postInstallAction,
}: DesktopDownloadActionProps) {
  if (detectedOs === null) {
    return <>{noInstallerAction}</>;
  }

  if (!isDesktopOs(detectedOs)) {
    return (
      <UnrecognizedPlatformDownload
        downloaded={downloaded}
        downloadHrefs={downloadHrefs}
        noInstallerAction={noInstallerAction}
        onDownload={onDownload}
        postInstallAction={postInstallAction}
      />
    );
  }

  const downloadHref = downloadHrefs[detectedOs];
  if (downloadHref === null) {
    return (
      <DesktopInstallerGap
        followUp={installerGapFollowUp?.(detectedOs)}
        noInstallerAction={noInstallerAction}
        os={detectedOs}
      />
    );
  }

  return (
    <DesktopDownloadControls
      detectedOs={detectedOs}
      downloaded={downloaded}
      downloadHref={downloadHref}
      onDownload={onDownload}
      postInstallAction={postInstallAction}
    />
  );
}

const DESKTOP_DOWNLOADS = {
  [DesktopOs.Mac]: {
    buttonLabel: "Download Mac Desktop App",
    detail: "macOS · Universal installer",
    icon: AppleIcon,
  },
  [DesktopOs.Windows]: {
    buttonLabel: "Download Windows Desktop App",
    detail: "Windows · x64 installer",
    icon: MonitorDownIcon,
  },
  [DesktopOs.Linux]: {
    buttonLabel: "Download Linux Desktop App",
    detail: "Linux · AppImage",
    icon: TerminalIcon,
  },
} satisfies Record<
  DesktopOs,
  {
    buttonLabel: string;
    detail: string;
    icon: typeof AppleIcon;
  }
>;

function UnrecognizedPlatformDownload({
  downloadHrefs,
  downloaded,
  noInstallerAction,
  onDownload,
  postInstallAction,
}: {
  readonly downloadHrefs: DesktopDownloadHrefs;
  readonly downloaded: boolean;
  readonly noInstallerAction?: ReactNode;
  readonly onDownload: () => void;
  readonly postInstallAction: ReactNode;
}) {
  if (downloaded) {
    return <>{postInstallAction}</>;
  }

  const anyInstallerPublished = DESKTOP_OS_VALUES.some(
    (os) => downloadHrefs[os] !== null
  );

  return (
    <>
      {DESKTOP_OS_VALUES.map((os) => {
        const downloadHref = downloadHrefs[os];
        return (
          <div className="mb-3" key={os}>
            {downloadHref === null ? (
              <p className="text-muted-foreground text-xs">
                {describeDesktopInstallerGap(os).headline}
              </p>
            ) : (
              <DesktopDownloadControls
                detectedOs={os}
                downloaded={false}
                downloadHref={downloadHref}
                onDownload={onDownload}
                postInstallAction={postInstallAction}
              />
            )}
          </div>
        );
      })}
      {anyInstallerPublished ? null : noInstallerAction}
    </>
  );
}

function DesktopDownloadControls({
  detectedOs,
  downloadHref,
  downloaded,
  onDownload,
  postInstallAction,
}: {
  readonly detectedOs: DesktopOs;
  readonly downloadHref: string;
  readonly downloaded: boolean;
  readonly onDownload: () => void;
  readonly postInstallAction: ReactNode;
}) {
  const download = DESKTOP_DOWNLOADS[detectedOs];
  const DownloadIcon = download.icon;

  return (
    <>
      <p className="mb-3 text-muted-foreground text-xs">{download.detail}</p>
      {downloaded ? (
        postInstallAction
      ) : (
        <Button asChild className="w-full" size="lg">
          <a
            href={downloadHref}
            onClick={onDownload}
            rel="noreferrer"
            target="_blank"
          >
            <DownloadIcon />
            {download.buttonLabel}
          </a>
        </Button>
      )}
    </>
  );
}

function DesktopInstallerGap({
  followUp,
  noInstallerAction,
  os,
}: {
  readonly followUp?: ReactNode;
  readonly noInstallerAction?: ReactNode;
  readonly os: DesktopOs;
}) {
  const gap = describeDesktopInstallerGap(os);

  return (
    <>
      <Alert className="mb-3 text-left">
        <MonitorIcon />
        <AlertTitle>{gap.headline}</AlertTitle>
        <AlertDescription>{gap.detail}</AlertDescription>
      </Alert>
      {followUp}
      {noInstallerAction}
    </>
  );
}
