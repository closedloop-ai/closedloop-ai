"use client";

import {
  isWorkspaceMenuEntryRendered,
  WORKSPACE_MENU_ENTRY_LABEL,
  type WorkspaceMenuCapabilities,
  WorkspaceMenuCapabilityStatus,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { useDetectedDesktopOs } from "@repo/app/onboarding/hooks/use-detected-desktop-os";
import {
  DEFAULT_DESKTOP_DOWNLOAD_HREFS,
  DesktopOs,
  type DetectedPlatform,
  describeDesktopInstallerGap,
  desktopInstallerIsPublished,
  isDesktopOs,
} from "@repo/app/onboarding/lib/desktop-platform-availability";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@repo/design-system/components/ui/dropdown-menu";
import { useId } from "react";
import { ITEM_CLASSNAME } from "./workspace-menu-styles";

function DownloadDesktopLink({ downloadUrl }: { downloadUrl: string }) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild className={ITEM_CLASSNAME}>
        <a href={downloadUrl} rel="noreferrer" target="_blank">
          {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop]}
        </a>
      </DropdownMenuItem>
    </>
  );
}

export function DownloadDesktopUnavailable({
  detail,
}: {
  detail: string | null;
}) {
  const detailId = useId();

  return (
    <>
      <DropdownMenuSeparator />

      <DropdownMenuItem
        aria-describedby={detail ? detailId : undefined}
        aria-disabled
        className={`${ITEM_CLASSNAME} cursor-default opacity-50`}
        onSelect={(event) => event.preventDefault()}
      >
        {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop]}
      </DropdownMenuItem>
      {detail ? (
        <DropdownMenuLabel
          className="font-normal text-muted-foreground text-xs"
          id={detailId}
        >
          {detail}
        </DropdownMenuLabel>
      ) : null}
    </>
  );
}

function PlatformAwareDownloadItem({ downloadUrl }: { downloadUrl: string }) {
  const detectedOs = useDetectedDesktopOs();

  if (detectedOs === null) {
    return <DownloadDesktopUnavailable detail={null} />;
  }

  if (isDesktopOs(detectedOs) && !desktopInstallerIsPublished(detectedOs)) {
    return (
      <DownloadDesktopUnavailable
        detail={describeDesktopInstallerGap(detectedOs).headline}
      />
    );
  }

  return (
    <DownloadDesktopLink
      downloadUrl={downloadUrlForPlatform(detectedOs, downloadUrl)}
    />
  );
}

export function DownloadDesktopItem({
  capabilities,
  downloadUrl,
}: {
  capabilities: WorkspaceMenuCapabilities;
  downloadUrl: string | null;
}) {
  const capability = capabilities[WorkspaceMenuEntryId.DownloadDesktop];

  if (capability.status === WorkspaceMenuCapabilityStatus.Error) {
    return (
      <DownloadDesktopUnavailable detail={DOWNLOAD_LOOKUP_FAILED_DETAIL} />
    );
  }

  if (!(isWorkspaceMenuEntryRendered(capability) && downloadUrl)) {
    return null;
  }
  return <PlatformAwareDownloadItem downloadUrl={downloadUrl} />;
}

export const DOWNLOAD_LOOKUP_FAILED_DETAIL = "No download link is available.";

function downloadUrlForPlatform(
  os: DetectedPlatform,
  releaseDownloadUrl: string
): string {
  if (!isDesktopOs(os) || os === DesktopOs.Mac) {
    return releaseDownloadUrl;
  }
  return DEFAULT_DESKTOP_DOWNLOAD_HREFS[os] ?? releaseDownloadUrl;
}
